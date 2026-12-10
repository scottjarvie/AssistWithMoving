import { adminProofArgs } from "./lib/adminProof";
/**
 * Friend and tester Pro passes on /admin: complimentary Pro, no payments, no billing changes.
 * The shared kit supplies the pass rules and list. Moving manages mutations through its own
 * indexed retry and erasure ledger in lib/proPassAccess.ts.
 *
 * - Every function first needs a live Moving website session (Clerk `sess_` id, our own origin, no
 *   OAuth or API-key markers) *and* an active admin account. Anything else is `not_admin`, before
 *   an argument or row is read.
 * - Every change is exactly once, even after the person is erased: its operation is remembered as
 *   a digest and a repeat returns the result or is refused.
 * - A grant resolves the person once, and every change leaves one live pass per person; Revoke
 *   ends all of that person's live passes at once.
 * - A deleted account cannot be given Pro (grant, +1 year or Give Pro again), and its passes leave
 *   the list as soon as it is deleted (they are being erased), so no button the server would refuse
 *   is shown. A new grant to a turned-off account is refused; a pass it already has can be managed
 *   but gives no Pro while the account is off.
 * - An address verified on more than one account names nobody: giving Pro to it needs the account.
 * - An operation id is bound to its request: a retry returns what the first request did, and the
 *   same id with a different request is refused.
 */
import { paginationOptsValidator, type GenericDataModel, type GenericQueryCtx } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { DataModel, Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { requireAppAdmin } from "./lib/admin";
import { requirePersonConnectionManagement } from "./lib/personConnectionManagement";
import {
  activeAccount,
  consolidateProPerson,
  currentVerifiedEmails,
  freshlyConfirmed,
  isDeletedUser,
  isPassPendingErasure,
  liveBound,
  liveForEmail,
  HIDE_LOOKUPS_SPENT,
  pendingErasureFilter,
  ProPassReads,
  proPassOperationDigest,
  proPassRequestFingerprint,
  TOO_MANY_LINKED,
  verifiedHolders,
  recordProPassAudit,
  recordProPassEpoch,
  recordProPassOperation,
  replayedProPassOperation,
  revokeSiblingProPasses,
  runProPassErasureStep as eraseStep,
  toMovingProPass,
} from "./lib/proPassAccess";
import {
  countProPassRows,
  isProPassOperationId,
  matchesProPassFilter,
  matchesProPassSearch,
  PRO_PASS_FILTERS,
  proPassRevision,
  toProPassAdminRow,
  type ProPassFilter,
} from "./lib/usageLimits/proPassAdmin";
import {
  estimateProPassDocBytes,
  PRO_PASS_COUNT_BYTE_BUDGET,
  PRO_PASS_COUNT_SCAN_LIMIT,
  proPassAdminHandlers,
  proPassSearchOf,
  rememberProPassOperation,
  type ProPassMutationResult,
} from "./lib/usageLimits/proPassConvex";
import {
  applyProPassGrant,
  DAY_MS,
  DEFAULT_PRO_PASS_DAYS,
  extendProPass,
  isProPassActive,
  isProPassFolded,
  normalizeProPassEmail,
  normalizeProPassUserId,
  PRO_PASS_EXPIRING_SOON_DAYS,
  ProPassError,
  regrantProPass,
  revokeProPass,
  type ProPassRecord,
} from "./lib/usageLimits/proPasses";

const NOT_ADMIN = { code: "not_admin", message: "Only an admin can manage Pro passes" };

/** The admin's Moving account id, or a throw. Used by the kit and by every wrapper below. */
async function requireProPassAdmin(ctx: QueryCtx | MutationCtx, proof?: string): Promise<string> {
  await requirePersonConnectionManagement(ctx);
  const admin = await requireAppAdmin(ctx, proof);
  return String(admin._id);
}

/** Fail closed with the kit's own refusal, before the wrapper reads any argument or row. */
async function adminOrRefuse(ctx: QueryCtx | MutationCtx, proof?: string): Promise<string> {
  try {
    return await requireProPassAdmin(ctx, proof);
  } catch {
    throw new ConvexError(NOT_ADMIN);
  }
}

const refuse = (code: string, message: string) => new ConvexError({ code, message });
const ACCOUNT_UNAVAILABLE = "That account was deleted or turned off, so it cannot be given Pro.";


const filterValidator = v.union(
  v.literal("all"), v.literal("live"), v.literal("active"), v.literal("expiring_soon"), v.literal("expired"), v.literal("revoked"),
);
const listArgs = { ...adminProofArgs, status: v.optional(filterValidator), search: v.optional(v.string()), asOf: v.optional(v.number()) };
const optionalText = v.optional(v.union(v.string(), v.null()));
const rowArgs = { ...adminProofArgs, passId: v.string(), operationId: v.string(), expectedRevision: v.string() };

/**
 * Admin list, newest grant first, filtered and searched on the server. `asOf` is a refresh key the
 * card bumps when a pass crosses a status boundary; the server always uses its own clock.
 */
export const listProPasses = query({
  args: { paginationOpts: paginationOptsValidator, ...listArgs },
  handler: async (ctx, args) => {
    const actor = await adminOrRefuse(ctx, args.adminProof);
    const handlers = proPassAdminHandlers<DataModel>({ requireAdmin: async () => actor });
    const result = await handlers.list(ctx as unknown as GenericQueryCtx<GenericDataModel>, { paginationOpts: args.paginationOpts, status: args.status, search: args.search });
    // A deleted account's passes are being erased: they leave the list (and the counts) at once.
    const hidden = await pendingErasureFilter(ctx);
    if (!hidden) return result;
    const page = [];
    for (const row of result.page) {
      const id = ctx.db.normalizeId("proPasses", row.id);
      const doc = id ? await ctx.db.get(id) : null;
      if (doc && !(await hiddenOrShown(hidden, doc))) page.push(row);
    }
    return { ...result, page };
  },
});

/**
 * Chip counts. With a search, every chip counts the passes that match the search, so each chip is
 * exactly the number of rows its filter lists. `nextBoundaryAt` is the next moment any counted pass
 * turns "Expiring soon" or ends, so the open card can refresh then. Bounded like the kit's count.
 */
export const countProPasses = query({
  args: listArgs,
  handler: async (ctx, args) => {
    await adminOrRefuse(ctx, args.adminProof);
    return readProPassCounts(ctx, args);
  },
});

/** Aggregate counts shared with the read-only Command Center. */
export async function readProPassCounts(ctx: QueryCtx, args: { status?: string; search?: string }) {
  const now = Date.now();
  const status: ProPassFilter = (PRO_PASS_FILTERS as readonly string[]).includes(args.status ?? "") ? (args.status as ProPassFilter) : "all";
  const search = proPassSearchOf(args.search);
  const rows = [];
  let bytes = 0;
  let cappedBy: "rows" | "bytes" | null = null;
  let nextBoundaryAt: number | null = null;
  let scanned = 0;
  const hidden = await pendingErasureFilter(ctx);
  for await (const doc of ctx.db.query("proPasses")) {
    if (scanned === PRO_PASS_COUNT_SCAN_LIMIT) { cappedBy = "rows"; break; }
    scanned += 1;
    bytes += estimateProPassDocBytes(doc as unknown as Record<string, unknown>);
    if (bytes > PRO_PASS_COUNT_BYTE_BUDGET) { cappedBy = "bytes"; break; }
    if (hidden) {
      try {
        if (await hidden(doc)) continue;
      } catch (error) {
        // Too many passes made right around a deletion to check in one query: stop as capped.
        if (!isHideLimit(error)) throw error;
        cappedBy = "rows";
        break;
      }
    }
    const row = toProPassAdminRow(toMovingProPass(doc), now);
    if (doc.revokedAt === null) {
      for (const at of [doc.expiresAt - PRO_PASS_EXPIRING_SOON_DAYS * DAY_MS, doc.expiresAt]) {
        if (at > now && (nextBoundaryAt === null || at < nextBoundaryAt)) nextBoundaryAt = at;
      }
    }
    if (matchesProPassSearch(row, search)) rows.push(row);
  }
  const exact = cappedBy === null;
  return {
    counts: countProPassRows(rows),
    total: rows.filter((row) => matchesProPassFilter(row, status)).length,
    exact,
    truncated: !exact,
    cappedAt: exact ? null : scanned,
    cappedBy,
    nextBoundaryAt,
  };
}

const isHideLimit = (error: unknown) =>
  error instanceof ConvexError && (error.data as { code?: unknown } | undefined)?.code === HIDE_LOOKUPS_SPENT;

/** For one list page (at most 200 rows, under the lookup limit): a row it cannot check is shown. */
async function hiddenOrShown(hidden: (doc: Doc<"proPasses">) => Promise<boolean>, doc: Doc<"proPasses">) {
  try {
    return await hidden(doc);
  } catch (error) {
    if (isHideLimit(error)) return false;
    throw error;
  }
}

/** The pass a row action names, when it exists. */
async function passFor(ctx: MutationCtx, passId: string) {
  const id = ctx.db.normalizeId("proPasses", passId);
  return id ? await ctx.db.get(id) : null;
}

/**
 * A pass of a deleted account is never given time again. The list never shows one (it is being
 * erased), so this only stops a stale page or a direct call. A turned-off account's pass can be
 * managed; it gives no Pro while the account is off.
 */
async function refuseDeletedAccount(ctx: MutationCtx, passId: string) {
  const pass = await passFor(ctx, passId);
  if (!pass) return;
  const userId = pass.userId === null ? null : ctx.db.normalizeId("users", pass.userId);
  const user = userId ? await ctx.db.get(userId) : null;
  if ((pass.userId !== null && !user) || (user && (await isDeletedUser(ctx, user))) || (await isPassPendingErasure(ctx, pass, new ProPassReads()))) {
    throw refuse("account_unavailable", "This pass belongs to a deleted account and is being erased. Give Pro by email to start a new pass.");
  }
}

/** The digest of a well-formed operation id; a malformed one is left for the kit to refuse. */
const digestOf = async (operationId: string) => (isProPassOperationId(operationId) ? await proPassOperationDigest(operationId) : null);

/**
 * Run one admin change exactly once: a repeat (even after erasure) never applies again; an applied
 * change records its digest, then `after` keeps the person to one live pass (or ends them all).
 */
type OperationInput = { actor: string; operationId: string; digest: string; fingerprint: string; now: number };

async function exactlyOnce(
  ctx: MutationCtx, actor: string, operationId: string, request: Record<string, unknown>,
  run: () => Promise<ProPassMutationResult>,
  after: (passId: Id<"proPasses">, input: OperationInput) => Promise<unknown>,
): Promise<ProPassMutationResult> {
  const digest = await digestOf(operationId);
  const fingerprint = await proPassRequestFingerprint(request);
  const now = Date.now();
  if (digest) {
    const repeat = await replayedProPassOperation(ctx, digest, fingerprint, now);
    if (repeat) return repeat;
  }
  const result = await run();
  if (!digest) return result;
  const passId = ctx.db.normalizeId("proPasses", result.pass.id);
  if (!passId) return result;
  // Every success uses the id up, a no-op too (revoking an ended pass): a later different request
  // with the same id is refused instead of applying.
  await recordProPassOperation(ctx, digest, passId, { fingerprint, action: result.action });
  if (result.action === "unchanged") return result;
  await after(passId, { actor, operationId, digest, fingerprint, now });
  const saved = await ctx.db.get(passId);
  return saved ? { action: result.action, pass: toProPassAdminRow(toMovingProPass(saved), now) } : result;
}

/** After a change that gave `days`, keep the person to one live pass, `days` past their real end. */
const keepOne = (ctx: MutationCtx, days: unknown) =>
  (passId: Id<"proPasses">, input: OperationInput) =>
    consolidateProPerson(ctx, passId, { ...input, addedMs: (typeof days === "number" && Number.isSafeInteger(days) ? days : DEFAULT_PRO_PASS_DAYS) * DAY_MS });

/** The kit's plain-English refusal as a ConvexError, so the admin sees it in production too. */
function plainRefusal<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof ProPassError) throw refuse(error.code, error.message);
    throw error;
  }
}

/** Exactly the kit's stored fields, so `id`, `_id` and `_creationTime` never reach a write. */
const storedPass = (pass: ProPassRecord, appliedOperationIds: string[]) => ({
  email: pass.email,
  userId: pass.userId,
  grantedAt: pass.grantedAt,
  expiresAt: pass.expiresAt,
  durationDays: pass.durationDays,
  note: pass.note,
  grantedBy: pass.grantedBy,
  revokedAt: pass.revokedAt,
  revokedReason: pass.revokedReason ?? null,
  lastExtendedAt: pass.lastExtendedAt ?? null,
  ...(pass.foldedIntoPassId === undefined ? {} : { foldedIntoPassId: pass.foldedIntoPassId }),
  appliedOperationIds,
});

/** Apply the kit's row rules within Moving's indexed, erasure-aware operation transaction. */
async function changePassRow(
  ctx: MutationCtx, actor: string, args: { passId: string; operationId: string; expectedRevision: string },
  action: "extend" | "revoke" | "regrant", change: (pass: ProPassRecord, now: number) => ProPassRecord,
): Promise<ProPassMutationResult> {
  if (!isProPassOperationId(args.operationId)) {
    throw refuse("invalid_operation_id", "operationId must be 8 to 128 lowercase letters, digits or :._- characters");
  }
  if (!args.expectedRevision.trim() || args.expectedRevision.length > 512) {
    throw refuse("invalid_revision", "expectedRevision must be the revision of the pass you are changing");
  }
  const doc = await passFor(ctx, args.passId);
  if (!doc) throw refuse("not_found", "That pass no longer exists");
  const pass = toMovingProPass(doc);
  const now = Date.now();
  if (doc.appliedOperationIds?.includes(args.operationId)) return { action: "unchanged", pass: toProPassAdminRow(pass, now) };
  if (args.expectedRevision !== proPassRevision(pass)) {
    throw refuse("stale", "This pass changed since you opened it. Check it and try again.");
  }
  const after = plainRefusal(() => change(pass, now));
  if (after === pass) return { action: "unchanged", pass: toProPassAdminRow(pass, now) };
  const stored = storedPass(after, rememberProPassOperation(doc.appliedOperationIds ?? [], args.operationId));
  await ctx.db.replace(doc._id, stored);
  await recordProPassAudit(ctx, { actor, action, passId: pass.id, after });
  return { action, pass: toProPassAdminRow({ ...stored, id: pass.id }, now) };
}

/** Most live passes one key may have before a grant refuses (never reads a cut-short list). */
const GRANT_CANDIDATES_PER_KEY = 50;

/**
 * Live passes a grant could renew: bound to the account, or email-only for the address. Live
 * index only, every one of them or a refusal, under one read budget.
 */
async function grantCandidates(ctx: MutationCtx, userId: string | null, email: string | null, now: number, reads: ProPassReads) {
  const found = new Map<string, ReturnType<typeof toMovingProPass>>();
  const docs = [];
  for (const query of [userId ? liveBound(ctx, userId, now) : null, email ? liveForEmail(ctx, email, now) : null]) {
    if (!query) continue;
    reads.spend();
    const page = await query.take(GRANT_CANDIDATES_PER_KEY + 1);
    if (page.length > GRANT_CANDIDATES_PER_KEY) throw refuse(TOO_MANY_LINKED.code, TOO_MANY_LINKED.message);
    docs.push(...page);
  }
  // A pass that a pending account erasure will delete is never renewed: the grant makes a new one.
  for (const doc of docs) if (!(await isPassPendingErasure(ctx, doc, reads))) found.set(String(doc._id), toMovingProPass(doc));
  return [...found.values()];
}

/**
 * The account a typed account id names: a Moving account id, or the Clerk `user_…` id the form's
 * placeholder suggests. Null when neither names an account.
 */
async function accountForTypedId(ctx: MutationCtx, typed: string) {
  const movingId = ctx.db.normalizeId("users", typed);
  if (movingId) return { known: true, account: await activeAccount(ctx, movingId) };
  if (!typed.startsWith("user_")) return { known: false, account: null };
  const user = await ctx.db.query("users").withIndex("by_clerk_user_id", (q) => q.eq("clerkUserId", typed)).unique();
  return { known: user !== null, account: user ? await activeAccount(ctx, user._id) : null };
}

export const grantFriendProPass = mutation({
  args: { ...adminProofArgs, email: optionalText, userId: optionalText, durationDays: v.optional(v.number()), note: optionalText, operationId: v.string() },
  handler: async (ctx, args) => {
    const actor = await adminOrRefuse(ctx, args.adminProof);
    if (!isProPassOperationId(args.operationId)) {
      throw refuse("invalid_operation_id", "operationId must be 8 to 128 lowercase letters, digits or :._- characters");
    }
    const request = { kind: "grant", email: args.email, userId: args.userId, durationDays: args.durationDays, note: args.note };
    return exactlyOnce(ctx, actor, args.operationId, request, async () => {
      const now = Date.now();
      const reads = new ProPassReads();
      const raw = { email: args.email ?? null, userId: args.userId ?? null };
      // Malformed input is refused by the kit's own rules, with the same words the form shows.
      plainRefusal(() => applyProPassGrant([], { ...raw, durationDays: args.durationDays, note: args.note, grantedBy: actor, now }));
      let email = normalizeProPassEmail(args.email);
      let userId = normalizeProPassUserId(args.userId);
      let userEmailVerified = false;

      if (userId) {
        const { known, account } = await accountForTypedId(ctx, userId);
        if (!account) {
          throw refuse(
            known ? "account_unavailable" : "unknown_account",
            known ? ACCOUNT_UNAVAILABLE : "No Moving account has that account id. Copy it from Support search, or give Pro by email.",
          );
        }
        userId = String(account._id);
        const verified = await currentVerifiedEmails(ctx, account._id, reads);
        if (email && !verified.includes(email)
          && (await verifiedHolders(ctx, email, reads)).accountIds.some((other) => other !== String(account._id))) {
          throw refuse("identity_conflict", "That email is verified on a different account. Give Pro by the email or by the account id, not both.");
        }
        if (!email) {
          const primary = normalizeProPassEmail(account.email);
          email = primary && verified.includes(primary) ? primary : verified.length === 1 ? verified[0] : null;
        }
        // The address joins the account's pass only while Clerk's confirmation is fresh.
        userEmailVerified = email !== null && verified.includes(email) && (await freshlyConfirmed(ctx, userId, email, now, reads));
      } else if (email) {
        const holders = await verifiedHolders(ctx, email, reads);
        if (holders.ambiguous) {
          throw refuse("ambiguous_email", "That email is verified on more than one Moving account. Give Pro by account id instead.");
        }
        // Bind to the one holder only when Clerk confirmed the address recently. An older entry may
        // be a previous holder (Clerk moved the address since): the pass waits by email, still
        // matching that entry, and binds when a fresh Clerk read confirms who holds it now.
        if (holders.accountIds.length === 1 && (await freshlyConfirmed(ctx, holders.accountIds[0], email, now, reads))) {
          userId = holders.accountIds[0];
          userEmailVerified = true;
        }
      }

      // Only live passes are candidates (live index), so a long history never blocks a grant; an
      // ended pass stays as history and the person gets a fresh one.
      // Named account plus an address it has not verified: they are not proven to be one person,
      // so an email-only pass is never renewed for the account (it gets its own bound pass).
      const candidates = await grantCandidates(ctx, userId, userId && !userEmailVerified ? null : email, now, reads);
      const result = plainRefusal(() => applyProPassGrant(candidates, {
        // Moving grants preserve the note on renewal when the request omits it or sends blank/null.
        email, userId, durationDays: args.durationDays, ...(typeof args.note === "string" && args.note.trim() ? { note: args.note } : {}),
        grantedBy: actor, now, userEmailVerified,
      }));
      const previous = result.previous as (ProPassRecord & { _id: Id<"proPasses">; appliedOperationIds?: string[] }) | null;
      const stored = storedPass(result.pass, rememberProPassOperation(previous?.appliedOperationIds ?? [], args.operationId));
      let passId: Id<"proPasses">;
      if (previous) {
        passId = previous._id;
        await ctx.db.replace(passId, stored);
      } else {
        passId = await ctx.db.insert("proPasses", stored);
        await recordProPassEpoch(ctx, passId);
      }
      await recordProPassAudit(ctx, { actor, action: result.action, passId: String(passId), after: stored });
      return { action: result.action, pass: toProPassAdminRow({ ...stored, id: String(passId) }, now) };
    }, keepOne(ctx, args.durationDays));
  },
});

export const extendFriendProPass = mutation({
  args: { ...rowArgs, extraDays: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const actor = await adminOrRefuse(ctx, args.adminProof);
    const request = { kind: "extend", passId: args.passId, expectedRevision: args.expectedRevision, extraDays: args.extraDays };
    return exactlyOnce(ctx, actor, args.operationId, request, async () => {
      await refuseDeletedAccount(ctx, args.passId);
      return changePassRow(ctx, actor, args, "extend", (pass, now) => extendProPass(pass, args.extraDays ?? DEFAULT_PRO_PASS_DAYS, now));
    }, keepOne(ctx, args.extraDays));
  },
});

export const regrantFriendProPass = mutation({
  args: { ...rowArgs, durationDays: v.optional(v.number()), note: optionalText },
  handler: async (ctx, args) => {
    const actor = await adminOrRefuse(ctx, args.adminProof);
    const request = { kind: "regrant", passId: args.passId, expectedRevision: args.expectedRevision, durationDays: args.durationDays, note: args.note };
    return exactlyOnce(ctx, actor, args.operationId, request, async () => {
      await refuseDeletedAccount(ctx, args.passId);
      return changePassRow(ctx, actor, args, "regrant", (pass, now) => {
        if (isProPassFolded(pass)) {
          throw refuse("consolidated", "This pass was combined into this person's other pass. Give Pro again from that pass instead.");
        }
        if (isProPassActive(pass, now)) throw refuse("still_active", "This pass is still live. Use +1 year to add time.");
        return regrantProPass(pass, { durationDays: args.durationDays, grantedBy: actor, now, note: args.note });
      });
    }, keepOne(ctx, args.durationDays));
  },
});

export const revokeFriendProPass = mutation({
  args: { ...rowArgs, reason: optionalText },
  handler: async (ctx, args) => {
    const actor = await adminOrRefuse(ctx, args.adminProof);
    // Only a revoke that applies now ends the linked passes. A repeat returns "unchanged" and must
    // not end a pass someone gave again after the first attempt.
    const request = { kind: "revoke", passId: args.passId, expectedRevision: args.expectedRevision, reason: args.reason };
    return exactlyOnce(ctx, actor, args.operationId, request, () => changePassRow(ctx, actor, args, "revoke", (pass, now) => {
      const revoked = revokeProPass(pass, now, args.reason);
      return revoked === pass ? pass : { ...revoked, foldedIntoPassId: null };
    }), async (passId, input) => {
      const pass = await ctx.db.get(passId);
      // A pass being erased belongs to a deleted account: revoking it ends only that pass, never a
      // fresh pass someone was given after the deletion (it would otherwise share the address).
      if (pass && !(await isPassPendingErasure(ctx, pass, new ProPassReads()))) {
        await revokeSiblingProPasses(ctx, pass, { ...input, now: pass.revokedAt ?? input.now });
      }
    });
  },
});

/** One bounded erasure step for a deleted account. Scheduled with nothing but the job id. */
export const runProPassErasureStep = internalMutation({
  args: { jobId: v.id("proPassErasureJobs") },
  handler: async (ctx, args): Promise<null> => {
    await eraseStep(ctx, args.jobId);
    return null;
  },
});
