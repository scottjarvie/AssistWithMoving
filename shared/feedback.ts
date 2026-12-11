// Moving's side of the shared Assist With Feedback Kit: the values both the
// web proxy (`src/app/api/feedback`) and the MCP `send_feedback` tool use.
// The kit itself lives in `src/components/feedbackKit` and
// `convex/lib/feedbackKit`; those copies are synced from Assist With Life and
// must not be edited here.

/** Moving's registered product id in the Life feedback hub. Never browser-supplied. */
export const FEEDBACK_PRODUCT_ID = "assist-with-moving" as const;

/** The shared Assist With Life support address shown wherever a form can fail. */
export const FEEDBACK_SUPPORT_EMAIL = "support@assistwithlife.com";

/** The Life hub that verifies signed submissions. */
export const DEFAULT_FEEDBACK_HUB_ORIGIN = "https://assistwithlife.com";

/** Coarse page keys the web form may report. Never a record id, path or query. */
export const FEEDBACK_ROUTE_KEYS = ["feedback", "support", "account-menu"] as const;
export type FeedbackRouteKey = (typeof FEEDBACK_ROUTE_KEYS)[number];

/** The one message a person or an AI sees when feedback cannot be delivered. */
export const FEEDBACK_UNAVAILABLE =
  `Feedback is temporarily unavailable. Please email ${FEEDBACK_SUPPORT_EMAIL}.`;

/** The kit's minimum length for the shared HMAC secret. */
export const FEEDBACK_SECRET_MIN_LENGTH = 32;

/** The configured shared secret, or null when it is absent or too short. */
export function feedbackHubSecret(env: Record<string, string | undefined> = process.env) {
  const secret = env.FEEDBACK_HUB_SHARED_SECRET;
  return secret && secret.length >= FEEDBACK_SECRET_MIN_LENGTH ? secret : null;
}

/**
 * The hub origin. An override must be a bare HTTPS origin (or plain-HTTP
 * localhost for a local mock hub); anything else is treated as unconfigured so
 * a typo can never send signed feedback somewhere unexpected.
 */
export function feedbackHubOrigin(env: Record<string, string | undefined> = process.env) {
  const raw = env.FEEDBACK_HUB_URL?.trim();
  if (!raw) return DEFAULT_FEEDBACK_HUB_ORIGIN;
  try {
    const url = new URL(raw);
    const local = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if ((url.protocol !== "https:" && !local) || url.username || url.password || url.search || url.hash) return null;
    if (url.pathname !== "/" && url.pathname !== "/api/feedback") return null;
    return url.origin;
  } catch {
    return null;
  }
}
