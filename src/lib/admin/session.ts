import { auth } from "@clerk/nextjs/server";
import { hasOAuthSessionMarkers } from "../../../shared/person-session";
import { localPublicAuthEnabled } from "@/lib/localLiveAuth";

export async function getAdminSessionToken() {
  if (!process.env.NEXT_PUBLIC_CONVEX_URL || !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
      || localPublicAuthEnabled()) return null;
  try {
    const session = await auth({ acceptsToken: "session_token" });
    if (!session.isAuthenticated || !session.sessionId?.startsWith("sess_")
        || !session.sessionClaims || hasOAuthSessionMarkers(session.sessionClaims)) return null;
    return session.sessionClaims.aud === "convex"
      ? await session.getToken()
      : await session.getToken({ template: "convex" });
  } catch {
    return null;
  }
}
