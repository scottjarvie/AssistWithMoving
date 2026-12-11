import { auth } from "@clerk/nextjs/server";

import { handleFeedbackPost, type FeedbackSender } from "@/lib/feedback-proxy";
import { localPublicAuthEnabled } from "@/lib/localLiveAuth";
import { hasOAuthSessionMarkers } from "../../../../shared/person-session";

// The sender is read from the verified Clerk website session on this server,
// never from the request body. An AI's OAuth token is not a person session.
async function resolveSender(): Promise<FeedbackSender> {
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY || localPublicAuthEnabled()) return { kind: "anonymous" };
  try {
    const session = await auth({ acceptsToken: "session_token" });
    if (!session.isAuthenticated || !session.userId?.startsWith("user_") || !session.sessionId?.startsWith("sess_")
        || !session.sessionClaims || hasOAuthSessionMarkers(session.sessionClaims)) {
      return { kind: "anonymous" };
    }
    return { kind: "person", subject: session.userId };
  } catch {
    return { kind: "unavailable" };
  }
}

export function POST(request: Request) {
  return handleFeedbackPost(request, { resolveSender });
}
