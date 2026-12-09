/**
 * Moving's side of the friend and tester Pro passes (assistwithlife design §13): who a pass gives
 * Pro to, keeping one live pass per person, ending them all on revoke, exactly-once operations
 * that survive erasure, and erasing passes after account deletion in small steps.
 *
 * There is no claim step. A pass gives Pro to an *active, undeleted* Moving account when it is
 * bound to that account's id, or when it is an email-only pass for an address Clerk has
 * positively verified for that account (`accountVerifiedEmails`). Pro is worked out on every read,
 * so nothing is cached in the browser and switching accounts can never carry Pro across.
 */
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { recordAuditEvent } from "./audit";
import { toProPassAdminRow } from "./usageLimits/pro-pass-admin";
import { rememberProPassOperation, type ProPassMutationResult } from "./usageLimits/pro-pass-convex";
import {
  findActiveProPass,
  isProPassActive,
  MAX_PRO_PASS_TIME_MS,
  normalizeProPassEmail,
  revokeProPass,
  type ProPassRecord,
} from "./usageLimits/pro-passes";
import { ConvexError } from "convex/values";

type Reader = Pick<QueryCtx | MutationCtx, "db">;
type PassDoc = Doc<"proPasses">;
export type MovingProPass = ProPassRecord & { id: string; _id: Id<"proPasses"> };

/** Live passes one person can hold at once is one; this bounds the reads that find strays. */
const LIVE_PASSES_PER_KEY = 50;
/** Moving accounts that can share one verified email (in practice one). */
const ACCOUNTS_PER_EMAIL = 10;
/** Verified addresses read per account. */
const EMAILS_PER_ACCOUNT = 50;
/** Rows one erasure step may change, so a step can never approach Convex's transaction limits. */
export const PRO_PASS_ERASE_STEP_ROWS = 100;

export const toMovingProPass = (doc: PassDoc): MovingProPass => ({ ...doc, id: String(doc._id) });

// ---- Digests ---------------------------------------------------------------------

async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
/** A one-way, domain-separated digest of an admin operation id. The id itself is never stored here. */
export const proPassOperationDigest = (operationId: string) => sha256Hex(`assistwithmoving:pro-pass-operation:v1:${operationId}`);
/** A one-way, domain-separated digest of a Clerk user id, for deletion tombstones. */
export const clerkSubjectDigest = (clerkUserId: string) => sha256Hex(`assistwithmoving:clerk-subject:v1:${clerkUserId}`);

// ---- Accounts and verified addresses ---------------------------------------------

export async function isAccountDeleted(ctx: Reader, userId: Id<"users">): Promise<boolean> {
  return (await ctx.db.query("accountDeletionTombstones").withIndex("by_user", (q) => q.eq("userId", userId)).first()) !== null;
}

export async function isClerkSubjectDeleted(ctx: Reader, clerkUserId: string): Promise<boolean> {
  const digest = await clerkSubjectDigest(clerkUserId);
  return (await ctx.db.query("accountDeletionTombstones").withIndex("by_subject", (q) => q.eq("subjectDigest", digest)).first()) !== null;
}

/** The account behind `id` when it exists, is active and was never deleted; otherwise null. */
export async function activeAccount(ctx: Reader, id: string | null | undefined): Promise<Doc<"users"> | null> {
  const userId = typeof id === "string" ? ctx.db.normalizeId("users", id) : null;
  const user = userId ? await ctx.db.get(userId) : null;
  if (!user || user.status !== "active" || (await isAccountDeleted(ctx, user._id))) return null;
  return user;
}

/** Addresses Clerk currently lists as verified for the account. */
export async function currentVerifiedEmails(ctx: Reader, userId: Id<"users">): Promise<string[]> {
  const rows = await ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", userId)).take(EMAILS_PER_ACCOUNT);
  return rows.filter((row) => row.current).map((row) => row.email);
}

/** Active, undeleted accounts for which Clerk currently verifies `email` (already normalized). */
export async function activeAccountsWithVerifiedEmail(ctx: Reader, email: string): Promise<Doc<"users">[]> {
  const rows = await ctx.db.query("accountVerifiedEmails").withIndex("by_email", (q) => q.eq("email", email).eq("current", true)).take(ACCOUNTS_PER_EMAIL);
  const accounts: Doc<"users">[] = [];
  for (const row of rows) {
    const account = await activeAccount(ctx, row.userId);
    if (account && !accounts.some((a) => a._id === account._id)) accounts.push(account);
  }
  return accounts;
}

/**
 * Record addresses Clerk positively verified for an account. With `replace`, the list is Clerk's
 * whole current set: addresses missing from it stop matching passes (the rows stay for erasure).
 */
export async function recordVerifiedEmails(
  ctx: MutationCtx, userId: Id<"users">, emails: readonly string[], source: "clerk_webhook" | "session", replace: boolean,
) {
  // A deleted account keeps no addresses: its erasure removed them, and nothing may add them back.
  if (await isAccountDeleted(ctx, userId)) return;
  const now = Date.now();
  const verified = [...new Set(emails.map((email) => normalizeProPassEmail(email)).filter((email): email is string => email !== null))];
  const rows = await ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", userId)).take(EMAILS_PER_ACCOUNT);
  for (const email of verified) {
    const row = rows.find((r) => r.email === email);
    if (!row) await ctx.db.insert("accountVerifiedEmails", { userId, email, current: true, source, verifiedAt: now, updatedAt: now });
    else if (!row.current) await ctx.db.patch(row._id, { current: true, source, verifiedAt: now, updatedAt: now });
  }
  if (replace) {
    for (const row of rows) if (row.current && !verified.includes(row.email)) await ctx.db.patch(row._id, { current: false, updatedAt: now });
  }
}

// ---- Who has Pro -----------------------------------------------------------------

/** The newest-ending unrevoked, unended pass bound to the account, straight from the live index. */
function liveBound(ctx: Reader, userId: string, now: number) {
  return ctx.db.query("proPasses")
    .withIndex("by_userId_live", (q) => q.eq("userId", userId).eq("revokedAt", null).gt("expiresAt", now));
}
function liveForEmail(ctx: Reader, email: string, now: number) {
  return ctx.db.query("proPasses")
    .withIndex("by_email_live", (q) => q.eq("email", email).eq("userId", null).eq("revokedAt", null).gt("expiresAt", now));
}

/**
 * The pass that gives this account Pro right now, or null. A deleted or disabled account never has
 * one, and only Clerk-verified addresses match an email-only pass. Indexed on live passes, so ended
 * or revoked history, however long, is never read.
 */
export async function activeProPassForAccount(
  ctx: Reader, user: Doc<"users"> | null | undefined, now: number,
): Promise<MovingProPass | null> {
  if (!user || user.status !== "active" || (await isAccountDeleted(ctx, user._id))) return null;
  const userId = String(user._id);
  const bound = await liveBound(ctx, userId, now).order("desc").first();
  if (bound && findActiveProPass([toMovingProPass(bound)], { userId }, now)) return toMovingProPass(bound);
  for (const email of await currentVerifiedEmails(ctx, user._id)) {
    const pass = await liveForEmail(ctx, email, now).order("desc").first();
    if (pass && findActiveProPass([toMovingProPass(pass)], { userId, email, emailVerified: true }, now)) return toMovingProPass(pass);
  }
  return null;
}

// ---- One person, one live pass ----------------------------------------------------

type Person = { accountIds: Set<string>; emails: Set<string> };

/**
 * Who a pass gives Pro to: the account it is bound to (with that account's verified addresses),
 * or, for an email-only pass, its address and every active account that verified it.
 */
async function personOf(ctx: Reader, pass: Pick<PassDoc, "userId" | "email">): Promise<Person> {
  const accountIds = new Set<string>();
  const emails = new Set<string>();
  const accounts: Doc<"users">[] = [];
  if (pass.userId !== null) {
    const account = await activeAccount(ctx, pass.userId);
    accountIds.add(pass.userId);
    if (account) accounts.push(account);
  } else {
    const email = normalizeProPassEmail(pass.email);
    if (email) {
      emails.add(email);
      for (const account of await activeAccountsWithVerifiedEmail(ctx, email)) {
        accountIds.add(String(account._id));
        accounts.push(account);
      }
    }
  }
  for (const account of accounts) for (const email of await currentVerifiedEmails(ctx, account._id)) emails.add(email);
  return { accountIds, emails };
}

async function livePassesOf(ctx: Reader, person: Person, now: number): Promise<PassDoc[]> {
  const found = new Map<string, PassDoc>();
  for (const id of person.accountIds) for (const doc of await liveBound(ctx, id, now).take(LIVE_PASSES_PER_KEY)) found.set(String(doc._id), doc);
  for (const email of person.emails) for (const doc of await liveForEmail(ctx, email, now).take(LIVE_PASSES_PER_KEY)) found.set(String(doc._id), doc);
  return [...found.values()].filter((doc) => isProPassActive(doc, now));
}

/** End one sibling pass as part of `digest`'s operation. */
async function retireSibling(ctx: MutationCtx, doc: PassDoc, input: { actor: string; operationId: string; digest: string; now: number; action: string }) {
  const after = revokeProPass(toMovingProPass(doc), input.now, null);
  await ctx.db.patch(doc._id, {
    revokedAt: after.revokedAt,
    revokedReason: after.revokedReason ?? null,
    appliedOperationIds: rememberProPassOperation(Array.isArray(doc.appliedOperationIds) ? doc.appliedOperationIds : [], input.operationId),
  });
  await recordProPassOperation(ctx, input.digest, doc._id);
  await recordProPassAudit(ctx, { actor: input.actor, action: input.action, passId: String(doc._id), after });
}

/**
 * After a grant, +1 year or Give Pro again, keep exactly one live pass for the person: the kept
 * pass takes the latest end among them (never past 2500-01-01) and binds to the person's one
 * account, and every other live pass for them is retired in the same transaction.
 */
export async function consolidateProPerson(
  ctx: MutationCtx, keepId: Id<"proPasses">, input: { actor: string; operationId: string; digest: string; now: number },
): Promise<void> {
  const keep = await ctx.db.get(keepId);
  if (!keep || !isProPassActive(keep, input.now)) return;
  const person = await personOf(ctx, keep);
  const siblings = (await livePassesOf(ctx, person, input.now)).filter((doc) => doc._id !== keep._id);
  const bindTo = keep.userId === null && person.accountIds.size === 1 ? [...person.accountIds][0] : null;
  if (!siblings.length && !bindTo) return;
  const end = Math.min(MAX_PRO_PASS_TIME_MS, Math.max(keep.expiresAt, ...siblings.map((doc) => doc.expiresAt)));
  await ctx.db.patch(keep._id, { expiresAt: end, ...(bindTo ? { userId: bindTo } : {}) });
  for (const doc of siblings) await retireSibling(ctx, doc, { ...input, action: "merge" });
}

/**
 * After an admin revokes `revoked`, end every other live pass that gives the same person Pro, in
 * the same transaction, so Revoke always ends Pro at once.
 */
export async function revokeSiblingProPasses(
  ctx: MutationCtx, revoked: PassDoc, input: { actor: string; operationId: string; digest: string; now: number },
): Promise<number> {
  const person = await personOf(ctx, revoked);
  const siblings = (await livePassesOf(ctx, person, input.now)).filter((doc) => doc._id !== revoked._id);
  for (const doc of siblings) await retireSibling(ctx, doc, { ...input, action: "revoke_linked" });
  return siblings.length;
}

// ---- Exactly once, across erasure ------------------------------------------------

export async function recordProPassOperation(ctx: MutationCtx, digest: string, passId: Id<"proPasses">) {
  const rows = await ctx.db.query("proPassOperations").withIndex("by_digest", (q) => q.eq("digest", digest)).take(LIVE_PASSES_PER_KEY);
  if (rows.some((row) => row.passId === passId)) return;
  await ctx.db.insert("proPassOperations", { digest, passId, retiredAt: null, createdAt: Date.now() });
}

/**
 * A repeat of an operation that already applied: the pass it changed, unchanged. When that pass was
 * erased with its account, the repeat is refused, so a retry can never bring Pro back.
 */
export async function replayedProPassOperation(ctx: MutationCtx, digest: string, now: number): Promise<ProPassMutationResult | null> {
  const rows = await ctx.db.query("proPassOperations").withIndex("by_digest", (q) => q.eq("digest", digest)).take(LIVE_PASSES_PER_KEY);
  if (!rows.length) return null;
  const first = rows[0].passId ? await ctx.db.get(rows[0].passId) : null;
  if (rows.some((row) => row.passId === null) || !first) {
    throw new ConvexError({ code: "operation_retired", message: "That change was already made, and the pass it changed has since been erased with the account." });
  }
  return { action: "unchanged", pass: toProPassAdminRow(toMovingProPass(first), now) };
}

/** One admin receipt per pass change. It names the pass, never the person or the operation id. */
export async function recordProPassAudit(
  ctx: MutationCtx,
  input: { actor: string; action: string; passId: string; after: Pick<ProPassRecord, "durationDays" | "expiresAt" | "revokedAt" | "userId"> },
) {
  await recordAuditEvent(ctx, {
    actorType: "user",
    actorUserId: ctx.db.normalizeId("users", input.actor) ?? undefined,
    category: "admin",
    action: `pro_pass.${input.action}`,
    objectTable: "proPasses",
    objectId: input.passId,
    metadata: {
      durationDays: input.after.durationDays,
      expiresAt: input.after.expiresAt,
      revoked: input.after.revokedAt !== null,
      bound: input.after.userId !== null,
    },
  });
}

// ---- Erasure after account deletion -----------------------------------------------

/**
 * Account deletion: mark the account deleted (it never gets Pro again, whatever arrives later)
 * and queue the erasure of its passes. Call it before the user row is anonymized, in the deletion
 * transaction; it only reads the account's addresses and inserts two rows, so it can never make
 * the deletion fail. The erasure runs in later steps of at most PRO_PASS_ERASE_STEP_ROWS rows,
 * each scheduled with nothing but the job id.
 */
export async function startProPassErasure(
  ctx: MutationCtx, user: Doc<"users">, input: { source: "clerk" | "moving"; clerkUserId?: string },
): Promise<Id<"proPassErasureJobs">> {
  const now = Date.now();
  const tombstone = { userId: user._id, source: input.source, deletedAt: now } as const;
  await ctx.db.insert("accountDeletionTombstones", input.clerkUserId
    ? { ...tombstone, subjectDigest: await clerkSubjectDigest(input.clerkUserId) }
    : tombstone);
  const rows = await ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", user._id)).take(EMAILS_PER_ACCOUNT);
  const emails = new Set(rows.map((row) => row.email));
  const primary = normalizeProPassEmail(user.email);
  if (primary) emails.add(primary);
  const jobId = await ctx.db.insert("proPassErasureJobs", {
    userId: user._id, emails: [...emails], status: "pending", deletedPassCount: 0, redactedPassCount: 0,
    createdAt: now, updatedAt: now, completedAt: null,
  });
  await ctx.scheduler.runAfter(0, internal.proPasses.runProPassErasureStep, { jobId });
  return jobId;
}

type Budget = { left: number };

/** Delete one pass with its receipt links and operation links; false when the budget ran out first. */
async function erasePass(ctx: MutationCtx, doc: PassDoc, budget: Budget, now: number): Promise<boolean> {
  const passId = String(doc._id);
  while (budget.left > 0) {
    const receipts = await ctx.db.query("auditLogs")
      .withIndex("by_object_time", (q) => q.eq("objectTable", "proPasses").eq("objectId", passId))
      .take(budget.left);
    if (!receipts.length) break;
    for (const receipt of receipts) {
      await ctx.db.patch(receipt._id, { objectId: undefined, metadata: undefined });
      budget.left -= 1;
    }
  }
  while (budget.left > 0) {
    const operations = await ctx.db.query("proPassOperations").withIndex("by_passId", (q) => q.eq("passId", doc._id)).take(budget.left);
    if (!operations.length) break;
    for (const operation of operations) {
      await ctx.db.patch(operation._id, { passId: null, retiredAt: now });
      budget.left -= 1;
    }
  }
  if (budget.left <= 0) return false;
  await ctx.db.delete(doc._id);
  budget.left -= 1;
  return true;
}

/**
 * One bounded erasure step. Deletes the account's bound passes and every email-only pass for its
 * addresses, removes the address from another account's pass that carries it, scrubs the Clerk
 * receipts about the account and forgets its verified addresses. Returns true when it finished.
 */
export async function runProPassErasureStep(ctx: MutationCtx, jobId: Id<"proPassErasureJobs">): Promise<boolean> {
  const job = await ctx.db.get(jobId);
  if (!job || job.status === "done") return true;
  const now = Date.now();
  const budget: Budget = { left: PRO_PASS_ERASE_STEP_ROWS };
  let deleted = 0;
  let redacted = 0;
  let finished = false;
  let receiptState: { receiptCursor?: string | null; receiptsScrubbed?: boolean } = {};

  work: {
    if (job.userId !== null) {
      const accountId = String(job.userId);
      while (budget.left > 0) {
        const doc = await ctx.db.query("proPasses").withIndex("by_userId", (q) => q.eq("userId", accountId)).first();
        if (!doc) break;
        if (!(await erasePass(ctx, doc, budget, now))) break work;
        deleted += 1;
      }
      if (budget.left <= 0) break work;
    }
    for (const email of job.emails) {
      while (budget.left > 0) {
        const doc = await ctx.db.query("proPasses").withIndex("by_email", (q) => q.eq("email", email)).first();
        if (!doc) break;
        if (doc.userId === null || doc.userId === String(job.userId)) {
          if (!(await erasePass(ctx, doc, budget, now))) break work;
          deleted += 1;
        } else {
          await ctx.db.patch(doc._id, { email: null });
          budget.left -= 1;
          redacted += 1;
        }
      }
      if (budget.left <= 0) break work;
    }
    if (job.userId !== null) {
      const userId = job.userId;
      if (!job.receiptsScrubbed) {
        // Paged with a saved cursor: scrubbed receipts stay in this index range.
        const page = await ctx.db.query("auditLogs")
          .withIndex("by_object_time", (q) => q.eq("objectTable", "users").eq("objectId", String(userId)))
          .paginate({ cursor: job.receiptCursor ?? null, numItems: budget.left });
        budget.left -= page.page.length;
        for (const receipt of page.page) {
          if (receipt.action.startsWith("clerk_user.") && receipt.metadata !== undefined) await ctx.db.patch(receipt._id, { metadata: undefined });
        }
        receiptState = page.isDone ? { receiptsScrubbed: true, receiptCursor: null } : { receiptCursor: page.continueCursor };
        if (!page.isDone) break work;
      }
      while (budget.left > 0) {
        const rows = await ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", userId)).take(budget.left);
        if (!rows.length) break;
        for (const row of rows) {
          await ctx.db.delete(row._id);
          budget.left -= 1;
        }
      }
      if (budget.left <= 0) break work;
    }
    finished = true;
  }

  await ctx.db.patch(job._id, {
    deletedPassCount: job.deletedPassCount + deleted,
    redactedPassCount: job.redactedPassCount + redacted,
    updatedAt: now,
    ...receiptState,
    ...(finished ? { status: "done" as const, emails: [], completedAt: now } : {}),
  });
  if (!finished) await ctx.scheduler.runAfter(0, internal.proPasses.runProPassErasureStep, { jobId });
  return finished;
}
