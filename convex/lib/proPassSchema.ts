/**
 * Moving's tables around the shared friend and tester Pro pass kit. All additive: seven new tables
 * and two extra indexes on the kit's new `proPasses` table. None of them holds payment data.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";
import { proPassesTable } from "./usageLimits/proPassConvex";

/**
 * The kit's table plus two live-pass indexes, so the Pro check jumps straight to an unrevoked pass
 * that has not ended (`revokedAt: null`, `expiresAt > now`) however many ended passes a person has.
 */
export const movingProPassesTable = proPassesTable
  .index("by_userId_live", ["userId", "revokedAt", "expiresAt"])
  .index("by_email_live", ["email", "userId", "revokedAt", "expiresAt"]);

export const proPassSupportTables = {
  /**
   * Every applied admin operation, as a one-way digest of its operation id (never the id itself),
   * with the pass it changed. Erasure keeps the digest and clears the pass, so a retried or replayed
   * operation for an erased person is refused instead of creating Pro again.
   */
  proPassOperations: defineTable({
    digest: v.string(),
    passId: v.union(v.id("proPasses"), v.null()),
    retiredAt: v.union(v.number(), v.null()),
    createdAt: v.number(),
    /**
     * A one-way digest of the request the operation id was first used for. A retry must send the
     * same request; the same id with a different request is refused, never applied or replayed.
     */
    fingerprint: v.optional(v.string()),
    /**
     * What the first request did, so a retry reports it (a retried grant still says "created").
     * `unchanged`: it succeeded without changing anything (revoking an ended pass); the id is still used.
     */
    action: v.optional(v.union(v.literal("create"), v.literal("extend"), v.literal("regrant"), v.literal("revoke"), v.literal("unchanged"))),
  })
    .index("by_digest", ["digest"])
    .index("by_passId", ["passId"]),

  /**
   * An account that was deleted. `subjectDigest` is a one-way digest of the Clerk user id (Clerk
   * deletion arrives even before Moving has a user row); `userId` is set for a Moving account.
   * A deleted account never gets Pro from a pass, and a late Clerk webhook cannot bring it back.
   */
  accountDeletionTombstones: defineTable({
    subjectDigest: v.optional(v.string()),
    userId: v.optional(v.id("users")),
    source: v.union(v.literal("clerk"), v.literal("moving")),
    deletedAt: v.number(),
  })
    .index("by_subject", ["subjectDigest"])
    .index("by_user", ["userId"]),

  /**
   * Addresses Clerk has positively verified for an account. Only these match or bind an email
   * pass. `current` is false once Clerk no longer lists the address (`updatedAt` is then when it
   * stopped); the row stays until the account is erased, so erasure reaches the email passes of
   * every address the account verified, and only those created while it held the address.
   */
  accountVerifiedEmails: defineTable({
    userId: v.id("users"),
    email: v.string(),
    current: v.boolean(),
    source: v.union(v.literal("clerk_webhook"), v.literal("clerk_api"), v.literal("session")),
    verifiedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId", "email"])
    .index("by_email", ["email", "current"])
    .index("by_user_current", ["userId", "current", "email"]),

  /**
   * The Clerk `updated_at` of the newest verified-address snapshot applied for an account. A
   * webhook snapshot older than it is ignored, so a delayed update can never bring back an address
   * Clerk has since removed. Erased with the account.
   */
  accountVerifiedEmailSyncs: defineTable({
    userId: v.id("users"),
    sourceUpdatedAt: v.number(),
    /** When Clerk's set was last read, applied or not, so the app knows when to read it again. */
    checkedAt: v.optional(v.number()),
  }).index("by_user", ["userId"]),

  /**
   * One erasure of a deleted account's passes, run in small steps after the deletion commits.
   * Scheduled steps carry only this row's id; the addresses live here and are cleared when done.
   */
  proPassErasureJobs: defineTable({
    userId: v.union(v.id("users"), v.null()),
    /** Unused (always empty): erasure reaches addresses only through the verified ledger. */
    emails: v.array(v.string()),
    status: v.union(v.literal("pending"), v.literal("done")),
    deletedPassCount: v.number(),
    redactedPassCount: v.number(),
    /** Where the scrub of the account's Clerk receipts got to, and whether it finished. */
    receiptCursor: v.optional(v.union(v.string(), v.null())),
    receiptsScrubbed: v.optional(v.boolean()),
    /**
     * The erasure epoch this deletion opened. Only passes recorded under an earlier epoch (or
     * none: they predate epochs) existed when the account was deleted, so only they are erased.
     */
    epoch: v.optional(v.number()),
    /**
     * The deleted person's raw Clerk id, kept only while their organization memberships are swept
     * (they are found by it) and cleared before the job is done. Never passed to the scheduler.
     */
    clerkSubject: v.optional(v.union(v.string(), v.null())),
    /** Where the scrub of the current membership's receipts got to. */
    membershipReceiptCursor: v.optional(v.union(v.string(), v.null())),
    createdAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.union(v.number(), v.null()),
  })
    .index("by_status", ["status", "createdAt"])
    .index("by_user", ["userId", "status"]),

  /**
   * A transaction-ordered clock for erasure: one row, bumped by every account deletion. A grant
   * reads it (so it is ordered against every deletion) and records the value it saw for its new
   * pass, so erasure never mistakes a later grant for a pass that existed at deletion.
   */
  proPassErasureClock: defineTable({ epoch: v.number() }),
  proPassEpochs: defineTable({ passId: v.id("proPasses"), epoch: v.number() }).index("by_passId", ["passId"]),
};
