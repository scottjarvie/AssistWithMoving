/**
 * Moving's side of the friend and tester Pro passes (assistwithlife design §13): who a pass gives
 * Pro to, keeping one live pass per person, ending them all on revoke, exactly-once operations
 * that survive erasure, and erasing passes after account deletion in small steps.
 *
 * A pass gives Pro to an *active, undeleted* Moving account when it is bound to that account's id,
 * or when it is an email-only pass for an address Clerk has positively verified for that account
 * (`accountVerifiedEmails`) and for no other active account. An address verified on more than one
 * account belongs to nobody in particular: its email-only pass gives no one Pro until an admin
 * names the account. When an account newly verifies an address, its live passes are reconciled
 * into one bound pass. Pro is worked out on every read, so nothing is cached in the browser.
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
  PRO_PASS_MERGED_REASON,
  revokeProPass,
  type ProPassRecord,
} from "./usageLimits/proPasses";
import { ConvexError } from "convex/values";

type Reader = Pick<QueryCtx | MutationCtx, "db">;
type PassDoc = Doc<"proPasses">;
export type MovingProPass = ProPassRecord & { id: string; _id: Id<"proPasses"> };

/** Live passes one person can hold at once is one; more than this many for one key is refused. */
const LIVE_PASSES_PER_KEY = 50;
/** Accounts that can hold one verified address; more is treated as ambiguous (nobody's). */
const ACCOUNTS_PER_EMAIL = 10;
/**
 * Most addresses one account may have *current* at once. Writes never make more current (they
 * fail closed: an extra address just does not match a pass), so every read of current addresses
 * through `by_user_current` is complete.
 */
export const MAX_CURRENT_EMAILS_PER_ACCOUNT = 100;
/** Rows one erasure step may change, so a step can never approach Convex's transaction limits. */
export const PRO_PASS_ERASE_STEP_ROWS = 100;
/**
 * Index reads (queries and document reads) one change may spend finding a person's passes, far
 * under Convex's 4,096 per transaction. Past it the whole change is refused, never done partly.
 */
export const PRO_PASS_OPERATION_READS = 1500;
/** Pending erasures checked at once; more (a burst of deletions) refuses changes until they run. */
const MAX_PENDING_ERASURES = 100;

export const toMovingProPass = (doc: PassDoc): MovingProPass => ({ ...doc, id: String(doc._id) });

// ---- Read budget -----------------------------------------------------------------

export const TOO_MANY_LINKED = {
  code: "too_many_linked_passes",
  message: "This person has too many passes or addresses to change in one step. Revoke their old passes first, then try again.",
};
const ERASURE_BUSY = {
  code: "erasure_busy",
  message: "Several deleted accounts are still being erased. Try again in a minute.",
};

/**
 * One operation's reads, counted, plus the pending erasures it looked up once. Every helper that
 * fans out takes it, so one change can never silently stop short: it either reads everything it
 * needs or is refused as a whole (`TOO_MANY_LINKED`).
 */
export class ProPassReads {
  private left: number;
  pending: Doc<"proPassErasureJobs">[] | null = null;
  constructor(limit = PRO_PASS_OPERATION_READS) {
    this.left = limit;
  }
  spend(count = 1) {
    this.left -= count;
    if (this.left < 0) throw new ConvexError(TOO_MANY_LINKED);
  }
}
const isRefusal = (error: unknown, code: string) =>
  error instanceof ConvexError && (error.data as { code?: unknown } | undefined)?.code === code;

// ---- Digests ---------------------------------------------------------------------

async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
/** A one-way, domain-separated digest of an admin operation id. The id itself is never stored here. */
export const proPassOperationDigest = (operationId: string) => sha256Hex(`assistwithmoving:pro-pass-operation:v1:${operationId}`);
/**
 * A one-way digest of what an operation asked for, so a reused id with another request is refused.
 * An omitted field and an explicit null are different requests (omitted keeps a note, null clears it).
 */
export const proPassRequestFingerprint = (request: Record<string, unknown>) =>
  sha256Hex(`assistwithmoving:pro-pass-request:v2:${JSON.stringify(
    Object.keys(request).sort().map((key) => (request[key] === undefined ? [key, "omitted"] : [key, "given", request[key]])),
  )}`);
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

/**
 * An account deleted before tombstones existed: turned off and anonymized ("Deleted user", no
 * email) by either deletion path, or with a completed deletion request. A turned-off duplicate
 * (support's reconcile) keeps its name and is not deleted.
 */
async function isLegacyDeletedUser(ctx: Reader, user: Doc<"users">): Promise<boolean> {
  if (user.status !== "disabled") return false;
  if (user.name === "Deleted user" && !user.email) return true;
  const completed = await ctx.db.query("accountDeletionRequests")
    .withIndex("by_user_status", (q) => q.eq("userId", user._id).eq("status", "completed")).first();
  return completed !== null;
}

/** True for any deleted account: tombstoned, or deleted before tombstones existed. */
export async function isDeletedUser(ctx: Reader, user: Doc<"users">): Promise<boolean> {
  return (await isAccountDeleted(ctx, user._id)) || (await isLegacyDeletedUser(ctx, user));
}

/**
 * True when the account is deleted. An account deleted before tombstones existed gets what a
 * deletion records today (tombstone, forgotten Clerk id, erasure), so no late Clerk event or token
 * can bring it back. Call from a mutation that then changes nothing about the account.
 */
export async function ensureDeletionRecorded(ctx: MutationCtx, user: Doc<"users">, clerkUserId?: string): Promise<boolean> {
  if (await isAccountDeleted(ctx, user._id)) return true;
  if (!(await isLegacyDeletedUser(ctx, user))) return false;
  const completed = await ctx.db.query("accountDeletionRequests")
    .withIndex("by_user_status", (q) => q.eq("userId", user._id).eq("status", "completed")).first();
  const subject = clerkUserId ?? user.clerkUserId;
  await startProPassErasure(ctx, user, { source: completed ? "moving" : "clerk", clerkUserId: subject });
  await forgetClerkSubject(ctx, user._id, subject);
  return true;
}

/** The account behind `id` when it exists, is active and was never deleted; otherwise null. */
export async function activeAccount(ctx: Reader, id: string | null | undefined, reads?: ProPassReads): Promise<Doc<"users"> | null> {
  const userId = typeof id === "string" ? ctx.db.normalizeId("users", id) : null;
  if (!userId) return null;
  reads?.spend(2);
  const user = await ctx.db.get(userId);
  if (!user || user.status !== "active" || (await isAccountDeleted(ctx, user._id))) return null;
  return user;
}

/** Addresses Clerk currently lists as verified for the account (complete: see the cap above). */
export async function currentVerifiedEmails(ctx: Reader, userId: Id<"users">, reads?: ProPassReads): Promise<string[]> {
  reads?.spend();
  const rows = await ctx.db.query("accountVerifiedEmails")
    .withIndex("by_user_current", (q) => q.eq("userId", userId).eq("current", true))
    .take(MAX_CURRENT_EMAILS_PER_ACCOUNT);
  return rows.map((row) => row.email);
}

/**
 * The active, undeleted accounts that currently verify `email` (already normalized). `ambiguous`
 * when more than one does (or too many rows to tell): the address then identifies nobody.
 * `knownActive` skips re-reading an account the caller already knows is active.
 */
export async function verifiedHolders(
  ctx: Reader, email: string, reads?: ProPassReads, knownActive?: string,
): Promise<{ accountIds: string[]; ambiguous: boolean }> {
  reads?.spend();
  const rows = await ctx.db.query("accountVerifiedEmails")
    .withIndex("by_email", (q) => q.eq("email", email).eq("current", true)).take(ACCOUNTS_PER_EMAIL + 1);
  if (rows.length > ACCOUNTS_PER_EMAIL) return { accountIds: [], ambiguous: true };
  const accountIds: string[] = [];
  for (const row of rows) {
    const id = String(row.userId);
    if (accountIds.includes(id)) continue;
    if (id === knownActive || (await activeAccount(ctx, id, reads))) accountIds.push(id);
  }
  return { accountIds, ambiguous: accountIds.length > 1 };
}

/**
 * When Clerk's verified set for the account was last read (webhook or Backend API), whether or not
 * it changed anything; null before the first read. The client re-reads it when this is old.
 */
export async function verifiedEmailsCheckedAt(ctx: Reader, userId: Id<"users">): Promise<number | null> {
  const sync = await ctx.db.query("accountVerifiedEmailSyncs").withIndex("by_user", (q) => q.eq("userId", userId)).first();
  return sync ? (sync.checkedAt ?? sync.sourceUpdatedAt) : null;
}

/**
 * How recently Clerk must have confirmed an address for Moving to treat its holder as the owner
 * when binding or merging passes (the app re-reads Clerk this often). An older confirmation still
 * matches a waiting email pass, but never hands it to that account for good: the address may have
 * moved to someone else in Clerk since.
 */
export const OWNERSHIP_FRESH_MS = 15 * 60 * 1000;

/** True when Clerk confirmed `email` (current) for the account within OWNERSHIP_FRESH_MS. */
export async function freshlyConfirmed(ctx: Reader, userId: string, email: string, now: number, reads?: ProPassReads): Promise<boolean> {
  const id = ctx.db.normalizeId("users", userId);
  if (!id) return false;
  reads?.spend(2);
  const row = await ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", id).eq("email", email)).first();
  if (!row?.current) return false;
  const sync = await ctx.db.query("accountVerifiedEmailSyncs").withIndex("by_user", (q) => q.eq("userId", id)).first();
  return now - Math.max(row.verifiedAt, sync?.checkedAt ?? 0) < OWNERSHIP_FRESH_MS;
}

/** The newest Clerk snapshot time applied to the account's addresses, or null before the first. */
export async function verifiedEmailsSyncedAt(ctx: Reader, userId: Id<"users">): Promise<number | null> {
  const sync = await ctx.db.query("accountVerifiedEmailSyncs").withIndex("by_user", (q) => q.eq("userId", userId)).first();
  return sync ? sync.sourceUpdatedAt : null;
}

/**
 * Record addresses Clerk positively verified for an account. Returns false when nothing was
 * applied because the proof is older than what is already known (or the account is deleted).
 *
 * - `replace` (Clerk's webhook, or a Clerk API read): the list is Clerk's whole verified set as of
 *   `sourceUpdatedAt`. A snapshot older than the newest one applied is ignored; otherwise missing
 *   addresses stop matching passes (their rows stay for erasure).
 * - Without `replace` (a session token proving one address at `provenAt`, its issue time): only
 *   adds, and only when the proof is newer than the newest snapshot, so an old token can never
 *   bring back an address a later snapshot removed.
 *
 * No account ever has more than MAX_CURRENT_EMAILS_PER_ACCOUNT current addresses. An address that
 * is confirmed reconciles the account's live passes (see reconcileConfirmed).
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
    if (sync && at < sync.sourceUpdatedAt) {
      // Read, but older than what is applied: it changes nothing except when Clerk was last read.
      await ctx.db.patch(sync._id, { checkedAt: now });
      return false;
    }
    if (sync) await ctx.db.patch(sync._id, { sourceUpdatedAt: at, checkedAt: now });
    else await ctx.db.insert("accountVerifiedEmailSyncs", { userId, sourceUpdatedAt: at, checkedAt: now });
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
  const confirmed: string[] = [];
  for (const email of verified) {
    const row = await ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", userId).eq("email", email)).first();
    if (row?.current) {
      // A session proof is a fresh confirmation of this one address (a snapshot's is `checkedAt`).
      if (!options.replace) await ctx.db.patch(row._id, { verifiedAt: now });
      confirmed.push(email);
      continue;
    }
    if (currentCount >= MAX_CURRENT_EMAILS_PER_ACCOUNT) continue;
    if (!row) await ctx.db.insert("accountVerifiedEmails", { userId, email, current: true, source, verifiedAt: now, updatedAt: now });
    else await ctx.db.patch(row._id, { current: true, source, verifiedAt: now, updatedAt: now });
    currentCount += 1;
    confirmed.push(email);
  }
  if (confirmed.length) await reconcileConfirmed(ctx, userId, confirmed, now);
  return true;
}

/** True when `email` is among the addresses Clerk positively verified (used before granting admin). */
export async function isVerifiedEmailFor(ctx: Reader, userId: Id<"users">, email: string | undefined): Promise<boolean> {
  const normalized = normalizeProPassEmail(email);
  return normalized !== null && (await currentVerifiedEmails(ctx, userId)).includes(normalized);
}

// ---- Who has Pro -----------------------------------------------------------------

/** Unrevoked, unended passes bound to the account, straight from the live index. */
export function liveBound(ctx: Reader, userId: string, now: number) {
  return ctx.db.query("proPasses")
    .withIndex("by_userId_live", (q) => q.eq("userId", userId).eq("revokedAt", null).gt("expiresAt", now));
}
export function liveForEmail(ctx: Reader, email: string, now: number) {
  return ctx.db.query("proPasses")
    .withIndex("by_email_live", (q) => q.eq("email", email).eq("userId", null).eq("revokedAt", null).gt("expiresAt", now));
}

/** Every live pass of one key, or a refusal: never a silently cut-short list. */
async function allLive(query: ReturnType<typeof liveBound>, reads: ProPassReads): Promise<PassDoc[]> {
  reads.spend();
  const docs = await query.take(LIVE_PASSES_PER_KEY + 1);
  if (docs.length > LIVE_PASSES_PER_KEY) throw new ConvexError(TOO_MANY_LINKED);
  return docs;
}

/**
 * The pass that gives this account Pro right now, or null. A deleted or disabled account never has
 * one, and an email-only pass counts only for an address Clerk verified for this account alone.
 * Indexed on live passes, so ended or revoked history, however long, is never read.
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
    if (!pass || !findActiveProPass([toMovingProPass(pass)], { userId, email, emailVerified: true }, now)) continue;
    if ((await verifiedHolders(ctx, email, undefined, userId)).ambiguous) continue;
    return toMovingProPass(pass);
  }
  return null;
}

// ---- One person, one live pass ----------------------------------------------------

type Person = { accountIds: Set<string>; emails: Set<string> };

/** The account's current addresses that identify it alone (an address shared with another account is nobody's). */
async function ownAddresses(ctx: Reader, account: Doc<"users">, reads: ProPassReads, freshAt?: number): Promise<string[]> {
  const own: string[] = [];
  for (const email of await currentVerifiedEmails(ctx, account._id, reads)) {
    if ((await verifiedHolders(ctx, email, reads, String(account._id))).ambiguous) continue;
    if (freshAt !== undefined && !(await freshlyConfirmed(ctx, String(account._id), email, freshAt, reads))) continue;
    own.push(email);
  }
  return own;
}

/**
 * Who a pass gives Pro to: the account it is bound to (with the addresses that identify that
 * account alone), or, for an email-only pass, its address and the one active account that
 * verified it. An email-only pass for a shared address is only itself: it never reaches, merges
 * or ends another account's pass.
 */
async function personOf(
  ctx: Reader, pass: Pick<PassDoc, "userId" | "email">, reads: ProPassReads, freshAt?: number,
): Promise<Person> {
  const accountIds = new Set<string>();
  const emails = new Set<string>();
  let account: Doc<"users"> | null = null;
  if (pass.userId !== null) {
    accountIds.add(pass.userId);
    account = await activeAccount(ctx, pass.userId, reads);
  } else {
    const email = normalizeProPassEmail(pass.email);
    if (email) {
      emails.add(email);
      const holders = await verifiedHolders(ctx, email, reads);
      const holder = !holders.ambiguous && holders.accountIds.length === 1 ? holders.accountIds[0] : null;
      if (holder && (freshAt === undefined || (await freshlyConfirmed(ctx, holder, email, freshAt, reads)))) {
        accountIds.add(holder);
        account = await activeAccount(ctx, holder, reads);
      }
    }
  }
  if (account) for (const email of await ownAddresses(ctx, account, reads, freshAt)) emails.add(email);
  return { accountIds, emails };
}

async function livePassesOf(ctx: Reader, person: Person, now: number, reads: ProPassReads): Promise<PassDoc[]> {
  const found = new Map<string, PassDoc>();
  for (const id of person.accountIds) for (const doc of await allLive(liveBound(ctx, id, now), reads)) found.set(String(doc._id), doc);
  for (const email of person.emails) for (const doc of await allLive(liveForEmail(ctx, email, now), reads)) found.set(String(doc._id), doc);
  // A pass a pending erasure will delete belongs to a deleted account: never merged into anyone.
  const live: PassDoc[] = [];
  for (const doc of found.values()) if (isProPassActive(doc, now) && !(await isPassPendingErasure(ctx, doc, reads))) live.push(doc);
  return live;
}

type OperationInput = { actor: string; operationId: string; digest: string; fingerprint: string; now: number };

/** End one sibling pass as part of `digest`'s operation. */
async function retireSibling(ctx: MutationCtx, doc: PassDoc, input: OperationInput, foldInto: Id<"proPasses"> | null) {
  const after = revokeProPass(toMovingProPass(doc), input.now, foldInto ? PRO_PASS_MERGED_REASON : null);
  await ctx.db.patch(doc._id, {
    revokedAt: after.revokedAt,
    revokedReason: after.revokedReason ?? null,
    foldedIntoPassId: foldInto,
    appliedOperationIds: rememberProPassOperation(Array.isArray(doc.appliedOperationIds) ? doc.appliedOperationIds : [], input.operationId),
  });
  await recordProPassOperation(ctx, input.digest, doc._id, { fingerprint: input.fingerprint });
  await recordProPassAudit(ctx, { actor: input.actor, action: foldInto ? "merge" : "revoke_linked", passId: String(doc._id), after });
}

/**
 * After a grant, +1 year or Give Pro again, keep exactly one live pass for the person. `addedMs` is
 * the time the change gave: it is added on top of the latest live end among the person's other
 * passes too, so +1 year always means a year past the person's real Pro end, not past the end of
 * whichever pass was clicked. The kept pass takes that end (never past 2500-01-01) and binds to
 * the person's one account, and every other live pass for them is retired in the same transaction.
 * Every read happens before any write, under one budget: too many passes refuses the whole change.
 */
export async function consolidateProPerson(
  ctx: MutationCtx, keepId: Id<"proPasses">, input: OperationInput & { addedMs: number },
): Promise<void> {
  const keep = await ctx.db.get(keepId);
  if (!keep || !isProPassActive(keep, input.now)) return;
  const reads = new ProPassReads();
  // Binding and merging need a fresh Clerk confirmation of the owner (revoking does not).
  const person = await personOf(ctx, keep, reads, input.now);
  const siblings = (await livePassesOf(ctx, person, input.now, reads)).filter((doc) => doc._id !== keep._id);
  const bindTo = keep.userId === null && person.accountIds.size === 1 ? [...person.accountIds][0] : null;
  if (!siblings.length && !bindTo) return;
  const end = Math.min(MAX_PRO_PASS_TIME_MS, Math.max(keep.expiresAt, ...siblings.map((doc) => Math.max(doc.expiresAt, input.now) + input.addedMs)));
  await ctx.db.patch(keep._id, { expiresAt: end, ...(bindTo ? { userId: bindTo } : {}) });
  for (const doc of siblings) await retireSibling(ctx, doc, input, keep._id);
}

/**
 * After an admin revokes `revoked`, end every other live pass that gives the same person Pro, in
 * the same transaction, so Revoke always ends Pro at once. Too many to read refuses the revoke.
 */
export async function revokeSiblingProPasses(ctx: MutationCtx, revoked: PassDoc, input: OperationInput): Promise<number> {
  const reads = new ProPassReads();
  const person = await personOf(ctx, revoked, reads);
  const siblings = (await livePassesOf(ctx, person, input.now, reads)).filter((doc) => doc._id !== revoked._id);
  for (const doc of siblings) await retireSibling(ctx, doc, input, null);
  return siblings.length;
}

/**
 * Clerk just confirmed `confirmed` addresses for an (active) account. When one of them, verified
 * by this account alone, has a live email pass, that is the friend signing in: every live pass
 * that gives the account Pro (its bound passes and the email passes of its own freshly confirmed
 * addresses, so addresses verified one snapshot at a time still end up together) becomes one pass
 * bound to it, ending at the latest end among them. It runs on every applied confirmation, so a
 * reactivated account or a pass given while it was off is reconciled too. Nothing changes for a
 * shared address. It runs inside a sign-in or Clerk sync, so when there is too much to read it
 * changes nothing and the next admin change on these passes merges them.
 */
async function reconcileConfirmed(ctx: MutationCtx, userId: Id<"users">, confirmed: string[], now: number) {
  const reads = new ProPassReads();
  let passes: PassDoc[];
  try {
    const account = await activeAccount(ctx, userId, reads);
    if (!account) return;
    const own = await ownAddresses(ctx, account, reads, now);
    const found = new Map<string, PassDoc>();
    for (const email of own.filter((email) => confirmed.includes(email))) {
      for (const doc of await allLive(liveForEmail(ctx, email, now), reads)) found.set(String(doc._id), doc);
    }
    if (!found.size) return;
    for (const email of own.filter((email) => !confirmed.includes(email))) {
      for (const doc of await allLive(liveForEmail(ctx, email, now), reads)) found.set(String(doc._id), doc);
    }
    for (const doc of await allLive(liveBound(ctx, String(userId), now), reads)) found.set(String(doc._id), doc);
    passes = [];
    for (const doc of found.values()) if (isProPassActive(doc, now) && !(await isPassPendingErasure(ctx, doc, reads))) passes.push(doc);
  } catch (error) {
    if (isRefusal(error, TOO_MANY_LINKED.code) || isRefusal(error, ERASURE_BUSY.code)) return;
    throw error;
  }
  if (!passes.length || (passes.length === 1 && passes[0].userId !== null)) return;
  // Keep the pass that ends last (a bound one on a tie); it binds to the account.
  passes.sort((a, b) => b.expiresAt - a.expiresAt || Number(b.userId !== null) - Number(a.userId !== null));
  const [keep, ...others] = passes;
  if (keep.userId === null) {
    await ctx.db.patch(keep._id, { userId: String(userId) });
    await recordProPassAudit(ctx, { action: "link", passId: String(keep._id), after: { ...keep, userId: String(userId) } });
  }
  for (const doc of others) {
    const after = revokeProPass(toMovingProPass(doc), now, PRO_PASS_MERGED_REASON);
    await ctx.db.patch(doc._id, { revokedAt: after.revokedAt, revokedReason: after.revokedReason ?? null, foldedIntoPassId: keep._id });
    await recordProPassAudit(ctx, { action: "merge", passId: String(doc._id), after });
  }
}

// ---- Exactly once, across erasure ------------------------------------------------

export async function recordProPassOperation(
  ctx: MutationCtx, digest: string, passId: Id<"proPasses">,
  meta: { fingerprint: string; action?: ProPassMutationResult["action"] },
) {
  const rows = await ctx.db.query("proPassOperations").withIndex("by_digest", (q) => q.eq("digest", digest)).take(LIVE_PASSES_PER_KEY);
  if (rows.some((row) => row.passId === passId)) return;
  await ctx.db.insert("proPassOperations", {
    digest, passId, retiredAt: null, createdAt: Date.now(), fingerprint: meta.fingerprint, ...(meta.action ? { action: meta.action } : {}),
  });
}

/**
 * A repeat of an operation that already applied: what it did and the pass it changed, as it is
 * now. The same operation id with a different request is refused, and so is a repeat whose pass
 * was erased with its account, so a retry can never apply twice or bring Pro back.
 */
export async function replayedProPassOperation(
  ctx: MutationCtx, digest: string, fingerprint: string, now: number,
): Promise<ProPassMutationResult | null> {
  const rows = await ctx.db.query("proPassOperations").withIndex("by_digest", (q) => q.eq("digest", digest)).take(LIVE_PASSES_PER_KEY);
  if (!rows.length) return null;
  const recorded = rows.find((row) => row.fingerprint !== undefined)?.fingerprint;
  if (recorded !== undefined && recorded !== fingerprint) {
    throw new ConvexError({ code: "operation_id_reused", message: "That operation id was already used for a different change. Start a new change." });
  }
  const primary = rows.find((row) => row.action !== undefined) ?? rows[0];
  const pass = primary.passId ? await ctx.db.get(primary.passId) : null;
  if (rows.some((row) => row.passId === null) || !pass) {
    throw new ConvexError({ code: "operation_retired", message: "That change was already made, and the pass it changed has since been erased with the account." });
  }
  return { action: primary.action ?? "unchanged", pass: toProPassAdminRow(toMovingProPass(pass), now) };
}

/**
 * One admin receipt per pass change. It names the pass, never the person or the operation id.
 * Without `actor` it is a system receipt (a pass reconciled when its owner verified an address).
 */
export async function recordProPassAudit(
  ctx: MutationCtx,
  input: { actor?: string; action: string; passId: string; after: Pick<ProPassRecord, "durationDays" | "expiresAt" | "revokedAt" | "userId"> },
) {
  await recordAuditEvent(ctx, {
    actorType: input.actor === undefined ? "system" : "user",
    actorUserId: input.actor === undefined ? undefined : ctx.db.normalizeId("users", input.actor) ?? undefined,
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

/** Pending erasures, read once per operation. Too many at once refuses the change until they run. */
async function pendingErasures(ctx: Reader, reads?: ProPassReads): Promise<Doc<"proPassErasureJobs">[]> {
  if (reads?.pending) return reads.pending;
  reads?.spend();
  const jobs = await ctx.db.query("proPassErasureJobs").withIndex("by_status", (q) => q.eq("status", "pending")).take(MAX_PENDING_ERASURES + 1);
  if (jobs.length > MAX_PENDING_ERASURES) throw new ConvexError(ERASURE_BUSY);
  if (reads) reads.pending = jobs;
  return jobs;
}
const jobEpoch = (job: Doc<"proPassErasureJobs">) => job.epoch ?? Number.POSITIVE_INFINITY;

/**
 * Whether an account's verified address covers a pass: the address was current at deletion, or
 * the pass was created before the account stopped verifying it. A pass created for the address
 * after it moved on is someone else's and is never erased with this account.
 */
const addressCovers = (row: Doc<"accountVerifiedEmails">, createdAt: number) => row.current || createdAt <= row.updatedAt;

/**
 * True when a pending erasure will delete this pass: it existed when an account it belongs to was
 * deleted (bound to that account, or email-only for a verified address of that account that
 * covers it). Such a pass is never renewed, merged or given again; a grant makes a fresh pass.
 */
export async function isPassPendingErasure(ctx: Reader, pass: PassDoc, reads?: ProPassReads): Promise<boolean> {
  const jobs = await pendingErasures(ctx, reads);
  if (!jobs.length) return false;
  reads?.spend();
  const epoch = await epochOf(ctx, pass._id);
  if (pass.userId !== null) return jobs.some((job) => job.userId !== null && String(job.userId) === pass.userId && jobEpoch(job) > epoch);
  const email = normalizeProPassEmail(pass.email);
  if (!email) return false;
  for (const job of jobs) {
    const userId = job.userId;
    if (userId === null || jobEpoch(job) <= epoch) continue;
    reads?.spend();
    const row = await ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", userId).eq("email", email)).first();
    if (row && addressCovers(row, pass._creationTime)) return true;
  }
  return false;
}

/** Ledger rows read per pending erasure when hiding its passes from the admin list. */
const HIDE_LEDGER_ROWS = 500;
/**
 * A pass created this long before a deletion began was committed before it (no Convex mutation
 * runs this long), so it existed at deletion without reading its epoch.
 */
const EPOCH_SAFE_MARGIN_MS = 60 * 1000;
/** Epoch reads one list or count query may spend deciding passes made right around a deletion. */
export const HIDE_EPOCH_LOOKUPS = 500;
export const HIDE_LOOKUPS_SPENT = "hide_lookups_spent";

/**
 * For the admin list and counts: a check that hides every pass a pending erasure will delete, or
 * null when nothing is being erased. Built once per query from the pending erasures and their
 * frozen ledgers. A matching pass made well before the deletion is hidden and one made after the
 * erasure window is shown with no read at all; only passes made right around a deletion read their
 * epoch, at most HIDE_EPOCH_LOOKUPS per query (then it throws a ConvexError with code
 * HIDE_LOOKUPS_SPENT, so a count stops as capped instead of exceeding Convex's read limits).
 */
export async function pendingErasureFilter(ctx: Reader): Promise<((doc: PassDoc) => Promise<boolean>) | null> {
  let jobs: Doc<"proPassErasureJobs">[];
  try {
    jobs = await pendingErasures(ctx);
  } catch (error) {
    // Too many at once to look up: show the rows; any action on them is still refused.
    if (isRefusal(error, ERASURE_BUSY.code)) return null;
    throw error;
  }
  if (!jobs.length) return null;
  type Deletion = { epoch: number; at: number; row?: Doc<"accountVerifiedEmails"> };
  const byUser = new Map<string, Deletion[]>();
  const byEmail = new Map<string, Deletion[]>();
  for (const job of jobs) {
    const userId = job.userId;
    if (userId === null) continue;
    const deletion = { epoch: jobEpoch(job), at: job.createdAt };
    byUser.set(String(userId), [...(byUser.get(String(userId)) ?? []), deletion]);
    for (const row of await ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", userId)).take(HIDE_LEDGER_ROWS)) {
      byEmail.set(row.email, [...(byEmail.get(row.email) ?? []), { ...deletion, row }]);
    }
  }
  let lookups = 0;
  let cachedEpoch: { id: Id<"proPasses">; epoch: number } | null = null;
  const epochFor = async (doc: PassDoc) => {
    if (cachedEpoch?.id === doc._id) return cachedEpoch.epoch;
    if (++lookups > HIDE_EPOCH_LOOKUPS) throw new ConvexError({ code: HIDE_LOOKUPS_SPENT, message: "Too many passes to check right now." });
    cachedEpoch = { id: doc._id, epoch: await epochOf(ctx, doc._id) };
    return cachedEpoch.epoch;
  };
  // Doomed: the pass existed at that deletion (and, by address, the address covers it).
  const doomedBy = async (doc: PassDoc, deletion: Deletion) => {
    if (deletion.row && !addressCovers(deletion.row, doc._creationTime)) return false;
    if (doc._creationTime >= deletion.at + ERASE_WINDOW_MS) return false;
    if (doc._creationTime < deletion.at - EPOCH_SAFE_MARGIN_MS) return true;
    return deletion.epoch > (await epochFor(doc));
  };
  return async (doc) => {
    const email = doc.userId === null ? normalizeProPassEmail(doc.email) : null;
    const deletions = doc.userId !== null ? byUser.get(doc.userId) : email ? byEmail.get(email) : undefined;
    for (const deletion of deletions ?? []) if (await doomedBy(doc, deletion)) return true;
    return false;
  };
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

  // Only addresses Clerk verified for the account (its ledger, frozen from now on) reach email
  // passes. An unverified stored address never does: it may be someone else's.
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
 * earlier erasure epoch than the job's, and for an address, created while the account verified it. Own and email-only passes are deleted; another account's
 * pass just loses the address. A pass given after the deletion is someone's new grant and stays.
 * False when the budget ran out.
 */
async function erasePassesFor(
  ctx: MutationCtx, key: { email: string; ledger: Doc<"accountVerifiedEmails"> } | { userId: string }, scope: JobScope, budget: Budget, counts: Counts,
): Promise<boolean> {
  // An address the account stopped verifying covers only passes created before it stopped, so the
  // range itself ends there and uncovered passes are never even read.
  const until = "ledger" in key && !key.ledger.current ? Math.min(scope.until, key.ledger.updatedAt + 1) : scope.until;
  for (;;) {
    const page = "email" in key
      ? await ctx.db.query("proPasses").withIndex("by_email", (q) => q.eq("email", key.email).lt("_creationTime", until)).take(ERASE_READ_PAGE)
      : await ctx.db.query("proPasses").withIndex("by_userId", (q) => q.eq("userId", key.userId).lt("_creationTime", until)).take(ERASE_READ_PAGE);
    let changed = false;
    for (const doc of page) {
      if (budget.left <= 0) return false;
      if ((await epochOf(ctx, doc._id)) >= scope.epoch) continue;
      if ("ledger" in key && !addressCovers(key.ledger, doc._creationTime)) continue;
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
        if (!(await erasePassesFor(ctx, { email: row.email, ledger: row }, scope, budget, counts))) break work;
        if (budget.left <= 0) break work;
        await ctx.db.delete(row._id);
        budget.left -= 1;
      }
      if (budget.left <= 0) break work;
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
