import { sha256Hex } from "./media/uploadContract";
import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx, MutationCtx } from "../_generated/server";
import type { McpPrincipal } from "./mcpGrantAccess";
import { accessState, connectionAccess, keyScopes, oauthIdentity, oauthScopes, readAccess, readConnection } from "./carriedAccess";
import { agentAccessDisabled, resolveMoveAccess } from "./moveAccess";
import { oauthClientIdFromClaims } from "./mcpClientIdentity";
import { requireMoveForSubject } from "./mcpIdentity";

export const uploadTargetFields = {
  itemId: v.optional(v.id("items")),
  boxId: v.optional(v.id("boxes")),
  spaceId: v.optional(v.id("moveSpaces")),
  transportResourceId: v.optional(v.id("transportResources")),
  transportZoneId: v.optional(v.id("transportZones")),
  room: v.optional(v.string()),
};
export const uploadTargetValidator = v.object(uploadTargetFields);
export type UploadTarget = Infer<typeof uploadTargetValidator>;

export function uploadTarget(input?: UploadTarget): UploadTarget {
  return {
    itemId: input?.itemId, boxId: input?.boxId, spaceId: input?.spaceId,
    transportResourceId: input?.transportResourceId, transportZoneId: input?.transportZoneId,
    room: input?.room?.trim() || undefined,
  };
}

export function targetMatches(a: UploadTarget, b: UploadTarget) {
  return JSON.stringify(uploadTarget(a)) === JSON.stringify(uploadTarget(b));
}

const principalValidator = v.object({ issuer: v.string(), subject: v.string(), clientId: v.string(), clientName: v.optional(v.string()) });
export const uploadAuthorizationValidator = v.object({ principal: principalValidator, token: v.string(), sha256: v.string(), transport: v.optional(v.string()), batchKey: v.optional(v.string()), protectedSessions: v.optional(v.array(v.id("photoUploadSessions"))), width: v.optional(v.number()), height: v.optional(v.number()), uploadSessionId: v.optional(v.id("photoUploadSessions")) });
export type UploadAuthorization = Infer<typeof uploadAuthorizationValidator>;
export function uploadUnavailable(): never { throw new ConvexError({ code: "INVALID_UPLOAD", message: "Upload not found or no longer available to this connection." }); }
export function sameUploadPrincipal(a: McpPrincipal, b: McpPrincipal) { return a.subject === b.subject && a.issuer === b.issuer && a.clientId === b.clientId; }

/** Recheck the admitted credential inside the transaction that creates the photo. */
export async function requireOrdinaryAiUploadCommit(
  ctx: QueryCtx | MutationCtx,
  session: Pick<Doc<"photoUploadSessions">, "createdByUserId" | "moveId" | "householdId">,
  actor: { apiKeyId: string; createdByUserId: Id<"users">; oauthCaller?: { subject: string; claims?: Record<string, unknown> } },
) {
  const { createdByUserId, moveId, householdId } = session;
  if (actor.createdByUserId !== createdByUserId) return uploadUnavailable();
  const user = await ctx.db.get(createdByUserId);
  if (user?.status !== "active") return uploadUnavailable();

  let identity: string;
  if (actor.apiKeyId === "mcp-oauth") {
    if (actor.oauthCaller?.subject !== user.clerkUserId) return uploadUnavailable();
    const clientId = oauthClientIdFromClaims(actor.oauthCaller.claims);
    if (!clientId) return uploadUnavailable();
    identity = oauthIdentity(clientId);
  } else {
    const keyId = ctx.db.normalizeId("apiKeys", actor.apiKeyId);
    const key = keyId && await ctx.db.get(keyId);
    if (!key || key.createdByUserId !== createdByUserId || key.householdId !== householdId || key.credentialRetiredAt !== undefined) {
      return uploadUnavailable();
    }
    identity = `key:${key._id}`;
  }

  const [root, connection] = await Promise.all([
    readAccess(ctx, createdByUserId),
    readConnection(ctx, createdByUserId, identity),
  ]);
  if (!root || !connection) return uploadUnavailable();
  const access = connectionAccess(root, connection);
  if (accessState(access, connection) !== "active" || (access.moveIds && !access.moveIds.includes(moveId))) return uploadUnavailable();

  if (connection.kind === "oauth") {
    if (!actor.oauthCaller || !oauthScopes(access).includes("moving.work.write")) return uploadUnavailable();
    try {
      await requireMoveForSubject(ctx, actor.oauthCaller.subject, householdId, moveId, "inventory:edit");
    } catch {
      return uploadUnavailable();
    }
  } else {
    if (!keyScopes(access).includes("photos/write")) return uploadUnavailable();
    try {
      if (agentAccessDisabled(await resolveMoveAccess(ctx, createdByUserId, householdId, moveId))) return uploadUnavailable();
    } catch {
      return uploadUnavailable();
    }
  }
}

/** Only connection entry points call this; ordinary lifecycle callers never do. */
export async function requireAiUploadSession(ctx: QueryCtx | MutationCtx, args: {
  principal?: McpPrincipal; token?: string; uploadSessionId?: Id<"photoUploadSessions">;
  actorUserId?: Id<"users">; moveId?: Id<"moves">; householdId?: Id<"households">; operationId?: string;
  declaration?: Pick<UploadAuthorization, "sha256" | "width" | "height" | "transport">;
  begin?: boolean; allowOrdinary?: boolean; inspect?: boolean;
}) {
  let session = args.uploadSessionId ? await ctx.db.get(args.uploadSessionId) : null;
  if (args.allowOrdinary) {
    if (!session && args.operationId && args.actorUserId && args.householdId && args.moveId) {
      const key = `${args.moveId}:${args.actorUserId}:${args.operationId}`;
      session = await ctx.db.query("photoUploadSessions").withIndex("by_household_operation", q => q.eq("householdId", args.householdId!).eq("operationId", key)).unique();
    }
    if (!session?.aiUpload) return null;
  }
  const principal = args.principal ?? session?.aiUpload?.principal;
  const moveId = args.moveId ?? session?.moveId;
  if (!principal || !moveId || (!args.principal && !args.token)) return uploadUnavailable();
  // Lazy loading keeps connection-only initialization out of person/job paths.
  const { requireMcpMove } = await import("./mcpGrantAccess");
  const access = await requireMcpMove(ctx, principal, moveId, "inventory:edit", "moving.work.write");
  if (args.actorUserId && args.actorUserId !== access.policy.actor.userId) return uploadUnavailable();
  if (args.householdId && args.householdId !== access.move.householdId) return uploadUnavailable();
  if (args.operationId && !session) {
    const key = `${moveId}:${access.policy.actor.userId}:${args.operationId}`;
    session = await ctx.db.query("photoUploadSessions").withIndex("by_household_operation", q => q.eq("householdId", access.move.householdId).eq("operationId", key)).unique();
  }
  if (args.uploadSessionId && !session) return uploadUnavailable();
  if (session) {
    const binding = session.aiUpload;
    if (!binding || !sameUploadPrincipal(principal, binding.principal) || session.moveId !== moveId || session.householdId !== access.move.householdId || session.createdByUserId !== access.policy.actor.userId) return uploadUnavailable();
    if (args.begin && binding.putState === "in_progress" && !session.cleanupCompletedAt) return uploadUnavailable();
    if (args.operationId && session.operationId !== `${moveId}:${access.policy.actor.userId}:${args.operationId}`) return uploadUnavailable();
    if (args.token !== undefined && (args.token !== binding.token || binding.attemptKey !== session.originalStorageKey || ((!args.principal || !session.completedPhotoId) && Math.min(binding.expiresAt ?? session.expiresAt, session.expiresAt) <= Date.now()))) return uploadUnavailable();
    if (args.declaration && (args.declaration.sha256 !== binding.sha256 || args.declaration.width !== binding.width || args.declaration.height !== binding.height || (args.declaration.transport && binding.transport && args.declaration.transport !== binding.transport))) throw new ConvexError({ code: "OPERATION_CONFLICT", message: "This operationId already names different media." });
    if (!args.inspect && !args.begin && !session.completedPhotoId && (session.status !== "authorized" || session.expiresAt <= Date.now())) return uploadUnavailable();
    // A URL capability is the PUT credential. A supplied browser/other identity
    // must not be used to impersonate the connection that owns that capability.
    if (!args.principal) {
      const identity = await ctx.auth.getUserIdentity();
      if (identity) {
        const { oauthClientIdFromClaims } = await import("./mcpClientIdentity");
        if (identity.subject !== principal.subject || identity.issuer.replace(/\/+$/, "") !== principal.issuer.replace(/\/+$/, "") || oauthClientIdFromClaims(identity) !== principal.clientId) return uploadUnavailable();
      }
    }
  }
  return { ...access, session, principal };
}

export async function uploadBinding(previous: Doc<"photoUploadSessions"> | null, auth: UploadAuthorization, key: string, expiresAt: number): Promise<NonNullable<Doc<"photoUploadSessions">["aiUpload"]>> {
  const old = previous?.aiUpload;
  if (previous?.status === "authorized" && old?.attemptKey === key && old.putState !== "failed" && (old.expiresAt ?? previous!.expiresAt) > Date.now()) return old;
  return { principal: auth.principal, token: auth.token, previousTokenHash: old ? await sha256Hex(new TextEncoder().encode(old.token)) : undefined, sha256: auth.sha256, transport: auth.transport ?? old?.transport, batchKey: auth.batchKey, width: auth.width, height: auth.height, attemptKey: key, expiresAt, transferred: false, putState: "awaiting", putUncertain: old?.attemptKey === key && old.putUncertain === true };
}
export function hasVerifiedRelayTransfer(binding: Doc<"photoUploadSessions">["aiUpload"]) {
  return binding?.transferred === true && (binding.putState === undefined || binding.putState === "succeeded");
}

export function uploadActor(session: Doc<"photoUploadSessions">) {
  const binding = session.aiUpload!;
  return { apiKeyId: "mcp-oauth", createdByUserId: session.createdByUserId, oauthCaller: { subject: binding.principal.subject, claims: { client_id: binding.principal.clientId } }, uploadAuthorization: { principal: binding.principal, token: binding.token, sha256: binding.sha256, transport: binding.transport, batchKey: binding.batchKey, width: binding.width, height: binding.height, uploadSessionId: session._id } };
}

export async function checkAiUploadFile(ctx: QueryCtx | MutationCtx, householdId: Id<"households">, input: {
  operationId: string; sha256: string; sizeBytes: number; mimeType: string;
  width?: number; height?: number; audioKind?: "audio" | "voicenote";
}) {
  const { assertOriginalUploadFileShape, assertImageDimensions } = await import("./mediaStorage");
  const { relayCap, sha256Pattern } = await import("./aiUploadCaps");
  const { limitsFor } = await import("../usageLimits");
  const { checkFileSize } = await import("./usageLimits/core");
  if (!sha256Pattern.test(input.sha256) || !input.operationId.trim() || !Number.isSafeInteger(input.sizeBytes)) return uploadUnavailable();
  let shape;
  try {
    shape = assertOriginalUploadFileShape(input, Number.MAX_SAFE_INTEGER);
    assertImageDimensions({ mediaKind: shape.mediaKind, mimeType: shape.mimeType, width: input.width, height: input.height });
  } catch (error) { throw new ConvexError({ code: "INVALID_UPLOAD", message: error instanceof Error ? error.message : "Invalid upload declaration." }); }
  const info = await limitsFor(ctx, householdId);
  const kind = shape.mediaKind === "audio" ? input.audioKind ?? "audio" : shape.mediaKind;
  const refusal = checkFileSize(kind, input.sizeBytes, relayCap(kind, info.site, info.override));
  if (refusal) throw new ConvexError(refusal);
}
