/**
 * Moving's side of the friend and tester Pro passes (assistwithlife design §13): who a pass gives
 * Pro to, ending every pass that gives one person Pro, and erasing passes with the account.
 *
 * There is no claim step. A pass gives Pro to an *active* Moving account when it is bound to that
 * account's id, or when it is an email-only pass for the account's stored email. Moving stores
 * only a Clerk-verified email on `users.email` (see `users.ensure` and the Clerk webhook), the same
 * address invitations are matched on. Pro is worked out on every read, so nothing is scheduled,
 * nothing is cached in the browser, and switching accounts can never carry Pro across.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { recordAuditEvent } from "./audit";
import { rememberProPassOperation } from "./usageLimits/pro-pass-convex";
import {
  findActiveProPass,
  isProPassActive,
  normalizeProPassEmail,
  revokeProPass,
  type ProPassRecord,
} from "./usageLimits/pro-passes";

type Reader = Pick<QueryCtx | MutationCtx, "db">;
type PassDoc = Doc<"proPasses">;
export type MovingProPass = ProPassRecord & { id: string; _id: Id<"proPasses"> };

/**
 * Most passes read per account id or per email in one lookup. The admin grant refuses once 50
 * passes match an email or account (PRO_PASS_GRANT_LOOKUP_LIMIT), and a grant extends an existing
 * pass instead of adding one, so a person never comes near this; it keeps every read bounded.
 */
export const PRO_PASS_PERSON_SCAN_LIMIT = 500;
/** Rows changed per erase batch, and batches per erase: 4,000 rows at most, far past any person. */
const ERASE_BATCH = 100;
const ERASE_ROUNDS = 40;
/** Moving accounts that can share one verified email (in practice one). */
const ACCOUNTS_PER_EMAIL = 10;

export const toMovingProPass = (doc: PassDoc): MovingProPass => ({ ...doc, id: String(doc._id) });

/** The active account that owns `id`, or null when it is missing, malformed, deleted or disabled. */
export async function activeAccount(ctx: Reader, id: string | null | undefined): Promise<Doc<"users"> | null> {
  const userId = typeof id === "string" ? ctx.db.normalizeId("users", id) : null;
  const user = userId ? await ctx.db.get(userId) : null;
  return user && user.status === "active" ? user : null;
}

/** Active accounts whose verified email is `email` (already normalized). */
export async function activeAccountsWithEmail(ctx: Reader, email: string): Promise<Doc<"users">[]> {
  const users = await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", email)).take(ACCOUNTS_PER_EMAIL);
  return users.filter((user) => user.status === "active" && normalizeProPassEmail(user.email) === email);
}

async function* passesBy(ctx: Reader, field: "userId" | "email", value: string) {
  const query = field === "userId"
    ? ctx.db.query("proPasses").withIndex("by_userId", (q) => q.eq("userId", value))
    : ctx.db.query("proPasses").withIndex("by_email", (q) => q.eq("email", value));
  let read = 0;
  for await (const doc of query.order("desc")) {
    yield doc;
    read += 1;
    if (read >= PRO_PASS_PERSON_SCAN_LIMIT) return;
  }
}

/**
 * The pass that gives this account Pro right now, or null. A deleted or disabled account never has
 * one. Stops at the first active pass, so a person with many ended passes costs only what it reads.
 */
export async function activeProPassForAccount(
  ctx: Reader, user: Doc<"users"> | null | undefined, now: number,
): Promise<MovingProPass | null> {
  if (!user || user.status !== "active") return null;
  const who = { userId: String(user._id), email: user.email ?? null, emailVerified: true };
  for await (const doc of passesBy(ctx, "userId", who.userId)) {
    const pass = toMovingProPass(doc);
    if (findActiveProPass([pass], who, now)) return pass;
  }
  const email = normalizeProPassEmail(user.email);
  if (!email) return null;
  for await (const doc of passesBy(ctx, "email", email)) {
    const pass = toMovingProPass(doc);
    if (findActiveProPass([pass], who, now)) return pass;
  }
  return null;
}

/** One admin receipt per pass change. It names the pass, never the person: no email, note or reason. */
export async function recordProPassAudit(
  ctx: MutationCtx,
  input: { actor: string; action: string; passId: string; operationId: string; after: Pick<ProPassRecord, "durationDays" | "expiresAt" | "revokedAt" | "userId"> },
) {
  await recordAuditEvent(ctx, {
    actorType: "user",
    actorUserId: ctx.db.normalizeId("users", input.actor) ?? undefined,
    category: "admin",
    action: `pro_pass.${input.action}`,
    objectTable: "proPasses",
    objectId: input.passId,
    metadata: {
      operationId: input.operationId,
      durationDays: input.after.durationDays,
      expiresAt: input.after.expiresAt,
      revoked: input.after.revokedAt !== null,
      bound: input.after.userId !== null,
    },
  });
}

/**
 * After an admin revokes `revoked`, end every other live pass that gives the same person Pro, in
 * the same transaction, so Revoke always ends Pro at once. The people are the account the pass is
 * bound to, or the active accounts with its email; their passes are the ones bound to them and the
 * email-only passes for their emails (and for the revoked pass's own email).
 */
export async function revokeSiblingProPasses(
  ctx: MutationCtx, revoked: PassDoc, input: { actor: string; operationId: string; now: number },
): Promise<number> {
  const accountIds = new Set<string>();
  const emails = new Set<string>();
  const passEmail = normalizeProPassEmail(revoked.email);
  if (passEmail) emails.add(passEmail);
  if (revoked.userId !== null) {
    accountIds.add(revoked.userId);
    const id = ctx.db.normalizeId("users", revoked.userId);
    const owner = id ? await ctx.db.get(id) : null;
    const ownerEmail = normalizeProPassEmail(owner?.email);
    if (ownerEmail) emails.add(ownerEmail);
  } else if (passEmail) {
    for (const user of await activeAccountsWithEmail(ctx, passEmail)) accountIds.add(String(user._id));
  }

  const candidates = new Map<string, PassDoc>();
  for (const id of accountIds) for await (const doc of passesBy(ctx, "userId", id)) candidates.set(String(doc._id), doc);
  for (const email of emails) for await (const doc of passesBy(ctx, "email", email)) candidates.set(String(doc._id), doc);

  let ended = 0;
  for (const [id, doc] of candidates) {
    if (id === String(revoked._id) || !isProPassActive(doc, input.now)) continue;
    const samePerson = doc.userId !== null
      ? accountIds.has(doc.userId)
      : emails.has(normalizeProPassEmail(doc.email) ?? "");
    if (!samePerson) continue;
    const after = revokeProPass(toMovingProPass(doc), input.now, null);
    const applied = Array.isArray(doc.appliedOperationIds) ? doc.appliedOperationIds : [];
    await ctx.db.patch(doc._id, {
      revokedAt: after.revokedAt,
      revokedReason: after.revokedReason ?? null,
      appliedOperationIds: rememberProPassOperation(applied, input.operationId),
    });
    await recordProPassAudit(ctx, { actor: input.actor, action: "revoke_linked", passId: id, operationId: input.operationId, after });
    ended += 1;
  }
  return ended;
}

/** Cut a deleted pass out of its admin receipts: they keep the action, not the link or details. */
async function unlinkReceipts(ctx: MutationCtx, passId: string) {
  for (let round = 0; round < ERASE_ROUNDS; round += 1) {
    const receipts = await ctx.db
      .query("auditLogs")
      .withIndex("by_object_time", (q) => q.eq("objectTable", "proPasses").eq("objectId", passId))
      .take(ERASE_BATCH);
    if (!receipts.length) return;
    for (const receipt of receipts) await ctx.db.patch(receipt._id, { objectId: undefined, metadata: undefined });
  }
}

/**
 * Account deletion: delete every pass bound to the account and every email-only pass for its
 * email, with their notes and revoke reasons, and unlink them from admin receipts. A pass that
 * another account holds but that still carries this email has the email removed. Run it before the
 * user row is anonymized, in the same transaction. Nothing is scheduled, so no job carries the
 * email. The anonymized account is disabled, and a disabled account never gets Pro from a pass, so
 * a grant that lands later cannot reach it either.
 */
export async function eraseProPassesForAccount(ctx: MutationCtx, user: Doc<"users">) {
  const accountId = String(user._id);
  const email = normalizeProPassEmail(user.email);
  let deleted = 0;
  let redacted = 0;
  for (let round = 0; round < ERASE_ROUNDS; round += 1) {
    const bound = await ctx.db.query("proPasses").withIndex("by_userId", (q) => q.eq("userId", accountId)).take(ERASE_BATCH);
    if (!bound.length) break;
    for (const doc of bound) {
      await unlinkReceipts(ctx, String(doc._id));
      await ctx.db.delete(doc._id);
      deleted += 1;
    }
  }
  if (email) {
    for (let round = 0; round < ERASE_ROUNDS; round += 1) {
      const byEmail = await ctx.db.query("proPasses").withIndex("by_email", (q) => q.eq("email", email)).take(ERASE_BATCH);
      if (!byEmail.length) break;
      for (const doc of byEmail) {
        if (doc.userId === null || doc.userId === accountId) {
          await unlinkReceipts(ctx, String(doc._id));
          await ctx.db.delete(doc._id);
          deleted += 1;
        } else {
          await ctx.db.patch(doc._id, { email: null });
          redacted += 1;
        }
      }
    }
  }
  return { deletedProPassCount: deleted, redactedProPassCount: redacted };
}
