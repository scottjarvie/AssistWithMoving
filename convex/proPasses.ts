/**
 * Friend and tester Pro passes on /admin: complimentary Pro, no payments, no billing changes.
 * The shared kit (lib/usageLimits/pro-pass-convex.ts, assistwithlife pro-pass-admin v1.1.0) does
 * the pass rules; this file adds Moving's guard and the person-level rules in lib/proPassAccess.ts.
 *
 * - Every function first needs a live Moving website session (Clerk `sess_` id, our own origin, no
 *   OAuth or API-key markers) *and* an active admin account. Anything else is `not_admin`, before
 *   an argument or row is read.
 * - A grant resolves the person once: an account id brings its verified email, an email brings its
 *   one active account, so the kit extends the existing pass instead of starting a second one.
 * - Revoke ends every live pass that gives that person Pro, so Pro always ends at once.
 * - A deleted or disabled account cannot be given Pro (grant, +1 year or Give Pro again).
 */
import { ConvexError, v } from "convex/values";
import type { DataModel } from "./_generated/dataModel";
import { mutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { requireAppAdmin } from "./lib/admin";
import { requirePersonConnectionManagement } from "./lib/personConnectionManagement";
import {
  activeAccount,
  activeAccountsWithEmail,
  recordProPassAudit,
  revokeSiblingProPasses,
} from "./lib/proPassAccess";
import { makeProPassAdminFunctions, proPassAdminHandlers } from "./lib/usageLimits/pro-pass-convex";
import { normalizeProPassEmail, normalizeProPassUserId } from "./lib/usageLimits/pro-passes";

const NOT_ADMIN = { code: "not_admin", message: "Only an admin can manage Pro passes" };

/** The admin's Moving account id, or a throw. Used by the kit and by every wrapper below. */
async function requireProPassAdmin(ctx: QueryCtx | MutationCtx): Promise<string> {
  await requirePersonConnectionManagement(ctx);
  const admin = await requireAppAdmin(ctx);
  return String(admin._id);
}

/** Fail closed with the kit's own refusal, before the wrapper reads any argument or row. */
async function adminOrRefuse(ctx: QueryCtx | MutationCtx): Promise<string> {
  try {
    return await requireProPassAdmin(ctx);
  } catch {
    throw new ConvexError(NOT_ADMIN);
  }
}

const refuse = (code: string, message: string) => new ConvexError({ code, message });
const ACCOUNT_UNAVAILABLE = "That account was deleted or turned off, so it cannot be given Pro.";

const options = {
  requireAdmin: requireProPassAdmin,
  audit: async (ctx: MutationCtx, entry: { actor: string; action: string; passId: string; operationId: string; after: Parameters<typeof recordProPassAudit>[1]["after"] }) => {
    await recordProPassAudit(ctx, entry);
  },
  /** `users.email` holds only a Clerk-verified address, so it is the proof the kit asks for. */
  userOwnsVerifiedEmail: async (ctx: MutationCtx, userId: string, email: string) => {
    const user = await activeAccount(ctx, userId);
    return normalizeProPassEmail(user?.email) === email;
  },
};

const handlers = proPassAdminHandlers<DataModel>(options);
const kit = makeProPassAdminFunctions<DataModel>(options);

/** Admin list, newest grant first, filtered and searched on the server. */
export const listProPasses = kit.listProPasses;
/** Bounded per-status counts for the filter chips. */
export const countProPasses = kit.countProPasses;

const optionalText = v.optional(v.union(v.string(), v.null()));
const rowArgs = { passId: v.string(), operationId: v.string(), expectedRevision: v.string() };

/** The pass a row action names, when it exists. The kit refuses a missing one itself. */
async function passFor(ctx: MutationCtx, passId: string) {
  const id = ctx.db.normalizeId("proPasses", passId);
  return id ? await ctx.db.get(id) : null;
}

/** A pass bound to an account that is gone or turned off is never given time again. */
async function refuseUnavailableAccount(ctx: MutationCtx, passId: string) {
  const pass = await passFor(ctx, passId);
  if (pass && pass.userId !== null && !(await activeAccount(ctx, pass.userId))) {
    throw refuse("account_unavailable", ACCOUNT_UNAVAILABLE);
  }
}

export const grantFriendProPass = mutation({
  args: { email: optionalText, userId: optionalText, durationDays: v.optional(v.number()), note: optionalText, operationId: v.string() },
  handler: async (ctx, args) => {
    await adminOrRefuse(ctx);
    // Only well-formed values are resolved here; anything else goes to the kit unchanged, so its
    // refusal (the same wording the form shows) is what the admin sees.
    let email = normalizeProPassEmail(args.email);
    let userId = normalizeProPassUserId(args.userId);
    const emailGiven = typeof args.email === "string" && args.email.trim() !== "";
    const userGiven = typeof args.userId === "string" && args.userId.trim() !== "";
    if ((emailGiven && !email) || (userGiven && !userId)) return handlers.grant(ctx, args);

    if (userId) {
      const account = await activeAccount(ctx, userId);
      if (!account) {
        throw refuse(
          ctx.db.normalizeId("users", userId) ? "account_unavailable" : "unknown_account",
          ctx.db.normalizeId("users", userId) ? ACCOUNT_UNAVAILABLE : "No Moving account has that account id. Copy it from Support search, or give Pro by email.",
        );
      }
      userId = String(account._id);
      const accountEmail = normalizeProPassEmail(account.email);
      if (email && accountEmail && email !== accountEmail) {
        throw refuse("identity_conflict", "That account signs in with a different email. Give Pro by the email or by the account id, not both.");
      }
      email = email ?? accountEmail;
    } else if (email) {
      const accounts = await activeAccountsWithEmail(ctx, email);
      if (accounts.length === 1) userId = String(accounts[0]._id);
    }
    return handlers.grant(ctx, { ...args, email, userId });
  },
});

export const extendFriendProPass = mutation({
  args: { ...rowArgs, extraDays: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await adminOrRefuse(ctx);
    await refuseUnavailableAccount(ctx, args.passId);
    return handlers.extend(ctx, args);
  },
});

export const regrantFriendProPass = mutation({
  args: { ...rowArgs, durationDays: v.optional(v.number()), note: optionalText },
  handler: async (ctx, args) => {
    await adminOrRefuse(ctx);
    await refuseUnavailableAccount(ctx, args.passId);
    return handlers.regrant(ctx, args);
  },
});

export const revokeFriendProPass = mutation({
  args: { ...rowArgs, reason: optionalText },
  handler: async (ctx, args) => {
    const actor = await adminOrRefuse(ctx);
    const result = await handlers.revoke(ctx, args);
    // Only a revoke that applied now ends the linked passes. A retried operation returns
    // "unchanged" and must not end a pass someone gave again after the first attempt.
    if (result.action === "revoke") {
      const pass = await passFor(ctx, args.passId);
      if (pass) await revokeSiblingProPasses(ctx, pass, { actor, operationId: args.operationId, now: result.pass.revokedAt ?? Date.now() });
    }
    return result;
  },
});
