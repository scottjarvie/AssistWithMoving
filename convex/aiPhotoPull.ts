"use node";

import { createHash } from "node:crypto";
import { ConvexError, v } from "convex/values";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction } from "./_generated/server";
import { photoPullInputFields } from "./lib/aiPhotoInput";
import { pullScopeFields } from "./aiPhotoPullRecords";
import { uploadTarget } from "./lib/aiUploadSession";
import { imageDimensions, usesServerEvidenceDimensions } from "./lib/mediaStorage";
import { matchesRelaySignature } from "./lib/aiRelayResponse";
import { sniffImageType } from "./lib/media/uploadContract";
import { b2Client } from "./photos";
import { downloadPublicHttpsMedia } from "../mcp-server/media-ingress.mjs";

function hash(input: string | Uint8Array) {
  return createHash("sha256").update(input).digest("hex");
}

function refusal(code: string, message: string) {
  return { ok: false as const, photoId: null, code, error: message };
}

type PullResult = {
  ok: boolean;
  photoId: Id<"itemPhotos"> | null;
  reused?: boolean;
  readBack?: unknown;
  code?: string;
  error?: string;
  humanUploadUrl?: string;
  attachTo?: ReturnType<typeof uploadTarget>;
  nextMove?: string;
};
type ExistingObject = { bucket: string; key: string };

async function storedHashMatches(object: ExistingObject, size: number, digest: string) {
  const response = await b2Client().send(new GetObjectCommand({
    Bucket: object.bucket, Key: object.key,
  }), { abortSignal: AbortSignal.timeout(30_000) });
  if (!response.Body || response.ContentLength !== size) {
    if (response.Body && "destroy" in response.Body) response.Body.destroy();
    return false;
  }
  const bytes = await response.Body.transformToByteArray();
  return bytes.length === size && hash(bytes) === digest;
}

export const attach = internalAction({
  args: { ...pullScopeFields, ...photoPullInputFields, operationId: v.string() },
  handler: async (ctx, args): Promise<{ ok: boolean; attached: number; results: PullResult[] }> => {
    const { principal, legacy, moveId, householdId, attachTo, file, files, url, operationId } = args;
    const scope = { principal, legacy, moveId, householdId, attachTo: uploadTarget(attachTo) };
    const auth = await ctx.runQuery(internal.aiPhotoPullRecords.preflight, scope);
    const transport = url === undefined ? "chat_attachment" : "fetch_url";
    if (Number(file !== undefined) + Number(files !== undefined) + Number(url !== undefined) !== 1 ||
        (args.mode && args.mode !== transport) || operationId.length > 180 || !operationId.trim()) {
      throw new ConvexError("Supply exactly one file, files, or HTTPS url with a stable operationId and matching mode.");
    }
    const inputs = files ?? (file ? [file] : []);
    if ((files && !files.length) || inputs.length > auth.maxFiles || (inputs.length > 1 && args.sha256)) {
      throw new ConvexError("Send up to the allowed photo batch size. For a batch, supply SHA-256 per file.");
    }
    const lanes = url === undefined
      ? inputs.map(input => ({ fileId: input.file_id, url: input.download_url, mimeType: input.mime_type, sha256: input.sha256 }))
      : [{ fileId: undefined, url, mimeType: undefined, sha256: undefined }];
    const results: PullResult[] = [];
    for (const [index, lane] of lanes.entries()) {
      const digest = (lane.sha256 ?? args.sha256)?.toLowerCase();
      const type = (lane.mimeType ?? args.mimeType)?.split(";", 1)[0].trim().toLowerCase();
      if ((digest !== undefined && !/^[a-f0-9]{64}$/.test(digest)) ||
          (lane.fileId !== undefined && (!lane.fileId.trim() || lane.fileId.length > 1024)) ||
          (lane.sha256 && args.sha256 && lane.sha256.toLowerCase() !== args.sha256.toLowerCase())) {
        results.push(refusal("INVALID_UPLOAD", "Supply the attachment's file_id and a valid SHA-256 if known."));
        continue;
      }
      const fingerprint = hash(JSON.stringify([transport, lane.fileId ?? hash(lane.url), type ?? null, digest ?? null, scope.attachTo]));
      const op = { ...scope, operationId: JSON.stringify([operationId, index]), fingerprint };
      const handoff: PullResult = {
        ...refusal("CHAT_ATTACHMENT_BYTES_UNAVAILABLE", "Moving could not read the photo bytes from this chat."),
        humanUploadUrl: `https://movingmanifest.com/app/moves/${moveId}/photos#add-photos`,
        attachTo: scope.attachTo,
        nextMove: "Ask the person to open this move's Photos page on their phone, sign in, and select the original under Add photos. They can assign the requested target in Review. No photo was attached. Do not claim upload success.",
      };
      try {
        const previous = await ctx.runMutation(internal.aiPhotoPullRecords.bindOperation, op);
        if (transport === "chat_attachment" && !/^https:\/\//i.test(lane.url)) {
          results.push(handoff);
          continue;
        }
        if (previous) {
          results.push({ ok: true, photoId: previous.photoId, reused: true, readBack: previous });
          continue;
        }
        const fileReplay = lane.fileId === undefined ? null : {
          ...op,
          operationId: JSON.stringify(["file_id", hash(JSON.stringify([lane.fileId, scope.attachTo, type, digest]))]),
        };
        const alreadyAttached = fileReplay && await ctx.runMutation(internal.aiPhotoPullRecords.bindOperation, fileReplay);
        if (alreadyAttached) {
          const readBack = await ctx.runMutation(internal.aiPhotoPullRecords.bindOperation, { ...op, photoId: alreadyAttached.photoId });
          results.push({ ok: true, photoId: alreadyAttached.photoId, reused: true, readBack });
          continue;
        }
        let bytes: Uint8Array<ArrayBufferLike>;
        try {
          ({ bytes } = await downloadPublicHttpsMedia(lane.url, {
            exactResponse: true, maxBytes: auth.maxBytes, accept: "image/*, */*;q=0.8",
          }));
        } catch {
          results.push(transport === "chat_attachment" ? handoff : refusal("FETCH_FAILED", "Use a direct public HTTPS image URL."));
          continue;
        }
        const mimeType = sniffImageType(bytes.subarray(0, 4096));
        if (!mimeType || mimeType === "image/avif" || (type && !matchesRelaySignature(bytes, type))) {
          results.push(refusal("wrong_type", "Send an intact JPEG, PNG, WebP, HEIC or HEIF original."));
          continue;
        }
        const sha256 = hash(bytes);
        if (digest && sha256 !== digest) {
          results.push(refusal("bad_hash", "The fetched original differs from the supplied SHA-256."));
          continue;
        }
        const dimensions = usesServerEvidenceDimensions(mimeType) ? undefined : imageDimensions(bytes, mimeType);
        if (!dimensions && !usesServerEvidenceDimensions(mimeType)) {
          results.push(refusal("wrong_type", "Moving could not read this photo's dimensions."));
          continue;
        }
        const operation = `ai-photo-pull:${hash(JSON.stringify(scope.attachTo))}:${sha256}`;
        const storageScope = { householdId: auth.householdId, moveId, apiActor: auth.actor };
        const init = await ctx.runAction(internal.photos.initUploadForActor, {
          ...storageScope, ...scope.attachTo,
          operationId: operation, mimeType, sizeBytes: bytes.byteLength,
        });
        if (init.refusal) {
          results.push(refusal(init.refusal.code, init.refusal.message));
          continue;
        }
        const uploadSessionId = init.uploadSessionId as Id<"photoUploadSessions">;
        const claim = await ctx.runMutation(internal.aiPhotoPullRecords.claimWrite, { ...scope, uploadSessionId, sha256 });
        let photoId = claim.photoId;
        if (claim.lease) {
          try {
            await storeOriginal(init, { bucket: claim.bucket!, key: claim.key! }, bytes, sha256);
            const finalized = await ctx.runAction(internal.photos.finalizeUploadForActor, {
              ...storageScope, uploadSessionId, ...dimensions, source: "mcp", caption: args.caption,
              originalHash: sha256, uploadTransport: transport, uploadClient: principal.clientName ?? principal.clientId,
            });
            if (finalized.refusal) {
              results.push(refusal(finalized.refusal.code, finalized.refusal.message));
              continue;
            }
            photoId = finalized.photoId as Id<"itemPhotos">;
          } finally {
            await ctx.runMutation(internal.aiPhotoPullRecords.releaseWrite, { uploadSessionId, lease: claim.lease });
          }
        }
        if (!photoId) throw new ConvexError("The upload could not be confirmed.");
        const readBack = await ctx.runMutation(internal.aiPhotoPullRecords.bindOperation, { ...op, photoId });
        if (fileReplay) await ctx.runMutation(internal.aiPhotoPullRecords.bindOperation, { ...fileReplay, photoId });
        results.push({ ok: true, photoId, reused: !claim.lease, readBack });
      } catch (error) {
        // Convex action and provider failures can contain request details.
        // Return only bounded application codes and copy.
        const data = error instanceof ConvexError && typeof error.data === "object" ? error.data : null;
        const code = data && "code" in data ? data.code : null;
        if (code === "OPERATION_CONFLICT" || code === "upload_in_progress") {
          results.push(refusal(code, code === "OPERATION_CONFLICT"
            ? "This operationId is bound to a different photo source or target."
            : "This original is being attached. Retry the same operation."));
        } else results.push(refusal("UPLOAD_FAILED", "Moving could not confirm this attachment. Keep the original and retry the same operation."));
      }
    }
    const attached = results.filter(result => result.ok).length;
    return { ok: attached === results.length, attached, results };
  },
});

async function storeOriginal(
  init: { alreadyUploaded?: boolean; uploadUrl: string; headers: Record<string, string> },
  object: ExistingObject,
  bytes: Uint8Array<ArrayBufferLike>,
  digest: string,
) {
  if (init.alreadyUploaded) {
    if (!await storedHashMatches(object, bytes.byteLength, digest)) throw new Error("Stored original verification failed.");
    return;
  }
  const response = await fetch(init.uploadUrl, {
    method: "PUT", headers: init.headers, body: Uint8Array.from(bytes),
    redirect: "error", signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error("Storage did not confirm the original bytes.");
}
