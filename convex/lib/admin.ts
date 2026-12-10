import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { AuthorizationError, requireCurrentUser } from "./auth";
import { verifyAdminProof } from "./adminProof";
import { requirePersonConnectionManagement } from "./personConnectionManagement";
import { isAccountDeleted, isClerkSubjectDeleted } from "./proPassAccess";
import { recordAuditEvent } from "./audit";

export function parseAdminEmails(value?: string) {
  return new Set(
    (value ?? "")
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function isConfiguredAdminEmail(
  email: string | undefined,
  configured = process.env.ADMIN_EMAILS
) {
  if (!email) {
    return false;
  }

  return parseAdminEmails(configured).has(email.trim().toLowerCase());
}

export function appRoleForEmail(
  email: string | undefined,
  existingRole?: Doc<"users">["appRole"]
): Doc<"users">["appRole"] {
  if (existingRole === "admin" || isConfiguredAdminEmail(email)) {
    return "admin";
  }

  return "member";
}

export async function requireAppAdmin(ctx: QueryCtx | MutationCtx, proof?: string) {
  await requirePersonConnectionManagement(ctx);
  const identity = await ctx.auth.getUserIdentity();
  if (!identity || !await verifyAdminProof(identity.subject, identity.sid, proof)) {
    throw new AuthorizationError("Not available");
  }
  const user = await requireCurrentUser(ctx);
  if (user.status !== "active" || await isAccountDeleted(ctx, user._id) || await isClerkSubjectDeleted(ctx, identity.subject)) {
    throw new AuthorizationError("Not available");
  }
  return user;
}

export async function recordAdminAccess(
  ctx: MutationCtx,
  user: Doc<"users">,
  action: string,
  metadata?: Record<string, unknown>,
  object?: { table: string; id: string }
) {
  return await recordAuditEvent(ctx, {
    actorType: "user",
    actorUserId: user._id,
    category: "admin",
    action,
    objectTable: object?.table,
    objectId: object?.id,
    metadata,
  });
}
