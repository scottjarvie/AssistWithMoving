import { internalQuery, query } from "./_generated/server";
import { mcpError, mcpPrincipalValidator, requireMcpGrant } from "./lib/mcpGrantAccess";
import { requirePersonConnectionManagement } from "./lib/personConnectionManagement";
import { isClerkSubjectDeleted, isDeletedUser } from "./lib/proPassAccess";

function refuseInactiveAccount(): never {
  mcpError(
    "FORBIDDEN",
    "This Assist With Moving account is not active.",
    "Open Assist With Moving directly to check the account. Feedback can also go to support@assistwithlife.com.",
  );
}

/**
 * The database half of the `send_feedback` gate, read fresh on every call.
 *
 * The caller must hold an active grant with `moving.work.write` on an active
 * Moving account that was never deleted or erased. Feedback names no move, so
 * a grant limited to selected moves still qualifies (the explicit `null`).
 * The Clerk half — banned, locked or deleted upstream — runs in the action.
 */
export const verifySender = internalQuery({
  args: { principal: mcpPrincipalValidator },
  handler: async (ctx, { principal }) => {
    if (await isClerkSubjectDeleted(ctx, principal.subject)) refuseInactiveAccount();
    const { user } = await requireMcpGrant(ctx, principal, "moving.work.write", null);
    if (user.status !== "active" || user.clerkUserId !== principal.subject || await isDeletedUser(ctx, user)) {
      refuseInactiveAccount();
    }
    return { subject: user.clerkUserId };
  },
});

/**
 * Live account and erasure check for signed-in web feedback submissions.
 * Requires a native website session and refuses tombstoned, deleted or disabled accounts.
 */
export const webSenderStatus = query({
  args: {},
  handler: async (ctx): Promise<{ status: "active"; subject: string } | { status: "inactive" }> => {
    await requirePersonConnectionManagement(ctx);
    const identity = await ctx.auth.getUserIdentity();
    const subject = identity?.subject;
    if (!subject || !/^user_[A-Za-z0-9]+$/.test(subject)) return { status: "inactive" };
    if (await isClerkSubjectDeleted(ctx, subject)) return { status: "inactive" };
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerk_user_id", (q) => q.eq("clerkUserId", subject))
      .unique();
    if (user && (user.status !== "active" || await isDeletedUser(ctx, user))) {
      return { status: "inactive" };
    }
    return { status: "active", subject };
  },
});
