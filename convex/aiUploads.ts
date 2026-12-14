import { aiMediaUrl, assertAiMediaReply, relayInstructions } from "./lib/aiMediaCapability";
import { RELAY_CHUNK_BYTES, planRelayChunks } from "./lib/media/uploadContract";
import { ConvexError, v } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import type { Id, Doc } from "./_generated/dataModel";
import { mcpPrincipalValidator, MCP_ERROR_MARKER } from "./lib/mcpGrantAccess";
import { closeUploadReservation, limitsFor, releaseNeverPut } from "./usageLimits";
import { filesCap, singleFileCount, emptyByteCount, successStatus, sha256Hex, decodeInline } from "./lib/aiUploadCaps";
import { refusalOf } from "./lib/usageLimits/refusal";
import { requireAiUploadSession, hasVerifiedRelayTransfer, checkAiUploadFile, uploadActor, uploadTargetValidator, uploadTarget, targetMatches, sameUploadPrincipal } from "./lib/aiUploadSession";

import { assertUploadTarget, currentUploadReceipt } from "./lib/aiPhotoReceipt";
import { checkRelayType, matchesRelaySignature, readRelayBytes, relayError, relayFailure, writeMayHaveLanded } from "./lib/aiRelayResponse";
import { defaultPhotoUploadCleanupGraceMs } from "./lib/photoCleanup";
import { requireMcpMove } from "./lib/mcpGrantAccess";

const file = v.object({ attachTo: v.optional(uploadTargetValidator), width: v.optional(v.number()), height: v.optional(v.number()), operationId: v.string(), sizeBytes: v.number(), mimeType: v.string(), sha256: v.string(), audioKind: v.optional(v.union(v.literal("audio"), v.literal("voicenote"))) });
const sessionArgs = { uploadSessionId: v.id("photoUploadSessions"), principal: mcpPrincipalValidator };
function invalid(message: string): never { throw new ConvexError({ code: "INVALID_UPLOAD", message }); }
function uploadErrorData(error: unknown) {
  if (error instanceof ConvexError) {
    if (typeof error.data === "string" && error.data.startsWith(MCP_ERROR_MARKER)) {
      try { return JSON.parse(error.data.slice(MCP_ERROR_MARKER.length)); } catch { /* Use the bounded generic refusal below. */ }
    } else return error.data;
  }
  return { code: "UPLOAD_FAILED", message: "Upload unavailable. Keep the original and retry the same operation." };
}
export const preflight = internalQuery({
  args: { principal: mcpPrincipalValidator, moveId: v.id("moves"), files: v.array(file), single: v.boolean() },
  handler: async (ctx, args) => {
    const access = await requireAiUploadSession(ctx, { principal: args.principal, moveId: args.moveId });
    if (!access) return invalid("Upload not found.");
    if (new Set(args.files.map(input => input.operationId)).size !== args.files.length) {
      throw new ConvexError({ code: "OPERATION_CONFLICT", message: "Use a distinct operationId for each file in the batch." });
    }
    const { move, policy } = access;
    const info = await limitsFor(ctx, move.householdId);
    const maximum = args.single ? singleFileCount : filesCap(info.site, info.override);
    if (!args.files.length || args.files.length > maximum) throw new ConvexError({ code: "REQUEST_TOO_LARGE", message: `Send between ${singleFileCount} and ${maximum} files.` });
    return { householdId: move.householdId, apiActor: { apiKeyId: "mcp-oauth", createdByUserId: policy.actor.userId, oauthCaller: { subject: args.principal.subject, claims: { client_id: args.principal.clientId } } } };
  },
});

export const fileAdmission = internalQuery({
  args: { principal: mcpPrincipalValidator, moveId: v.id("moves"), input: file },
  handler: async (ctx, args) => {
    const access = await requireAiUploadSession(ctx, { principal: args.principal, moveId: args.moveId });
    if (!access) return invalid("Upload not found.");
    const { move } = access;
    await assertUploadTarget(ctx, move._id, args.input.attachTo);
    await checkAiUploadFile(ctx, move.householdId, args.input);
  },
});


type Receipt = { operationId: string; ok: boolean; uploadSessionId?: Id<"photoUploadSessions">; uploadUrl?: string; expiresAt?: number; alreadyUploaded?: boolean; relay?: ReturnType<typeof relayInstructions>; error?: unknown };
export const begin = internalAction({
  args: { principal: mcpPrincipalValidator, moveId: v.id("moves"), files: v.array(file), single: v.boolean(), transport: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ receipts: Receipt[]; batchId?: Id<"aiUploadBatches"> }> => {
    const { transport, ...request } = args;
    const scope = await ctx.runQuery(internal.aiUploads.preflight, request);
    const batchKey = args.single ? undefined : crypto.randomUUID();
    const receipts: Receipt[] = [];
    const refs: { operationId: string; uploadSessionId?: Id<"photoUploadSessions">; attemptHash?: string }[] = [];
    for (const input of args.files) {
      try {
        await ctx.runQuery(internal.aiUploads.fileAdmission, { principal: args.principal, moveId: args.moveId, input });
        const init = await ctx.runAction(internal.photos.initUploadForActor, { householdId: scope.householdId, moveId: args.moveId, ...uploadTarget(input.attachTo), apiActor: { ...scope.apiActor, uploadAuthorization: { principal: args.principal, token: crypto.randomUUID() + crypto.randomUUID(), sha256: input.sha256, width: input.width, height: input.height, transport: transport ?? "relay_put", batchKey, protectedSessions: refs.flatMap(ref => ref.uploadSessionId ? [ref.uploadSessionId] : []) } }, operationId: `canonical-upload:${args.principal.clientId}:${input.operationId}`, sizeBytes: input.sizeBytes, mimeType: input.mimeType, audioKind: input.audioKind });
        if (init.refusal) throw new ConvexError(init.refusal);
        const uploadSessionId = init.uploadSessionId as Id<"photoUploadSessions">;
        const session = await ctx.runQuery(internal.aiUploads.resolve, { uploadSessionId, principal: args.principal });
        const url = aiMediaUrl("/api/ai-upload");
        url.searchParams.set("session", uploadSessionId); url.searchParams.set("token", session.aiUpload!.token);
        const receipt = { operationId: input.operationId, ok: true, alreadyUploaded: hasVerifiedRelayTransfer(session.aiUpload), uploadSessionId, uploadUrl: url.href, expiresAt: Math.min(session.expiresAt, session.aiUpload!.expiresAt ?? session.expiresAt), ...(session.expectedSizeBytes > RELAY_CHUNK_BYTES ? { relay: relayInstructions(session.expectedSizeBytes) } : {}) };
        assertAiMediaReply(receipt);
        receipts.push(receipt);
        refs.push({ operationId: input.operationId, uploadSessionId, attemptHash: await sha256Hex(new TextEncoder().encode(session.aiUpload!.token)) });
      } catch (error) {
        receipts.push({ operationId: input.operationId, ok: false, error: refusalOf(error) ?? uploadErrorData(error) });
        refs.push({ operationId: input.operationId });
      }
    }
    const batchId = args.single || !refs.some(ref => ref.uploadSessionId) ? undefined : await ctx.runMutation(internal.aiUploads.recordBatch, {
      principal: args.principal, moveId: args.moveId,
      receipts: refs,
    });
    return { receipts, batchId };
  },
});

export const resolve = internalQuery({
  args: { uploadSessionId: v.id("photoUploadSessions"), principal: v.optional(mcpPrincipalValidator), token: v.optional(v.string()) },
  handler: async (ctx, args): Promise<Doc<"photoUploadSessions">> => {
    const access = await requireAiUploadSession(ctx, args);
    const session = access?.session;
    if (!session) return invalid("Upload not found.");
    return session;
  },
});
export const authorizeRelay = internalQuery({
  args: { uploadSessionId: v.string(), token: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("photoUploadSessions", args.uploadSessionId);
    const session = id && await ctx.db.get(id);
    if (!session || !session.aiUpload || !args.token || args.token.length > 256) return { code: "not_found" as const };
    const binding = session.aiUpload;
    if (args.token !== binding.token && (!binding.previousTokenHash ||
        await sha256Hex(new TextEncoder().encode(args.token)) !== binding.previousTokenHash)) {
      return { code: "not_found" as const };
    }
    try {
      await requireAiUploadSession(ctx, { principal: binding.principal, uploadSessionId: session._id, inspect: true });
      const identity = await ctx.auth.getUserIdentity();
      if (identity) await requireAiUploadSession(ctx, { uploadSessionId: session._id, token: args.token, inspect: true });
      await assertUploadTarget(ctx, session.moveId, session);
    } catch { return { code: "not_found" as const }; }
    if (args.token !== binding.token || session.status === "cancelled" || binding.putState === "failed") {
      return { code: "session_superseded" as const };
    }
    if (Math.min(binding.expiresAt ?? session.expiresAt, session.expiresAt) <= Date.now()) {
      return { code: "session_expired" as const };
    }
    return { session };
  },
});

export async function authorizeRelaySession(ctx: ActionCtx, uploadSessionId: string, token: string) {
  const result = await ctx.runQuery(internal.aiUploads.authorizeRelay, { uploadSessionId, token });
  if (result.code) return relayError(result.code);
  return result.session;
}

/** Count each successfully staged chunk once, before issuing its receipt. */
export const noteChunk = internalMutation({
  args: { uploadSessionId: v.id("photoUploadSessions"), token: v.string(), index: v.number() },
  handler: async (ctx, args) => {
    const access = await requireAiUploadSession(ctx, args);
    const session = access?.session;
    if (!session?.aiUpload || (session.aiUpload.putState ?? "awaiting") !== "awaiting") return relayError("session_superseded");
    const chunks = planRelayChunks(session.expectedSizeBytes);
    if (!chunks[args.index]) return relayError("invalid_parts");
    const indices = [...new Set([...(session.relayChunksReceived ?? []), args.index])];
    await ctx.db.patch(session._id, {
      relayChunksReceived: indices,
      bytesReceived: indices.reduce((total, index) => total + chunks[index].sizeBytes, 0),
    });
  },
});

/** Consume the URL credential in the same transaction that grants one attempt. */
export const claimPut = internalMutation({
  args: { uploadSessionId: v.id("photoUploadSessions"), token: v.string(), principal: v.optional(mcpPrincipalValidator), singlePut: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<Doc<"photoUploadSessions">> => {
    const access = await requireAiUploadSession(ctx, args);
    const session = access?.session;
    if (!session?.aiUpload || session.completedPhotoId || session.aiUpload.transferred || (session.aiUpload.putState ?? "awaiting") !== "awaiting") return relayError("session_superseded");
    await assertUploadTarget(ctx, session.moveId, session);
    if (args.singlePut && session.expectedSizeBytes > RELAY_CHUNK_BYTES) return invalid("Upload this file in chunks using the returned plan.");
    const binding = { ...session.aiUpload, putState: "in_progress" as const };
    await ctx.db.patch(session._id, { aiUpload: binding, bytesReceived: session.expectedSizeBytes });
    return { ...session, aiUpload: binding };
  },
});
export const failPut = internalMutation({
  args: { uploadSessionId: v.id("photoUploadSessions"), token: v.string(), uncertain: v.boolean() },
  handler: async (ctx, args) => {
    const access = await requireAiUploadSession(ctx, args);
    const session = access?.session;
    if (session?.aiUpload?.putState === "in_progress") await ctx.db.patch(session._id, { aiUpload: { ...session.aiUpload, putState: "failed", putUncertain: args.uncertain } });
  },
});
export const transferred = internalMutation({
  args: { uploadSessionId: v.id("photoUploadSessions"), token: v.string() },
  handler: async (ctx, args) => {
    const access = await requireAiUploadSession(ctx, args);
    const session = access?.session;
    if (!session?.aiUpload || session.aiUpload.putState !== "in_progress") return relayError("session_superseded");
    await assertUploadTarget(ctx, session.moveId, session);
    await ctx.db.patch(session._id, { aiUpload: { ...session.aiUpload, transferred: true, putState: "succeeded", putUncertain: false } });
  },
});
export const finish = internalAction({
  args: { ...sessionArgs, attachTo: v.optional(uploadTargetValidator) },
  handler: async (ctx, args): Promise<unknown> => {
    const { attachTo, ...scope } = args;
    const session = await ctx.runQuery(internal.aiUploads.resolve, scope);
    if (attachTo && !targetMatches(session, attachTo)) throw new ConvexError({ code: "TARGET_MISMATCH", message: "Finish must use the target declared at begin." });
    await ctx.runQuery(internal.aiUploads.readBack, scope);
    if (!session.aiUpload || !hasVerifiedRelayTransfer(session.aiUpload)) return invalid("PUT the complete original before finishing.");
    const result = await ctx.runAction(internal.photos.finalizeUploadForActor, { householdId: session.householdId, moveId: session.moveId, uploadSessionId: session._id, apiActor: uploadActor(session), width: session.aiUpload.width, height: session.aiUpload.height, source: "mcp", originalHash: session.aiUpload.sha256, uploadTransport: session.aiUpload.transport ?? "relay_put", uploadClient: args.principal.clientName ?? args.principal.clientId });
    if (result.refusal) throw new ConvexError(result.refusal);
    const readBack = await ctx.runQuery(internal.aiUploads.readBack, scope);
    if (!readBack) return invalid("Moving could not verify this photo on the session target.");
    return { ...result, readBack };
  },
});

/** Ordinary session, ordinary object key, ordinary expiry and cleanup. */
export async function handlePut(ctx: ActionCtx, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const token = url.searchParams.get("token") ?? "";
  const sessionId = url.searchParams.get("session") ?? "";
  let session: Doc<"photoUploadSessions"> | undefined;
  let claimed = false;
  try {
    session = await authorizeRelaySession(ctx, sessionId, token);
    if (session.aiUpload?.transferred || session.completedPhotoId) return relayFailure(undefined, "session_superseded");
    if (session.expectedSizeBytes > RELAY_CHUNK_BYTES) return relayError("invalid_parts");
    if (session.expectedSizeBytes > await ctx.runQuery(internal.aiMediaRelay.transferLimit, { uploadSessionId: session._id })) return relayError("size_mismatch");
    checkRelayType(request, session.expectedMimeType);
    const bytes = await readRelayBytes(request, session.expectedSizeBytes);
    await verifyBytes(session, bytes);
    await ctx.runMutation(internal.aiUploads.claimPut, { uploadSessionId: session._id, token, singlePut: true });
    claimed = true;
    await transfer(ctx, session, bytes);
    return Response.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" }, status: successStatus });
  } catch (error) {
    if (session && claimed) {
      await ctx.runMutation(internal.aiUploads.failPut, { uploadSessionId: session._id, token, uncertain: session.aiUpload?.putUncertain || writeMayHaveLanded(error) }).catch(() => undefined);
    }
    if (session && !claimed && error instanceof ConvexError && typeof error.data === "object" &&
        error.data?.code === "INVALID_UPLOAD") {
      const authorization = await ctx.runQuery(internal.aiUploads.authorizeRelay, { uploadSessionId: sessionId, token }).catch(() => null);
      if (authorization?.code) return relayFailure(undefined, authorization.code);
    }
    return relayFailure(error, "unavailable");
  }
}

async function verifyBytes(session: Doc<"photoUploadSessions">, bytes: Uint8Array<ArrayBuffer>) {
  if (!matchesRelaySignature(bytes, session.expectedMimeType)) relayError("wrong_type");
  if (await sha256Hex(bytes) !== session.aiUpload!.sha256) relayError("bad_hash");
}

async function transfer(ctx: ActionCtx, session: Doc<"photoUploadSessions">, bytes: Uint8Array<ArrayBuffer>) {
  const upload = session.aiUpload!;
  const uploadSessionId = session._id;
  const expiresAt = Math.min(session.expiresAt, upload.expiresAt ?? Infinity);
  const blobs: Id<"_storage">[] = [];
  try {
    for (const { start, sizeBytes } of planRelayChunks(bytes.length)) {
      const id = await ctx.storage.store(new Blob([bytes.subarray(start, start + sizeBytes)]));
      blobs.push(id);
      await ctx.scheduler.runAt(expiresAt + 5 * 60_000, internal.aiMediaRelay.deleteChunk, { id });
    }
    await ctx.runAction(internal.aiMediaMultipart.store, {
      uploadSessionId, token: upload.token, blobs, expiresAt, recoverOnly: upload.putUncertain,
      bucket: session.originalBucket, key: session.originalStorageKey,
      sizeBytes: session.expectedSizeBytes, mimeType: session.expectedMimeType, sha256: upload.sha256,
    });
    await ctx.runMutation(internal.aiUploads.transferred, { uploadSessionId, token: upload.token });
  } finally {
    await Promise.all(blobs.map(id => ctx.storage.delete(id).catch(() => undefined)));
  }
}

export const inline = internalAction({
  args: { principal: mcpPrincipalValidator, moveId: v.id("moves"), input: file, base64: v.string() },
  handler: async (ctx, args): Promise<unknown> => {
    // Validate the declaration and encoded bound before decoding or reserving.
    await ctx.runQuery(internal.aiUploads.preflight, { principal: args.principal, moveId: args.moveId, single: true, files: [args.input] });
    await ctx.runQuery(internal.aiUploads.fileAdmission, { principal: args.principal, moveId: args.moveId, input: args.input });
    const bytes = decodeInline(args.base64, args.input.sizeBytes);
    if (await sha256Hex(bytes) !== args.input.sha256) return invalid("Inline bytes do not match the declared SHA-256.");
    return ingestAiUploadBytes(ctx, args.principal, args.moveId, args.input, bytes, "inline_base64");
  },
});

/**
 * Store bytes the server already holds as an ordinary AI upload: the same
 * grant re-check, allowance, signature, SHA-256, object key and finalize as a
 * PUT. Used by `upload_media_inline` and by keeping walkthrough frames.
 */
export async function ingestAiUploadBytes(
  ctx: ActionCtx,
  principal: { issuer: string; subject: string; clientId: string; clientName?: string },
  moveId: Id<"moves">,
  input: { attachTo?: import("./lib/aiUploadSession").UploadTarget; width?: number; height?: number; operationId: string; sizeBytes: number; mimeType: string; sha256: string },
  bytes: Uint8Array<ArrayBuffer>,
  transport = "walkthrough",
): Promise<{ photoId: Id<"itemPhotos"> } & Record<string, unknown>> {
  const result = await ctx.runAction(internal.aiUploads.begin, { principal, moveId, single: true, files: [input], transport });
  const receipt = result.receipts.at(emptyByteCount)!;
  if (!receipt.ok) throw new ConvexError(receipt.error as string);
  const session = await ctx.runQuery(internal.aiUploads.resolve, { principal, uploadSessionId: receipt.uploadSessionId! });
  if (!hasVerifiedRelayTransfer(session.aiUpload)) {
    await verifyBytes(session, bytes);
    const claimed = await ctx.runMutation(internal.aiUploads.claimPut, { uploadSessionId: session._id, token: session.aiUpload!.token, principal });
    try { await transfer(ctx, claimed, bytes); }
    catch (error) { await ctx.runMutation(internal.aiUploads.failPut, { uploadSessionId: claimed._id, token: claimed.aiUpload!.token, uncertain: claimed.aiUpload?.putUncertain || writeMayHaveLanded(error) }).catch(() => { /* Ordinary cleanup owns an interrupted attempt. */ }); throw error; }
  }
  return await ctx.runAction(internal.aiUploads.finish, { principal, uploadSessionId: session._id }) as { photoId: Id<"itemPhotos"> };
}

export const readBack = internalQuery({
  args: sessionArgs,
  handler: async (ctx, args) => {
    const access = await requireAiUploadSession(ctx, { ...args, inspect: true });
    if (!access?.session) return invalid("Upload not found.");
    const session = access.session;
    await assertUploadTarget(ctx, session.moveId, session);
    return (await currentUploadReceipt(ctx, session, access.policy.visibility)).readBack;
  },
});

const batchReceipt = v.object({ operationId: v.string(), uploadSessionId: v.optional(v.id("photoUploadSessions")), attemptHash: v.optional(v.string()) });
export const recordBatch = internalMutation({
  args: { principal: mcpPrincipalValidator, moveId: v.id("moves"), receipts: v.array(batchReceipt) },
  handler: async (ctx, args) => {
    const { policy } = await requireMcpMove(ctx, args.principal, args.moveId, "inventory:edit", "moving.work.write");
    const ownerId = policy.actor.userId;
    const receiptKey = await sha256Hex(new TextEncoder().encode(JSON.stringify([
      args.principal.issuer, args.principal.subject, args.principal.clientId, args.receipts,
    ])));
    const existing = await ctx.db.query("aiUploadBatches").withIndex("by_owner_move_key", q =>
      q.eq("ownerId", ownerId).eq("moveId", args.moveId).eq("receiptKey", receiptKey)).unique();
    return existing?._id ?? await ctx.db.insert("aiUploadBatches", { ...args, receiptKey, ownerId });
  },
});

const lifecycleArgs = {
  principal: mcpPrincipalValidator,
  uploadSessionId: v.optional(v.id("photoUploadSessions")),
  batchId: v.optional(v.id("aiUploadBatches")),
  mode: v.union(v.literal("status"), v.literal("cancel"), v.literal("close")),
};

export const lifecycle = internalMutation({
  args: lifecycleArgs,
  handler: async (ctx, args) => {
    if (Boolean(args.uploadSessionId) === Boolean(args.batchId)) return invalid("Supply exactly one uploadSessionId or batchId.");
    const batch = args.batchId ? await ctx.db.get(args.batchId) : null;
    if (args.batchId) {
      if (!batch || !sameUploadPrincipal(batch.principal, args.principal)) return invalid("Upload batch not found.");
      const { policy } = await requireMcpMove(ctx, args.principal, batch.moveId, "inventory:edit", "moving.work.write");
      if (policy.actor.userId !== batch.ownerId) return invalid("Upload batch not found.");
    }
    const receipts = [];
    for (const ref of batch?.receipts ?? [{ uploadSessionId: args.uploadSessionId, operationId: undefined, attemptHash: undefined }]) {
      if (!ref.uploadSessionId) {
        receipts.push({ operationId: ref.operationId, status: "admission_failed" as const, bytesReceived: 0, readBack: null });
        continue;
      }
      const access = await requireAiUploadSession(ctx, { principal: args.principal, uploadSessionId: ref.uploadSessionId, inspect: true });
      if (!access?.session) return invalid("Upload session not found.");
      let session = access.session;
      const receipt = await currentUploadReceipt(ctx, session, access.policy.visibility);
      if (ref.attemptHash && ref.attemptHash !== await sha256Hex(new TextEncoder().encode(session.aiUpload!.token))) {
        receipts.push({
          operationId: ref.operationId, uploadSessionId: ref.uploadSessionId, status: "superseded",
          bytesReceived: 0, readBack: null,
        });
        continue;
      }
      const cancellable = ["awaiting_put", "receiving", "transfer_failed", "put_received_awaiting_finish"].includes(receipt.status);
      // Closing retires unfilled slots. It leaves transferred media available
      // for finish; explicitly cancel the session to discard that media.
      if (cancellable && (args.mode === "cancel" || (args.mode === "close" && !receipt.transferred))) {
        if (session.status === "authorized" && !await releaseNeverPut(ctx, session, "UPLOAD_CANCELLED")) {
          await closeUploadReservation(ctx, session);
          await ctx.scheduler.runAt(Math.max(Date.now(), session.expiresAt + defaultPhotoUploadCleanupGraceMs),
            internal.storageDeletion.runSessionDeletion, { sessionId: session._id });
        }
        await ctx.db.patch(session._id, { status: "cancelled", failureCode: "UPLOAD_CANCELLED", updatedAt: Date.now() });
        session = (await ctx.db.get(session._id))!;
      }
      receipts.push({ operationId: ref.operationId, ...await currentUploadReceipt(ctx, session, access.policy.visibility) });
    }
    const attached = receipts.filter(receipt => receipt.status === "attached").length;
    const pending = receipts.filter(receipt => ["awaiting_put", "receiving", "transferring", "finishing", "transfer_failed", "put_received_awaiting_finish"].includes(receipt.status)).length;
    return batch || args.mode === "close"
      ? { batchId: batch?._id, closed: pending === 0, complete: attached === receipts.length, attached, pending, receipts }
      : receipts[0];
  },
});
