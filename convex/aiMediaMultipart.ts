"use node";

import { createHash } from "node:crypto";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
  type CompletedPart,
} from "@aws-sdk/client-s3";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { planRelayChunks } from "./lib/media/upload-contract";
import { matchesNewEvidenceSignature } from "./lib/mediaStorage";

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

export const store = internalAction({
  args: {
    ...destination, mimeType: v.string(), sizeBytes: v.number(), sha256: v.optional(v.string()),
    blobs: v.array(v.id("_storage")), expiresAt: v.number(),
    uploadSessionId: v.id("photoUploadSessions"), token: v.string(),
    restScope: v.optional(v.object({
      uploadSessionId: v.id("photoUploadSessions"), apiKeyId: v.id("apiKeys"), originalKey: v.string(),
    })),
  },
  handler: async (ctx, args) => {
    const storage = client();
    const target = { Bucket: args.bucket, Key: args.key };
    const options = { abortSignal: AbortSignal.timeout(Math.max(1, Math.min(120_000, args.expiresAt - Date.now()))) };
    const reauthorize = async () => {
      if (args.restScope) await ctx.runQuery(internal.aiMediaRelay.resolveRestUpload, args.restScope);
      else await ctx.runQuery(internal.aiUploads.resolve, { uploadSessionId: args.uploadSessionId, token: args.token });
    };
    const chunks = planRelayChunks(args.sizeBytes);
    if (chunks.length !== args.blobs.length) throw new ConvexError("Send one receipt for each chunk.");
    const digest = createHash("sha256");
    const read = async (index: number) => {
      const blob = await ctx.storage.get(args.blobs[index]);
      if (!blob || blob.size !== chunks[index].sizeBytes) throw new ConvexError("A chunk is missing or has expired. Upload it again.");
      const bytes = Buffer.from(await blob.arrayBuffer());
      if (index === 0 && !matchesNewEvidenceSignature(bytes, args.mimeType)) {
        throw new ConvexError("The original does not match its declared type.");
      }
      digest.update(bytes);
      return bytes;
    };
    const verifiedHash = () => {
      const sha256 = digest.digest("hex");
      if (args.sha256 && args.sha256 !== sha256) {
        throw new ConvexError({ code: "OPERATION_CONFLICT", message: "Bytes do not match the operation's SHA-256." });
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
      if (head.Metadata?.manifest === manifestHash || (args.sha256 && head.Metadata?.sha256 === args.sha256)) return;
      if (!head.Metadata?.sha256) throw new ConvexError("The original has already been transferred.");
      previousHash = head.Metadata.sha256;
    } catch (error) {
      if (!["NotFound", "NoSuchKey"].includes((error as { name?: string }).name ?? "")) throw error;
    }
    if (previousHash) {
      for (const chunk of chunks) await read(chunk.index);
      if (verifiedHash() !== previousHash) throw new ConvexError("The original has already been transferred.");
      return;
    }

    if (chunks.length === 1) {
      const body = await read(0);
      await reauthorize();
      await storage.send(new PutObjectCommand({
        ...target, Body: body, ContentLength: body.length, ContentType: args.mimeType,
        Metadata: { sha256: verifiedHash() },
      }), options);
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
  },
});
