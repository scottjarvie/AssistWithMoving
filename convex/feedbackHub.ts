"use node";

import { ConvexError, v } from "convex/values";

import {
  FEEDBACK_PRODUCT_ID,
  FEEDBACK_SUPPORT_EMAIL,
  FEEDBACK_UNAVAILABLE,
  feedbackHubOrigin,
  feedbackHubSecret,
} from "../shared/feedback";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { sendFeedbackFromMcp, validateSendFeedback } from "./lib/feedbackKit/feedbackMcp";
import { MCP_ERROR_MARKER, mcpError, mcpPrincipalValidator } from "./lib/mcpGrantAccess";

const CLERK_TIMEOUT_MS = 3_500;
const RATE_LIMITED = "Please wait before sending more feedback.";

function feedbackUnavailable(): never {
  mcpError("feedback_unavailable", FEEDBACK_UNAVAILABLE, `Give the person ${FEEDBACK_SUPPORT_EMAIL} so they can send it by email.`);
}

function isRefusal(error: unknown) {
  return error instanceof ConvexError && String(error.data).includes(MCP_ERROR_MARKER);
}

/**
 * Clerk's live view of the account. Fails closed: no secret, a timeout, an
 * error status or an unexpected body all count as unavailable, never active.
 */
export async function liveClerkAccount(subject: string, env: Record<string, string | undefined> = process.env) {
  const secret = env.CLERK_SECRET_KEY;
  if (!secret || !/^user_[A-Za-z0-9]+$/.test(subject)) return "unavailable" as const;
  try {
    const response = await fetch(`https://api.clerk.com/v1/users/${encodeURIComponent(subject)}`, {
      headers: { Authorization: `Bearer ${secret}` },
      redirect: "error",
      signal: AbortSignal.timeout(CLERK_TIMEOUT_MS),
    });
    if (response.status === 404) return "inactive" as const;
    if (!response.ok) return "unavailable" as const;
    const user = (await response.json()) as { id?: unknown; banned?: unknown; locked?: unknown; deleted?: unknown; erased?: unknown };
    if (user?.id !== subject) return "unavailable" as const;
    return user.banned === false && user.locked === false && !user.deleted && !user.erased
      ? "active" as const
      : "inactive" as const;
  } catch {
    return "unavailable" as const;
  }
}

/**
 * The only way `send_feedback` reaches the Life hub. The transport passes the
 * verified OAuth principal; the sender, product, channel and route key are set
 * here, so nothing an AI sends can change who the feedback is from.
 */
export const submitFromMcp = internalAction({
  args: {
    principal: mcpPrincipalValidator,
    kind: v.string(),
    message: v.string(),
    replyEmail: v.optional(v.string()),
  },
  handler: async (ctx, { principal, ...input }): Promise<{ ticketNumber: string }> => {
    const message = validateSendFeedback(input);
    if (!message) {
      mcpError(
        "INVALID_INPUT",
        "Provide a feedback category and a message of up to 2,500 characters. A reply email is optional and must be valid.",
        "Ask the person to correct the feedback, then send it once.",
      );
    }

    let subject: string;
    try {
      ({ subject } = await ctx.runQuery(internal.feedbackAccess.verifySender, { principal }));
    } catch (error) {
      if (isRefusal(error)) throw error;
      feedbackUnavailable();
    }

    const live = await liveClerkAccount(subject);
    if (live === "inactive") {
      mcpError(
        "FORBIDDEN",
        "This Assist With Moving account is not active.",
        `Open Assist With Moving directly to check the account. Feedback can also go to ${FEEDBACK_SUPPORT_EMAIL}.`,
      );
    }
    if (live === "unavailable") feedbackUnavailable();

    const secret = feedbackHubSecret();
    const hubOrigin = feedbackHubOrigin();
    if (!secret || !hubOrigin) feedbackUnavailable();

    try {
      return await sendFeedbackFromMcp(
        message,
        { sourceProductId: FEEDBACK_PRODUCT_ID, sender: { provider: "clerk", subject } },
        secret,
        hubOrigin,
      );
    } catch (error) {
      if (error instanceof Error && error.message === RATE_LIMITED) {
        mcpError("feedback_rate_limited", RATE_LIMITED, `Try again later, or give the person ${FEEDBACK_SUPPORT_EMAIL}.`);
      }
      feedbackUnavailable();
    }
  },
});
