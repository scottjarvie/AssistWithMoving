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
import { toProPassAdminRow } from "./usageLimits/proPassAdmin";
import { rememberProPassOperation, type ProPassMutationResult } from "./usageLimits/proPassConvex";
import {
  findActiveProPass,
  isProPassActive,
  MAX_PRO_PASS_TIME_MS,
  normalizeProPassEmail,
  revokeProPass,
  type ProPassRecord,
} from "./usageLimits/proPasses";
import { ConvexError } from "convex/values";

type Reader = Pick<QueryCtx | MutationCtx, "db">;
type PassDoc = Doc<"proPasses">;
export type MovingProPass = ProPassRecord & { id: string; _id: Id<"proPasses"> };

/** Live passes one person can hold at once is one; this bounds the reads that find strays. */
const LIVE_PASSES_PER_KEY = 50;
/** Moving accounts that can share one verified email (in practice one). */
const ACCOUNTS_PER_EMAIL = 10;
/**
 * Most addresses one account may have *current* at once. Writes never make more current (they
 * fail closed: an extra address just does not match a pass), so every read of current addresses
 * through `by_user_current` is complete.
 */
export const MAX_CURRENT_EMAILS_PER_ACCOUNT = 100;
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

/** Addresses Clerk currently lists as verified for the account (complete: see the cap above). */
export async function currentVerifiedEmails(ctx: Reader, userId: Id<"users">): Promise<string[]> {
  const rows = await ctx.db.query("accountVerifiedEmails")
    .withIndex("by_user_current", (q) => q.eq("userId", userId).eq("current", true))
    .take(MAX_CURRENT_EMAILS_PER_ACCOUNT);
  return rows.map((row) => row.email);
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

/** The newest Clerk snapshot time applied to the account's addresses, or null before the first. */
export async function verifiedEmailsSyncedAt(ctx: Reader, userId: Id<"users">): Promise<number | null> {
  const sync = await ctx.db.query("accountVerifiedEmailSyncs").withIndex("by_user", (q) => q.eq("userId", userId)).first();
  return sync ? sync.sourceUpdatedAt : null;
}

/**
 * Record addresses Clerk positively verified for an account. Returns false when nothing was
 * applied because the proof is older than what is already known.
 *
 * - `replace` (Clerk's webhook, or a Clerk API read): the list is Clerk's whole verified set as of
 *   `sourceUpdatedAt`. A snapshot older than the newest one applied is ignored; otherwise missing
 *   addresses stop matching passes (their rows stay for erasure).
 * - Without `replace` (a session token proving one address at `provenAt`, its issue time): only
 *   adds, and only when the proof is newer than the newest snapshot, so an old token can never
 *   bring back an address a later snapshot removed.
 *
 * A deleted account records nothing, and no account ever has more than
 * MAX_CURRENT_EMAILS_PER_ACCOUNT current addresses.
 */
export async function recordVerifiedEmails(
  ctx: MutationCtx, userId: Id<"users">, emails: readonly string[],
  source: "clerk_webhook" | "clerk_api" | "session",
  options: { replace: false; provenAt: number | undefined } | { replace: true; sourceUpdatedAt: number | undefined },
): Promise<boolean> {
  if (await isAccountDeleted(ctx, userId)) return false;
  const now = Date.now();
  const sync = await ctx.db.query("accountVerifiedEmailSyncs").withIndex("by_user", (q) => q.eq("userId", userId)).first();
  if (options.replace) {
    const at = options.sourceUpdatedAt ?? now;
    if (sync && at < sync.sourceUpdatedAt) return false;
    if (sync) await ctx.db.patch(sync._id, { sourceUpdatedAt: at });
    else await ctx.db.insert("accountVerifiedEmailSyncs", { userId, sourceUpdatedAt: at });
  } else if (sync && (options.provenAt === undefined || options.provenAt <= sync.sourceUpdatedAt)) {
    return false;
  }
  const verified = [...new Set(emails.map((email) => normalizeProPassEmail(email)).filter((email): email is string => email !== null))];
  const current = await ctx.db.query("accountVerifiedEmails")
    .withIndex("by_user_current", (q) => q.eq("userId", userId).eq("current", true))
    .take(MAX_CURRENT_EMAILS_PER_ACCOUNT);
  let currentCount = current.length;
  if (options.replace) {
    for (const row of current) {
      if (!verified.includes(row.email)) {
        await ctx.db.patch(row._id, { current: false, updatedAt: now });
        currentCount -= 1;
      }
    }
  }
  for (const email of verified) {
    const row = await ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", userId).eq("email", email)).first();
    if (row?.current) continue;
    if (currentCount >= MAX_CURRENT_EMAILS_PER_ACCOUNT) break;
    if (!row) await ctx.db.insert("accountVerifiedEmails", { userId, email, current: true, source, verifiedAt: now, updatedAt: now });
    else await ctx.db.patch(row._id, { current: true, source, verifiedAt: now, updatedAt: now });
    currentCount += 1;
  }
  return true;
}

/** True when `email` is among the addresses Clerk positively verified (used before granting admin). */
export async function isVerifiedEmailFor(ctx: Reader, userId: Id<"users">, email: string | undefined): Promise<boolean> {
  const normalized = normalizeProPassEmail(email);
  return normalized !== null && (await currentVerifiedEmails(ctx, userId)).includes(normalized);
}

// ---- Who has Pro -----------------------------------------------------------------

/** The newest-ending unrevoked, unended pass bound to the account, straight from the live index. */
export function liveBound(ctx: Reader, userId: string, now: number) {
  return ctx.db.query("proPasses")
    .withIndex("by_userId_live", (q) => q.eq("userId", userId).eq("revokedAt", null).gt("expiresAt", now));
}
export function liveForEmail(ctx: Reader, email: string, now: number) {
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
  // A pass a pending erasure will delete belongs to a deleted account: never merged into anyone.
  const live: PassDoc[] = [];
  for (const doc of found.values()) if (isProPassActive(doc, now) && !(await isPassPendingErasure(ctx, doc))) live.push(doc);
  return live;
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
 * After a grant, +1 year or Give Pro again, keep exactly one live pass for the person. `addedMs` is
 * the time the change gave: it is added on top of the latest live end among the person's other
 * passes too, so +1 year always means a year past the person's real Pro end, not past the end of
 * whichever pass was clicked. The kept pass takes that end (never past 2500-01-01) and binds to
 * the person's one account, and every other live pass for them is retired in the same transaction.
 */
export async function consolidateProPerson(
  ctx: MutationCtx, keepId: Id<"proPasses">,
  input: { actor: string; operationId: string; digest: string; now: number; addedMs: number },
): Promise<void> {
  const keep = await ctx.db.get(keepId);
  if (!keep || !isProPassActive(keep, input.now)) return;
  const person = await personOf(ctx, keep);
  const siblings = (await livePassesOf(ctx, person, input.now)).filter((doc) => doc._id !== keep._id);
  const bindTo = keep.userId === null && person.accountIds.size === 1 ? [...person.accountIds][0] : null;
  if (!siblings.length && !bindTo) return;
  const end = Math.min(MAX_PRO_PASS_TIME_MS, Math.max(keep.expiresAt, ...siblings.map((doc) => Math.max(doc.expiresAt, input.now) + input.addedMs)));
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

/** What a deleted account's Clerk id is replaced with on its rows: no raw `user_…` id remains. */
export const DELETED_SUBJECT_PREFIX = "deleted:";

/** The erasure clock's current epoch (0 before any deletion). Reading it orders a grant against deletions. */
export async function currentErasureEpoch(ctx: Reader): Promise<number> {
  return (await ctx.db.query("proPassErasureClock").first())?.epoch ?? 0;
}

/** Record which erasure epoch a new pass was created in. Call in the transaction that inserts it. */
export async function recordProPassEpoch(ctx: MutationCtx, passId: Id<"proPasses">) {
  await ctx.db.insert("proPassEpochs", { passId, epoch: await currentErasureEpoch(ctx) });
}

/** The epoch a pass was created in; 0 for passes from before epochs existed. */
async function epochOf(ctx: Reader, passId: Id<"proPasses">): Promise<number> {
  return (await ctx.db.query("proPassEpochs").withIndex("by_passId", (q) => q.eq("passId", passId)).first())?.epoch ?? 0;
}

/** Pending erasures that will delete this account's passes, with their epochs. */
async function pendingErasureEpochs(ctx: Reader, userId: Id<"users">): Promise<number[]> {
  const jobs = await ctx.db.query("proPassErasureJobs").withIndex("by_user", (q) => q.eq("userId", userId).eq("status", "pending")).take(10);
  return jobs.map((job) => job.epoch ?? Number.POSITIVE_INFINITY);
}

/**
 * True when a pending erasure will delete this pass: it existed when an account it belongs to was
 * deleted (bound to that account, or email-only for an address that account held). Such a pass is
 * never renewed, merged or given again; the grant makes a fresh pass instead.
 */
export async function isPassPendingErasure(ctx: Reader, pass: PassDoc): Promise<boolean> {
  const epoch = await epochOf(ctx, pass._id);
  if (pass.userId !== null) {
    const userId = ctx.db.normalizeId("users", pass.userId);
    return userId !== null && (await pendingErasureEpochs(ctx, userId)).some((e) => e > epoch);
  }
  const email = normalizeProPassEmail(pass.email);
  if (!email) return false;
  const holders = await ctx.db.query("accountVerifiedEmails").withIndex("by_email", (q) => q.eq("email", email)).take(ACCOUNTS_PER_EMAIL * 5);
  for (const row of holders) {
    if ((await pendingErasureEpochs(ctx, row.userId)).some((e) => e > epoch)) return true;
  }
  return false;
}

/**
 * Account deletion: mark the account deleted (it never gets Pro again, and its Clerk sign-in can
 * never recreate it), open a new erasure epoch and queue the erasure of its passes. Call it before
 * the user row is anonymized, in the deletion transaction; it writes a handful of rows and never
 * fails the deletion. The erasure runs in later steps of at most PRO_PASS_ERASE_STEP_ROWS row
 * writes, each scheduled with nothing but the job id.
 */
export async function startProPassErasure(
  ctx: MutationCtx, user: Doc<"users">, input: { source: "clerk" | "moving"; clerkUserId?: string },
): Promise<Id<"proPassErasureJobs">> {
  const now = Date.now();
  const clock = await ctx.db.query("proPassErasureClock").first();
  const epoch = (clock?.epoch ?? 0) + 1;
  if (clock) await ctx.db.patch(clock._id, { epoch });
  else await ctx.db.insert("proPassErasureClock", { epoch });

  const rawSubject = input.clerkUserId ?? user.clerkUserId;
  const subject = rawSubject && !rawSubject.startsWith(DELETED_SUBJECT_PREFIX) ? rawSubject : null;
  const tombstone = { userId: user._id, source: input.source, deletedAt: now } as const;
  await ctx.db.insert("accountDeletionTombstones", subject ? { ...tombstone, subjectDigest: await clerkSubjectDigest(subject) } : tombstone);

  // The primary address joins the ledger (never current) so erasure and pending-erasure checks
  // reach it like every verified address.
  const primary = normalizeProPassEmail(user.email);
  if (primary) {
    const known = await ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", user._id).eq("email", primary)).first();
    if (!known) {
      await ctx.db.insert("accountVerifiedEmails", { userId: user._id, email: primary, current: false, source: "deletion", verifiedAt: now, updatedAt: now });
    }
  }
  const jobId = await ctx.db.insert("proPassErasureJobs", {
    userId: user._id, emails: [], status: "pending", deletedPassCount: 0, redactedPassCount: 0,
    epoch, clerkSubject: subject, createdAt: now, updatedAt: now, completedAt: null,
  });
  await ctx.scheduler.runAfter(0, internal.proPasses.runProPassErasureStep, { jobId });
  return jobId;
}

/**
 * Forget a deleted account's raw Clerk `user_…` id on its user row, keeping only the one-way
 * digest (a late token or webhook still finds the tombstone). Its organization memberships and
 * their receipts are swept by the erasure job. Call it after startProPassErasure.
 */
export async function forgetClerkSubject(ctx: MutationCtx, userId: Id<"users">, clerkUserId: string) {
  if (clerkUserId.startsWith(DELETED_SUBJECT_PREFIX)) return;
  await ctx.db.patch(userId, { clerkUserId: `${DELETED_SUBJECT_PREFIX}${await clerkSubjectDigest(clerkUserId)}` });
}

type Budget = { left: number };
type Counts = { deleted: number; redacted: number };
/** Rows of one address or account read per call; later grants inside the window are only skipped. */
const ERASE_READ_PAGE = 200;
/** Passes created this long after the deletion began cannot have existed at deletion. */
const ERASE_WINDOW_MS = 10 * 60 * 1000;

/**
 * Delete one pass. Its admin receipts and operation digests are deleted and written again fresh
 * (no pass link, no metadata, a new time), so nothing of the original rows lingers. Each receipt or
 * digest costs two writes. Returns false when the budget ran out first; the next step resumes.
 */
async function erasePass(ctx: MutationCtx, doc: PassDoc, budget: Budget, now: number): Promise<boolean> {
  const passId = String(doc._id);
  while (budget.left >= 2) {
    const receipts = await ctx.db.query("auditLogs")
      .withIndex("by_object_time", (q) => q.eq("objectTable", "proPasses").eq("objectId", passId))
      .take(Math.floor(budget.left / 2));
    if (!receipts.length) break;
    for (const receipt of receipts) {
      await ctx.db.delete(receipt._id);
      await ctx.db.insert("auditLogs", {
        actorType: receipt.actorType,
        ...(receipt.actorUserId ? { actorUserId: receipt.actorUserId } : {}),
        category: receipt.category,
        action: receipt.action,
        objectTable: "proPasses",
        createdAt: now,
      });
      budget.left -= 2;
    }
  }
  while (budget.left >= 2) {
    const operations = await ctx.db.query("proPassOperations").withIndex("by_passId", (q) => q.eq("passId", doc._id)).take(Math.floor(budget.left / 2));
    if (!operations.length) break;
    for (const operation of operations) {
      await ctx.db.delete(operation._id);
      await ctx.db.insert("proPassOperations", { digest: operation.digest, passId: null, retiredAt: now, createdAt: now });
      budget.left -= 2;
    }
  }
  if (budget.left < 2) return false;
  const leftover = await ctx.db.query("auditLogs")
    .withIndex("by_object_time", (q) => q.eq("objectTable", "proPasses").eq("objectId", passId)).first();
  const leftoverOp = await ctx.db.query("proPassOperations").withIndex("by_passId", (q) => q.eq("passId", doc._id)).first();
  if (leftover || leftoverOp) return false;
  const epochRow = await ctx.db.query("proPassEpochs").withIndex("by_passId", (q) => q.eq("passId", doc._id)).first();
  if (epochRow) await ctx.db.delete(epochRow._id);
  await ctx.db.delete(doc._id);
  budget.left -= 2;
  return true;
}

type JobScope = { accountId: string | null; epoch: number; until: number; now: number };

/**
 * Erase the passes of one key (an address, or the account's own id) that existed at deletion: an
 * earlier erasure epoch than the job's. Own and email-only passes are deleted; another account's
 * pass just loses the address. A pass given after the deletion is someone's new grant and stays.
 * False when the budget ran out.
 */
async function erasePassesFor(
  ctx: MutationCtx, key: { email: string } | { userId: string }, scope: JobScope, budget: Budget, counts: Counts,
): Promise<boolean> {
  for (;;) {
    const page = "email" in key
      ? await ctx.db.query("proPasses").withIndex("by_email", (q) => q.eq("email", key.email).lt("_creationTime", scope.until)).take(ERASE_READ_PAGE)
      : await ctx.db.query("proPasses").withIndex("by_userId", (q) => q.eq("userId", key.userId).lt("_creationTime", scope.until)).take(ERASE_READ_PAGE);
    let changed = false;
    for (const doc of page) {
      if (budget.left <= 0) return false;
      if ((await epochOf(ctx, doc._id)) >= scope.epoch) continue;
      if (doc.userId === null || doc.userId === scope.accountId) {
        if (!(await erasePass(ctx, doc, budget, scope.now))) return false;
        counts.deleted += 1;
      } else {
        await ctx.db.patch(doc._id, { email: null });
        budget.left -= 1;
        counts.redacted += 1;
      }
      changed = true;
    }
    // Every eligible row in the page was handled; anything left is a later grant to skip.
    if (!changed || page.length < ERASE_READ_PAGE) return true;
  }
}

/**
 * One bounded erasure step. In order: the account's bound passes; every address in its ledger (all
 * of them, one row at a time: that address's passes, then the row); its organization memberships
 * and their receipts (found by the raw Clerk id the job holds, which is then cleared); the Clerk
 * receipts about the account; its ledger sync row. Returns true when it finished.
 */
export async function runProPassErasureStep(ctx: MutationCtx, jobId: Id<"proPassErasureJobs">): Promise<boolean> {
  const job = await ctx.db.get(jobId);
  if (!job || job.status === "done") return true;
  const now = Date.now();
  const scope: JobScope = {
    accountId: job.userId === null ? null : String(job.userId),
    epoch: job.epoch ?? Number.POSITIVE_INFINITY,
    until: job.createdAt + ERASE_WINDOW_MS,
    now,
  };
  const budget: Budget = { left: PRO_PASS_ERASE_STEP_ROWS };
  const counts: Counts = { deleted: 0, redacted: 0 };
  let finished = false;
  const progress: Partial<Doc<"proPassErasureJobs">> = {};

  work: {
    if (job.userId !== null) {
      const userId = job.userId;
      if (!(await erasePassesFor(ctx, { userId: String(userId) }, scope, budget, counts))) break work;
      while (budget.left > 0) {
        const row = await ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", userId)).first();
        if (!row) break;
        if (!(await erasePassesFor(ctx, { email: row.email }, scope, budget, counts))) break work;
        if (budget.left <= 0) break work;
        await ctx.db.delete(row._id);
        budget.left -= 1;
      }
      if (budget.left <= 0) break work;
    }
    for (const email of job.emails) {
      if (!(await erasePassesFor(ctx, { email }, scope, budget, counts))) break work;
    }
    if (budget.left <= 0) break work;

    // Organization memberships: each membership's receipts lose their metadata (paged), then the
    // membership drops the raw id, which also moves it out of this index range.
    if (job.clerkSubject) {
      const subject = job.clerkSubject;
      const deletedSubject = `${DELETED_SUBJECT_PREFIX}${await clerkSubjectDigest(subject)}`;
      let receiptCursor = job.membershipReceiptCursor ?? null;
      while (budget.left > 0) {
        const membership = await ctx.db.query("clerkOrganizationMemberships")
          .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", subject)).first();
        if (!membership) break;
        const page = await ctx.db.query("auditLogs")
          .withIndex("by_object_time", (q) => q.eq("objectTable", "clerkOrganizationMemberships").eq("objectId", membership._id))
          .paginate({ cursor: receiptCursor, numItems: budget.left });
        budget.left -= page.page.length;
        for (const receipt of page.page) if (receipt.metadata !== undefined) await ctx.db.patch(receipt._id, { metadata: undefined });
        if (!page.isDone) {
          progress.membershipReceiptCursor = page.continueCursor;
          break work;
        }
        receiptCursor = null;
        progress.membershipReceiptCursor = null;
        if (budget.left <= 0) break work;
        await ctx.db.patch(membership._id, { clerkUserId: deletedSubject, status: "disabled", updatedAt: now });
        budget.left -= 1;
        // A Convex function may paginate only once, so the next membership waits for the next step.
        break work;
      }
      if (budget.left <= 0) break work;
      progress.clerkSubject = null;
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
        if (!page.isDone) {
          progress.receiptCursor = page.continueCursor;
          break work;
        }
        progress.receiptsScrubbed = true;
        progress.receiptCursor = null;
      }
      if (budget.left <= 0) break work;
      const sync = await ctx.db.query("accountVerifiedEmailSyncs").withIndex("by_user", (q) => q.eq("userId", userId)).first();
      if (sync) {
        await ctx.db.delete(sync._id);
        budget.left -= 1;
      }
    }
    finished = true;
  }

  await ctx.db.patch(job._id, {
    ...progress,
    deletedPassCount: job.deletedPassCount + counts.deleted,
    redactedPassCount: job.redactedPassCount + counts.redacted,
    updatedAt: now,
    ...(finished ? { status: "done" as const, emails: [], clerkSubject: null, completedAt: now } : {}),
  });
  if (!finished) await ctx.scheduler.runAfter(0, internal.proPasses.runProPassErasureStep, { jobId });
  return finished;
}
