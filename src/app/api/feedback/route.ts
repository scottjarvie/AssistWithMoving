import { auth } from "@clerk/nextjs/server";
import { fetchQuery } from "convex/nextjs";

import { handleFeedbackPost, resolveWebFeedbackSender, type FeedbackAuthSession } from "@/lib/feedback-proxy";
import { localPublicAuthEnabled } from "@/lib/localLiveAuth";
import { api } from "../../../../convex/_generated/api";

// The sender is read from the verified Clerk website session on this server,
// checked live against Clerk and Moving's account/erasure state, and never
// taken from the request body.
function resolveSender() {
  return resolveWebFeedbackSender({
    localPublicAuth: localPublicAuthEnabled(),
    getSession: () => auth({ acceptsToken: "session_token", treatPendingAsSignedOut: false }) as Promise<FeedbackAuthSession>,
    checkMovingAccount: (token) => fetchQuery(api.feedbackAccess.webSenderStatus, {}, { token }),
  });
}

export function POST(request: Request) {
  return handleFeedbackPost(request, { resolveSender });
}
