import { ConvexError, v } from "convex/values";

import { CPSC_KEYWORD_HELP, normalizeCpscKeyword, officialCpscRecallUrl } from "../shared/cpsc-recalls";
import { internalMutation, internalQuery } from "./_generated/server";
import { AuthorizationError, requireCurrentUser } from "./lib/auth";
import { cpscPayloadFits, cpscRecallDates, cpscRecallPayload } from "./lib/cpscRecallPayload";
import { mcpError, mcpPrincipalValidator, requireMcpGrant } from "./lib/mcpGrantAccess";
import { isClerkSubjectDeleted, isDeletedUser } from "./lib/proPassAccess";

export const CPSC_CACHE_SLOTS = 250;
export const CPSC_CACHE_TTL_MS = 24 * 60 * 60 * 1_000;

function cacheSlot(key: string) {
  if (!/^[0-9a-f]{64}$/.test(key)) throw new ConvexError("Invalid recall cache key.");
  return Number.parseInt(key.slice(0, 8), 16) % CPSC_CACHE_SLOTS;
}

function refuseInactiveMcpAccount(): never {
  mcpError("FORBIDDEN", "This Assist With Moving account is not active.", "Open Assist With Moving to check your account.");
}

export const read = internalQuery({
  args: { input: v.string(), principal: v.optional(mcpPrincipalValidator) },
  handler: async (ctx, { input, principal }) => {
    const user = principal
      ? (await requireMcpGrant(ctx, principal, "moving.context.read", null).catch(async (error: unknown) => {
          // Completed deletion replaces the user row's Clerk subject.
          if (error instanceof AuthorizationError && await isClerkSubjectDeleted(ctx, principal.subject)) {
            refuseInactiveMcpAccount();
          }
          throw error;
        })).user
      : await requireCurrentUser(ctx);
    if (user.status !== "active" || await isDeletedUser(ctx, user)) {
      if (principal) refuseInactiveMcpAccount();
      throw new ConvexError("An active Assist With Moving account is required.");
    }

    const keyword = normalizeCpscKeyword(input);
    if (keyword === null) {
      if (principal) mcpError("INVALID_INPUT", CPSC_KEYWORD_HELP, "Retry with a household product keyword.");
      throw new ConvexError(CPSC_KEYWORD_HELP);
    }

    const dates = cpscRecallDates();
    const cacheIdentity = new TextEncoder().encode(JSON.stringify([keyword, dates.sinceDate, dates.retrySinceDate]));
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", cacheIdentity));
    const key = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const row = await ctx.db.query("cpscRecallCache")
      .withIndex("by_slot", (q) => q.eq("slot", cacheSlot(key)))
      .unique();
    const sinceDate = row?.payload.sinceDate;
    const payload = row?.key === key && row.expiresAt > Date.now() &&
      (sinceDate === dates.sinceDate || sinceDate === dates.retrySinceDate)
      ? { ...row.payload, sinceDate }
      : null;
    return { keyword, key, dates, payload };
  },
});

export const store = internalMutation({
  args: { key: v.string(), payload: v.object({ ...cpscRecallPayload.fields, sinceDate: v.string() }) },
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
