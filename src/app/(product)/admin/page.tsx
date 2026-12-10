import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { fetchQuery } from "convex/nextjs";

import { api } from "../../../../convex/_generated/api";
import { AdminDashboard } from "@/components/admin-dashboard";
import { localPublicAuthEnabled } from "@/lib/localLiveAuth";

export const metadata: Metadata = {
  title: "Admin",
};

/** Hosted /admin renders only for an active admin; everyone else gets a plain 404.
 * Local live/sandbox modes have no Clerk server session, so there the client
 * dashboard's own admin check (and every guarded Convex call) still applies. */
async function viewerIsAdmin(): Promise<boolean> {
  if (!process.env.NEXT_PUBLIC_CONVEX_URL) return false;
  try {
    const session = await auth();
    if (!session.isAuthenticated) return false;
    const token = session.sessionClaims?.aud === "convex"
      ? await session.getToken()
      : await session.getToken({ template: "convex" });
    if (!token) return false;
    return (await fetchQuery(api.admin.viewerIsAdmin, {}, { token })) === true;
  } catch {
    return false;
  }
}

export default async function AdminPage() {
  if (!localPublicAuthEnabled() && !(await viewerIsAdmin())) notFound();
  return <AdminDashboard />;
}
