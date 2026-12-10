import { ConvexError, v } from "convex/values";

import { officialCpscRecallUrl } from "../shared/cpsc-recalls";
import { internalMutation, internalQuery } from "./_generated/server";
import { requireCurrentUser } from "./lib/auth";
import { cpscPayloadFits, cpscRecallPayload } from "./lib/cpscRecallPayload";
import { mcpError, mcpPrincipalValidator, requireMcpGrant } from "./lib/mcpGrantAccess";
import { isDeletedUser } from "./lib/proPassAccess";

export const CPSC_CACHE_SLOTS = 250;
export const CPSC_CACHE_TTL_MS = 24 * 60 * 60 * 1_000;

function cacheSlot(key: string) {
  if (!/^[0-9a-f]{64}$/.test(key)) throw new ConvexError("Invalid recall cache key.");
  return Number.parseInt(key.slice(0, 8), 16) % CPSC_CACHE_SLOTS;
}

export const read = internalQuery({
  args: { key: v.string(), principal: v.optional(mcpPrincipalValidator) },
  handler: async (ctx, { key, principal }) => {
    const user = principal
      ? (await requireMcpGrant(ctx, principal, "moving.context.read", null)).user
      : await requireCurrentUser(ctx);
    if (user.status !== "active" || await isDeletedUser(ctx, user)) {
      if (principal) mcpError("FORBIDDEN", "This Assist With Moving account is not active.", "Open Assist With Moving to check your account.");
      throw new ConvexError("An active Assist With Moving account is required.");
    }

    const row = await ctx.db.query("cpscRecallCache")
      .withIndex("by_slot", (q) => q.eq("slot", cacheSlot(key)))
      .unique();
    return row?.key === key && row.expiresAt > Date.now() ? row.payload : null;
  },
});

export const store = internalMutation({
  args: { key: v.string(), payload: cpscRecallPayload },
  handler: async (ctx, { key, payload }) => {
    if (!cpscPayloadFits(payload) ||
        payload.recalls.some(({ url }) => url !== null && officialCpscRecallUrl(url) !== url)) {
      throw new ConvexError("Invalid recall cache payload.");
    }
    const slot = cacheSlot(key);
    const row = await ctx.db.query("cpscRecallCache").withIndex("by_slot", (q) => q.eq("slot", slot)).unique();
    const now = Date.now();
    if (row?.key === key && row.expiresAt > now) return;
    const replacement = { slot, key, payload, expiresAt: now + CPSC_CACHE_TTL_MS };
    if (row) await ctx.db.replace(row._id, replacement);
    else await ctx.db.insert("cpscRecallCache", replacement);
  },
});
