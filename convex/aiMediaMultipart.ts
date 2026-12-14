"use node";

import { createHash } from "node:crypto";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  HeadObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
  type CompletedPart,
} from "@aws-sdk/client-s3";
import { ConvexError, v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, type ActionCtx } from "./_generated/server";
import { planRelayChunks } from "./lib/media/uploadContract";
import { matchesRelaySignature, relayError } from "./lib/aiRelayResponse";

const destination = { bucket: v.string(), key: v.string() };

function client() {
  const endpoint = process.env.B2_ENDPOINT;
  const accessKeyId = process.env.B2_APPLICATION_KEY_ID;
  const secretAccessKey = process.env.B2_APPLICATION_KEY;
  if (!endpoint || !accessKeyId || !secretAccessKey) throw new Error("Media storage is unavailable.");
  return new S3Client({
    region: process.env.B2_REGION ?? "us-west-004", endpoint, forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey }, requestChecksumCalculation: "WHEN_REQUIRED",
  });
}

export const abort = internalAction({
  args: { ...destination, uploadId: v.string() },
  handler: async (_ctx, { bucket, key, uploadId }) => {
    try {
      await client().send(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId }));
    } catch (error) {
      if ((error as { name?: string }).name !== "NoSuchUpload") throw error;
    }
  },
});

const storeArgsValidator = v.object({
  ...destination, mimeType: v.string(), sizeBytes: v.number(), sha256: v.optional(v.string()),
  blobs: v.array(v.id("_storage")), expiresAt: v.number(), recoverOnly: v.optional(v.boolean()),
  uploadSessionId: v.id("photoUploadSessions"), token: v.string(),
  restScope: v.optional(v.object({
    uploadSessionId: v.id("photoUploadSessions"), apiKeyId: v.id("apiKeys"), originalKey: v.string(),
  })),
});

export const store = internalAction({
  args: storeArgsValidator.fields,
  handler: async (ctx, args) => {
    try {
      await storeRelayOriginal(ctx, args);
    } catch (error) {
      if (error instanceof ConvexError && typeof error.data === "object") throw error;
      return relayError("unavailable");
    }
  },
});

async function storeRelayOriginal(ctx: ActionCtx, args: Infer<typeof storeArgsValidator>) {
  const storage = client();
  const target = { Bucket: args.bucket, Key: args.key };
  const options = { abortSignal: AbortSignal.timeout(Math.max(1, Math.min(120_000, args.expiresAt - Date.now()))) };
  const reauthorize = async () => {
    if (args.restScope) await ctx.runQuery(internal.aiMediaRelay.resolveRestUpload, args.restScope);
    else {
      const access = await ctx.runQuery(internal.aiUploads.authorizeRelay, { uploadSessionId: args.uploadSessionId, token: args.token });
      if (access.code) return relayError(access.code);
    }
  };
  const chunks = planRelayChunks(args.sizeBytes);
  if (chunks.length !== args.blobs.length) return relayError("invalid_parts");
  const digest = createHash("sha256");
  const read = async (index: number) => {
    const blob = await ctx.storage.get(args.blobs[index]);
    if (!blob || blob.size !== chunks[index].sizeBytes) return relayError("invalid_parts");
    const bytes = Buffer.from(await blob.arrayBuffer());
    if (index === 0 && !matchesRelaySignature(bytes, args.mimeType)) {
      return relayError("wrong_type");
    }
    digest.update(bytes);
    return bytes;
  };
  const verifiedHash = () => {
    const sha256 = digest.digest("hex");
    if (args.sha256 && args.sha256 !== sha256) {
      return relayError("bad_hash");
    }
    return sha256;
  };

  // The session key is assigned once. A retry after a lost storage response
  // checks the original that made it to B2 before writing a new version.
  const manifestHash = createHash("sha256").update(args.blobs.join(":")).digest("hex");
  let previousHash: string | undefined;
  try {
    const head = await storage.send(new HeadObjectCommand(target), options);
    if (head.ContentLength !== args.sizeBytes || head.ContentType !== args.mimeType) {
      throw new ConvexError("An earlier transfer does not match this session.");
    }
    if (!args.sha256 && head.Metadata?.manifest === manifestHash) return;
    previousHash = head.Metadata?.sha256;
    if (!previousHash && args.sha256) {
      // Older single PUTs did not write digest metadata. Verify the pinned
      // object itself before considering a lost write response recovered.
      const original = await storage.send(new GetObjectCommand({
        ...target, VersionId: head.VersionId, IfMatch: head.ETag,
      }), options);
      if (!original.Body || original.ContentLength !== args.sizeBytes) return relayError("unavailable");
      const storedDigest = createHash("sha256");
      const reader = original.Body.transformToWebStream().getReader();
      let length = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.length;
          if (length > args.sizeBytes) return relayError("size_mismatch");
          storedDigest.update(value);
        }
        if (length !== args.sizeBytes) return relayError("size_mismatch");
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      previousHash = storedDigest.digest("hex");
    }
    if (!previousHash) return relayError("unavailable");
  } catch (error) {
    if (!["NotFound", "NoSuchKey"].includes((error as { name?: string }).name ?? "")) throw error;
  }
  if (previousHash) {
    for (const chunk of chunks) await read(chunk.index);
    if (verifiedHash() !== previousHash) return relayError("unavailable");
    return;
  }

  if (args.recoverOnly) return relayError("unavailable");
  if (chunks.length === 1) {
    const body = await read(0);
    await reauthorize();
    try {
      await storage.send(new PutObjectCommand({
        ...target, Body: body, ContentLength: body.length, ContentType: args.mimeType,
        Metadata: { sha256: verifiedHash() },
      }), options);
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 400 || status === 401 || status === 403) {
        throw new ConvexError({ code: "write_rejected", message: "The storage provider refused this write." });
      }
      throw error;
    }
    return;
  }
  const { UploadId } = await storage.send(new CreateMultipartUploadCommand({
    ...target, ContentType: args.mimeType, Metadata: { manifest: manifestHash, ...(args.sha256 ? { sha256: args.sha256 } : {}) },
  }), options);
  if (!UploadId) throw new Error("Multipart storage is unavailable.");
  const cleanup = { bucket: args.bucket, key: args.key, uploadId: UploadId };
  try {
    await ctx.scheduler.runAt(args.expiresAt + 5 * 60_000, internal.aiMediaMultipart.abort, cleanup);
    const parts: CompletedPart[] = [];
    // B2 requires non-final parts of at least 5 MB. Pair two 4 MiB
    // relay chunks, keeping at most one pair in memory.
    for (let index = 0; index < chunks.length; index += 2) {
      const first = await read(index);
      const body = index + 1 < chunks.length ? Buffer.concat([first, await read(index + 1)]) : first;
      const partNumber = parts.length + 1;
      const { ETag } = await storage.send(new UploadPartCommand({
        ...target, UploadId, PartNumber: partNumber, Body: body, ContentLength: body.length,
      }), options);
      if (!ETag) throw new Error("Storage did not confirm the part.");
      parts.push({ ETag, PartNumber: partNumber });
    }
    verifiedHash();
    await reauthorize();
    await storage.send(new CompleteMultipartUploadCommand({
      ...target, UploadId, MultipartUpload: { Parts: parts },
    }), options);
  } catch (error) {
    await ctx.runAction(internal.aiMediaMultipart.abort, cleanup).catch(() => { /* The scheduled abort retries an interrupted transfer. */ });
    throw error;
  }
}
