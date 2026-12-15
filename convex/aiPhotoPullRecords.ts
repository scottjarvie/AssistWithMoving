import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { requireOrdinaryAiUploadCommit, uploadTarget, uploadTargetValidator } from "./lib/aiUploadSession";
import { mcpPrincipalValidator, requireMcpMove } from "./lib/mcpGrantAccess";
import { requireMoveForSubject } from "./lib/mcpIdentity";
import { assertUploadTarget, photoReadBack } from "./lib/aiPhotoReceipt";
import { photoPullInputFields } from "./lib/aiPhotoInput";
import type { Infer } from "convex/values";
import { limitsFor } from "./usageLimits";
import { filesCap, relayCap } from "./lib/aiUploadCaps";

export const pullScopeFields = {
  principal: mcpPrincipalValidator,
  legacy: v.optional(v.boolean()),
  moveId: v.id("moves"),
  householdId: v.optional(v.id("households")),
};
export const pullScopeValidator = v.object(pullScopeFields);
type Scope = Infer<typeof pullScopeValidator>;
const targetFields = { ...pullScopeFields, attachTo: photoPullInputFields.attachTo };

async function requirePullScope(ctx: QueryCtx | MutationCtx, args: Scope & {
  attachTo?: Infer<typeof uploadTargetValidator>;
}) {
  const move = await ctx.db.get(args.moveId);
  if (!move || move.archivedAt !== undefined || (args.householdId && args.householdId !== move.householdId)) throw new ConvexError("Move not found.");
  const policy = args.legacy
    ? await requireMoveForSubject(ctx, args.principal.subject, move.householdId, move._id, "inventory:edit")
    : (await requireMcpMove(ctx, args.principal, move._id, "inventory:edit", "moving.work.write")).policy;
  const actor = {
    apiKeyId: "mcp-oauth", createdByUserId: policy.actor.userId,
    oauthCaller: { subject: args.principal.subject, claims: { client_id: args.principal.clientId } },
  };
  await requireOrdinaryAiUploadCommit(ctx, { ...moveScope(move), createdByUserId: actor.createdByUserId }, actor);
  await assertUploadTarget(ctx, move._id, args.attachTo);
  return { actor, visibility: policy.visibility, ...moveScope(move) };
}

function moveScope(move: { _id: Scope["moveId"]; householdId: NonNullable<Scope["householdId"]> }) {
  return { moveId: move._id, householdId: move.householdId };
}

export const preflight = internalQuery({
  args: targetFields,
  handler: async (ctx, args) => {
    const scope = await requirePullScope(ctx, args);
    const limits = await limitsFor(ctx, scope.householdId);
    return { ...scope, maxFiles: Math.min(25, filesCap(limits.site, limits.override)), maxBytes: relayCap("image", limits.site, limits.override) };
  },
});

export const bindOperation = internalMutation({
  args: {
    ...targetFields, operationId: v.string(), fingerprint: v.string(),
    photoId: v.optional(v.id("itemPhotos")),
  },
  handler: async (ctx, args) => {
    const scope = await requirePullScope(ctx, args);
    const ownerId = scope.actor.createdByUserId;
    const previous = await ctx.db.query("aiPhotoPullOperations").withIndex("by_operation", q =>
      q.eq("moveId", args.moveId).eq("ownerId", ownerId).eq("clientId", args.principal.clientId)
        .eq("operationId", args.operationId)).unique();
    if (previous && previous.fingerprint !== args.fingerprint) {
      throw new ConvexError({ code: "OPERATION_CONFLICT", message: "This operationId is bound to a different photo source or target." });
    }
    const photoId = args.photoId ?? previous?.photoId;
    const readBack = photoId ? photoReadBack(await ctx.db.get(photoId), { ...scope, target: uploadTarget(args.attachTo) }) : null;
    if (args.photoId && !readBack) throw new ConvexError("The photo could not be verified on this target.");
    if (previous) {
      if (args.photoId) await ctx.db.patch(previous._id, { photoId: args.photoId });
    } else {
      await ctx.db.insert("aiPhotoPullOperations", {
        moveId: args.moveId, ownerId, clientId: args.principal.clientId, operationId: args.operationId,
        fingerprint: args.fingerprint, photoId: args.photoId,
      });
    }
    return readBack;
  },
});

export const claimWrite = internalMutation({
  args: { ...targetFields, uploadSessionId: v.id("photoUploadSessions"), sha256: v.string() },
  handler: async (ctx, args) => {
    const scope = await requirePullScope(ctx, args);
    const session = await ctx.db.get(args.uploadSessionId);
    if (!session || session.createdByUserId !== scope.actor.createdByUserId || session.moveId !== args.moveId ||
        session.householdId !== scope.householdId || session.aiUpload || !session.operationId?.endsWith(":" + args.sha256) ||
        (session.status !== "authorized" && !session.completedPhotoId)) throw new ConvexError("Upload not found.");
    if (session.completedPhotoId) return { photoId: session.completedPhotoId };
    if ((session.pullWriteUntil ?? 0) > Date.now()) {
      throw new ConvexError({ code: "upload_in_progress", message: "This original is already being attached. Retry the same operation." });
    }
    const lease = Date.now() + 3 * 60_000;
    await ctx.db.patch(session._id, { pullWriteUntil: lease });
    return { lease, bucket: session.originalBucket, key: session.originalStorageKey };
  },
});

export const releaseWrite = internalMutation({
  args: { uploadSessionId: v.id("photoUploadSessions"), lease: v.number() },
  handler: async (ctx, { uploadSessionId, lease }) => {
    const session = await ctx.db.get(uploadSessionId);
    if (session?.pullWriteUntil === lease) await ctx.db.patch(uploadSessionId, { pullWriteUntil: undefined });
  },
});
