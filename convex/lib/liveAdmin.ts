import { ConvexError } from "convex/values";

import type { ActionCtx } from "../_generated/server";
import { createAdminGuard } from "./adminCommandCenter/convexGuard";
import { isConfiguredAdminEmail } from "./admin";
import { requirePersonConnectionManagement } from "./personConnectionManagement";

type ClerkAdminUser = {
  id: string;
  banned: boolean;
  locked: boolean;
  deleted?: boolean;
  erased?: boolean;
  public_metadata?: { role?: unknown };
  private_metadata?: { role?: unknown };
  primary_email_address_id?: string;
  email_addresses?: Array<{ id?: string; email_address: string; verification?: { status?: string } }>;
};

export function permitsLiveAdmin(user: ClerkAdminUser, claimedRole?: unknown) {
  const roles = [user.public_metadata?.role, user.private_metadata?.role];
  return user.banned === false && user.locked === false && !user.deleted && !user.erased
    && roles.every((role) => role === undefined || role === "admin" || role === "operator")
    && (roles.some((role) => role !== undefined) || claimedRole === undefined)
    && (user.email_addresses ?? []).some((address) => address.verification?.status === "verified"
      && isConfiguredAdminEmail(address.email_address));
}

type LiveAdmin = { subject: string; sessionId: string; primaryEmail?: string };

export const { requireAdmin } = createAdminGuard<Pick<ActionCtx, "auth">, LiveAdmin>({
  resolveAdmin: async (ctx) => {
    await requirePersonConnectionManagement(ctx);
    const identity = await ctx.auth.getUserIdentity();
    const issuer = (process.env.CLERK_JWT_ISSUER_DOMAIN ?? process.env.CLERK_FRONTEND_API_URL)?.replace(/\/+$/, "");
    const secret = process.env.CLERK_SECRET_KEY;
    if (!identity || !issuer || identity.issuer.replace(/\/+$/, "") !== issuer || !secret
      || !identity.subject.startsWith("user_") || typeof identity.sid !== "string") return false;

    const request = (path: string) => fetch(`https://api.clerk.com/v1/${path}`, {
      headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(3500),
    });
    const [userResponse, sessionResponse] = await Promise.all([
      request(`users/${encodeURIComponent(identity.subject)}`),
      request(`sessions/${encodeURIComponent(identity.sid)}`),
    ]);
    if (!userResponse.ok || !sessionResponse.ok) return false;
    const [clerkUser, session] = await Promise.all([
      userResponse.json() as Promise<ClerkAdminUser>,
      sessionResponse.json() as Promise<{ id: string; user_id: string; status: string }>,
    ]);
    if (clerkUser.id !== identity.subject || !permitsLiveAdmin(clerkUser, identity.role)
        || session.id !== identity.sid || session.user_id !== identity.subject || session.status !== "active") return false;
    const primaryEmail = clerkUser.primary_email_address_id
      ? clerkUser.email_addresses?.find((address) => address.id === clerkUser.primary_email_address_id
        && address.verification?.status === "verified")?.email_address
      : undefined;
    return { isAdmin: true, admin: { subject: identity.subject, sessionId: identity.sid, primaryEmail } };
  },
  forbidden: () => adminForbidden(),
});

export function adminForbidden() {
  return new ConvexError({ code: "ADMIN_FORBIDDEN", message: "Not available" });
}
