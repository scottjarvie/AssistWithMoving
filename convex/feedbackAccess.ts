import { internalQuery } from "./_generated/server";
import { mcpError, mcpPrincipalValidator, requireMcpGrant } from "./lib/mcpGrantAccess";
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
