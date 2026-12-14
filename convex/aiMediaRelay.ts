import { ConvexError, v } from "convex/values";
import { errors as joseErrors } from "jose";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type ActionCtx, type QueryCtx } from "./_generated/server";
import { readMediaCapability, signMediaCapability } from "./lib/aiMediaCapability";
import { requireOrdinaryAiUploadCommit } from "./lib/aiUploadSession";
import { planRelayChunks, sha256Hex } from "./lib/media/uploadContract";
import { relayCap } from "./lib/aiUploadCaps";
import { limitsFor } from "./usageLimits";
import { authorizeRelaySession, handlePut } from "./aiUploads";
import { checkRelayType, matchesRelaySignature, readRelayBytes, relayError, relayFailure, writeMayHaveLanded } from "./lib/aiRelayResponse";

const cache = { "Cache-Control": "private, no-store" };
const commitLimit = 64 * 1024;
const leaseMs = 3 * 60_000;
const stagingGraceMs = 5 * 60_000;

function invalid(message: string): never {
  throw new ConvexError({ code: "INVALID_UPLOAD", message });
}

const restArgs = {
  uploadSessionId: v.id("photoUploadSessions"), apiKeyId: v.id("apiKeys"), originalKey: v.string(),
};
type RestArgs = { uploadSessionId: Id<"photoUploadSessions">; apiKeyId: Id<"apiKeys">; originalKey: string };

async function resolveRest(ctx: QueryCtx, args: RestArgs & { capabilityExpired?: boolean }) {
  const session = await ctx.db.get(args.uploadSessionId);
  if (!session || session.aiUpload || session.originalStorageKey !== args.originalKey) return relayError("not_found");
  try {
    await requireOrdinaryAiUploadCommit(ctx, session, {
      apiKeyId: args.apiKeyId, createdByUserId: session.createdByUserId,
    });
  } catch { return relayError("not_found"); }
  if (args.capabilityExpired || session.expiresAt <= Date.now()) return relayError("session_expired");
  if (!["authorized", "completed"].includes(session.status)) return relayError("session_superseded");
  return session;
}

export const resolveRestUpload = internalQuery({ args: { ...restArgs, capabilityExpired: v.optional(v.boolean()) }, handler: resolveRest });

export const claimRestUpload = internalMutation({
  args: restArgs,
  handler: async (ctx, args) => {
    const session = await resolveRest(ctx, args);
    if (session.completedPhotoId || (session.processingUntil ?? 0) > Date.now()) {
      return relayError("session_superseded");
    }
    const lease = Date.now() + leaseMs;
    await ctx.db.patch(session._id, { processingUntil: lease });
    return lease;
  },
});

export const releaseRestUpload = internalMutation({
  args: { uploadSessionId: v.id("photoUploadSessions"), lease: v.number() },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.uploadSessionId);
    if (session?.processingUntil === args.lease) await ctx.db.patch(session._id, { processingUntil: undefined });
  },
});

export const deleteChunk = internalMutation({
  args: { id: v.id("_storage") },
  handler: async (ctx, { id }) => {
    if (await ctx.db.system.get(id)) await ctx.storage.delete(id);
  },
});

async function stage(ctx: ActionCtx, bytes: Uint8Array<ArrayBuffer>, expiresAt: number) {
  const id = await ctx.storage.store(new Blob([bytes]));
  try {
    await ctx.scheduler.runAt(expiresAt + stagingGraceMs, internal.aiMediaRelay.deleteChunk, { id });
  } catch (error) {
    await ctx.storage.delete(id);
    throw error;
  }
  return id;
}

function transferTarget(session: Doc<"photoUploadSessions">, variant: string | null) {
  if (variant === null) return {
    bucket: session.originalBucket, key: session.originalStorageKey,
    mimeType: session.expectedMimeType, sizeBytes: session.expectedSizeBytes,
  };
  const derivative = session.derivativeUploads?.find(entry => entry.variant === variant);
  if (!derivative) return invalid("Upload variant not found.");
  return {
    bucket: derivative.bucket, key: derivative.storageKey,
    mimeType: derivative.expectedMimeType, sizeBytes: derivative.expectedSizeBytes,
  };
}

async function verifyReceipts(request: Request, binding: string, count: number) {
  const body = JSON.parse(new TextDecoder().decode(await readRelayBytes(request, commitLimit, false)));
  if (!Array.isArray(body?.receipts) || body.receipts.length !== count ||
      body.receipts.some((receipt: unknown) => typeof receipt !== "string")) {
    return relayError("invalid_parts");
  }
  const blobs: Id<"_storage">[] = [];
  for (const [index, receipt] of body.receipts.entries()) {
    const claims = await readMediaCapability("relay-chunk", receipt);
    if (claims.binding !== binding || claims.index !== index || typeof claims.blob !== "string") {
      return relayError("invalid_parts");
    }
    blobs.push(claims.blob as Id<"_storage">);
  }
  return blobs;
}

export async function handleAiMediaRelay(ctx: ActionCtx, request: Request) {
  const url = new URL(request.url);
  const chunk = url.searchParams.get("chunk");
  const token = url.searchParams.get("token") ?? "";
  const uploadSessionId = url.searchParams.get("session") as Id<"photoUploadSessions">;
  const rest = url.searchParams.get("kind") === "rest";
  if (!rest && chunk === null && request.method === "PUT") return handlePut(ctx, request);

  let authorized = false;
  let uncertain = true;
  let cleanup: (() => Promise<unknown>) | undefined;
  try {
    let capabilityExpired = false;
    const claims = rest ? await readMediaCapability("rest-put", token).catch(error => {
      if (!(error instanceof joseErrors.JWTExpired)) throw error;
      capabilityExpired = true;
      return error.payload;
    }) : undefined;
    if (claims && (claims.sub !== uploadSessionId || typeof claims.keyId !== "string" ||
        typeof claims.originalKey !== "string")) return invalid("Upload not found.");
    const restScope = claims && {
      uploadSessionId, apiKeyId: claims.keyId as Id<"apiKeys">, originalKey: claims.originalKey as string,
    };
    const session = restScope
      ? await ctx.runQuery(internal.aiMediaRelay.resolveRestUpload, { ...restScope, capabilityExpired })
      : await authorizeRelaySession(ctx, uploadSessionId, token);
    authorized = true;
    const variant = typeof claims?.variant === "string" ? claims.variant : null;
    const target = transferTarget(session, variant);
    if (!session.completedPhotoId && !session.aiUpload?.transferred) {
      if (session.aiUpload?.putState && session.aiUpload.putState !== "awaiting") return relayError("session_superseded");
      const limits = await ctx.runQuery(internal.aiMediaRelay.transferLimit, { uploadSessionId });
      if (target.sizeBytes > limits) return relayError("size_mismatch");
    }
    if (session.completedPhotoId || session.aiUpload?.transferred) {
      return request.method === "POST" || rest ? Response.json({ ok: true }, { headers: cache }) : relayFailure(undefined, "session_superseded");
    }
    const chunks = planRelayChunks(target.sizeBytes);
    const binding = await sha256Hex(new TextEncoder().encode(token));
    const expiresAt = Math.min(session.expiresAt, session.aiUpload?.expiresAt ?? Infinity, claims?.exp ? claims.exp * 1000 : Infinity);
    if (request.method === "PUT" && chunk !== null) {
      const index = /^\d+$/.test(chunk) ? Number(chunk) : -1;
      const expected = chunks[index]?.sizeBytes;
      if (expected === undefined) return relayError("invalid_parts");
      checkRelayType(request, target.mimeType);
      const bytes = await readRelayBytes(request, expected);
      if (!index && !matchesRelaySignature(bytes, target.mimeType)) return relayError("wrong_type");
      if (!restScope) await ctx.runMutation(internal.aiUploads.noteChunk, { uploadSessionId, token, index });
      const blob = await stage(ctx, bytes, expiresAt);
      const receipt = await signMediaCapability("relay-chunk", { binding, index, blob }, expiresAt);
      return Response.json({ receipt }, { headers: cache });
    }

    let blobs;
    if (request.method === "POST") {
      try { blobs = await verifyReceipts(request, binding, chunks.length); }
      catch (error) {
        if (error instanceof ConvexError && typeof error.data === "object" &&
            error.data && "code" in error.data && error.data.code === "size_mismatch") throw error;
        return relayError("invalid_parts");
      }
    } else {
      if (chunks.length !== 1) return relayError("invalid_parts");
      checkRelayType(request, target.mimeType);
      const bytes = await readRelayBytes(request, target.sizeBytes);
      if (!matchesRelaySignature(bytes, target.mimeType)) return relayError("wrong_type");
      blobs = [await stage(ctx, bytes, expiresAt)];
    }

    let restLease: number | undefined;
    if (restScope) {
      restLease = await ctx.runMutation(internal.aiMediaRelay.claimRestUpload, restScope);
      cleanup = () => ctx.runMutation(internal.aiMediaRelay.releaseRestUpload, { uploadSessionId, lease: restLease! });
    } else {
      await ctx.runMutation(internal.aiUploads.claimPut, { uploadSessionId, token });
      cleanup = () => ctx.runMutation(internal.aiUploads.failPut, { uploadSessionId, token, uncertain: !!session.aiUpload?.putUncertain || uncertain });
    }
    await ctx.runAction(internal.aiMediaMultipart.store, {
      ...target, uploadSessionId, token, restScope, blobs, expiresAt, recoverOnly: session.aiUpload?.putUncertain,
      sha256: session.aiUpload?.sha256 ?? (typeof claims?.sha256 === "string" ? claims.sha256 : undefined),
    });
    if (!restScope) {
      await ctx.runMutation(internal.aiUploads.transferred, { uploadSessionId, token });
      cleanup = undefined;
    }
    return Response.json({ ok: true }, { headers: cache });
  } catch (error) {
    uncertain = writeMayHaveLanded(error);
    return relayFailure(error, authorized ? "unavailable" : "not_found");
  } finally {
    await cleanup?.().catch(() => undefined);
  }
}

export const transferLimit = internalQuery({
  args: { uploadSessionId: v.id("photoUploadSessions") },
  handler: async (ctx, { uploadSessionId }) => {
    const session = await ctx.db.get(uploadSessionId);
    if (!session) return 0;
    const info = await limitsFor(ctx, session.householdId);
    const kind = session.mediaKind === "audio" ? session.audioKind ?? "audio" : session.mediaKind ?? "image";
    return relayCap(kind, info.site, info.override);
  },
});
