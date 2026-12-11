/**
 * The only door to staged walkthrough media.
 *
 * A relay token names one asset and one variant and is signed with HMAC-SHA256;
 * it never carries a storage id, bucket, endpoint or object key. Possessing a
 * token is not enough: every fetch re-checks, at that moment, that
 *   - the person's account is active,
 *   - a web token is presented with that same person's own signed-in session
 *     and they can still read the move,
 *   - an MCP token's connection still has an active, unexpired grant with the
 *     evidence scope that reaches this move (re-read from the database),
 *   - the walkthrough belongs to that person and the asset is still staged and
 *     inside its seven days.
 * Anything else is a plain 404, so a refusal does not reveal what exists.
 */
import { v } from "convex/values";
import { internalQuery, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { requireMovePermission, requireSignedInUserActor } from "./lib/permissions";
import { requirePersonConnectionManagement } from "./lib/personConnectionManagement";
import { matchesStagedMagic } from "./lib/walkthroughPolicy";
import { isLiveStaged } from "./lib/walkthroughStaging";
import { readWalkthroughStageToken, type WalkthroughStageVariant } from "./lib/walkthroughStageToken";
import { requireMcpWalkthrough } from "./mcpWalkthroughs";

const KIND_OF_VARIANT: Record<WalkthroughStageVariant, Doc<"walkthroughAssets">["kind"]> = {
  still: "frame", crop: "frame", sheet: "sheet", audio: "audio",
};

export const resolveStageFetch = internalQuery({
  args: { token: v.string() },
  handler: async (ctx, args): Promise<{ storageId: Id<"_storage">; contentType: "image/jpeg" | "audio/wav" } | null> => {
    const now = Date.now();
    const claims = await readWalkthroughStageToken(args.token, now);
    if (!claims) return null;
    const assetId = ctx.db.normalizeId("walkthroughAssets", claims.a);
    const asset = assetId ? await ctx.db.get(assetId) : null;
    if (!asset || asset.kind !== KIND_OF_VARIANT[claims.v] || !isLiveStaged(asset, now)) return null;
    const walkthrough = await ctx.db.get(asset.walkthroughId);
    if (!walkthrough || walkthrough.state !== "ready" || walkthrough.createdByUserId !== asset.createdByUserId) return null;
    try {
      if (claims.p === "web") {
        if (claims.u !== asset.createdByUserId) return null;
        // Gallery links open only with the person's own website session, never an OAuth token.
        await requirePersonConnectionManagement(ctx);
        const policy = await requireMovePermission(ctx, asset.householdId, asset.moveId, "inventory:read");
        const userId = requireSignedInUserActor(policy.actor).userId;
        const [user, move] = await Promise.all([ctx.db.get(userId), ctx.db.get(asset.moveId)]);
        if (userId !== asset.createdByUserId || user?.status !== "active" || !move || move.archivedAt !== undefined) return null;
      } else {
        await requireMcpWalkthrough(ctx, { issuer: claims.i, subject: claims.s, clientId: claims.c }, walkthrough._id, {
          action: "inventory:read", scope: "moving.evidence.read",
        });
      }
    } catch {
      return null;
    }
    const storageId = claims.v === "crop" ? asset.cropStorageId : asset.storageId;
    if (!storageId) return null;
    return { storageId, contentType: claims.v === "audio" ? "audio/wav" : "image/jpeg" };
  },
});

export async function handleWalkthroughStageFetch(ctx: ActionCtx, request: Request): Promise<Response> {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  try {
    const token = new URL(request.url).searchParams.get("token") ?? "";
    if (!token || token.length > 2_048) return new Response(null, { status: 404, headers });
    const source = await ctx.runQuery(internal.walkthroughRelay.resolveStageFetch, { token });
    if (!source) return new Response(null, { status: 404, headers });
    const blob = await ctx.storage.get(source.storageId);
    if (!blob) return new Response(null, { status: 404, headers });
    // Never trust the upload's Content-Type: serve only bytes that really are the kind named.
    if (!matchesStagedMagic(source.contentType, new Uint8Array(await blob.slice(0, 12).arrayBuffer()))) {
      return new Response(null, { status: 404, headers });
    }
    headers.set("Content-Type", source.contentType);
    headers.set("Content-Length", String(blob.size));
    headers.set("Content-Disposition", "inline");
    return new Response(blob, { headers });
  } catch {
    return new Response(null, { status: 404, headers });
  }
}
