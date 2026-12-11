import { isIP } from "node:net";

import {
  FEEDBACK_RATE_WINDOW_MS,
  FEEDBACK_SOURCE_LIMIT,
  feedbackRecord,
  readFeedbackBody,
  validateFeedbackPayload,
} from "@/components/feedbackKit/contract";
import { submitFeedbackToHub } from "../../convex/lib/feedbackKit/feedbackMcp";
import {
  FEEDBACK_PRODUCT_ID,
  FEEDBACK_ROUTE_KEYS,
  FEEDBACK_SUPPORT_EMAIL,
  FEEDBACK_UNAVAILABLE,
  feedbackHubOrigin,
  feedbackHubSecret,
} from "../../shared/feedback";
import {
  hasOAuthSessionMarkers,
  MOVING_LOCAL_LIVE_ORIGINS,
  MOVING_LOCAL_SANDBOX_ORIGINS,
  MOVING_WEBSITE_ORIGINS,
  websiteAuthorizedParty,
} from "../../shared/person-session";

/**
 * The same-origin proxy behind Moving's feedback forms.
 *
 * The browser sends only the person's message. Everything that says who sent
 * it, from which product, and through which channel is decided here, so a
 * forged field can never reach the hub. The hub secret stays on this server.
 */

export type FeedbackSender =
  | { kind: "anonymous" }
  | { kind: "person"; subject: string }
  | { kind: "inactive" }
  | { kind: "unavailable" };

export type FeedbackAuthSession = {
  isAuthenticated: boolean;
  userId?: string | null;
  sessionId?: string | null;
  sessionStatus?: string | null;
  sessionClaims?: Record<string, unknown> | null;
  getToken?: (options?: { template?: string }) => Promise<string | null>;
};

export type ResolveWebFeedbackSenderDeps = {
  getSession: () => Promise<FeedbackAuthSession>;
  checkMovingAccount: (token: string) => Promise<{ status: "active"; subject: string } | { status: "inactive" }>;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
  localPublicAuth?: boolean;
};

const CLERK_VERIFY_TIMEOUT_MS = 3_500;
const WEBSITE_ALLOWED_ORIGINS = [
  ...MOVING_WEBSITE_ORIGINS,
  ...MOVING_LOCAL_LIVE_ORIGINS,
  ...MOVING_LOCAL_SANDBOX_ORIGINS,
];

async function liveClerkUserAndSession(
  subject: string,
  sessionId: string,
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch,
): Promise<"active" | "inactive" | "unavailable"> {
  const secret = env.CLERK_SECRET_KEY?.trim();
  if (!secret || !/^user_[A-Za-z0-9]+$/.test(subject) || !/^sess_[A-Za-z0-9]+$/.test(sessionId)) {
    return "unavailable";
  }
  const headers = { Authorization: `Bearer ${secret}` };
  try {
    const [userRes, sessionRes] = await Promise.all([
      fetchImpl(`https://api.clerk.com/v1/users/${encodeURIComponent(subject)}`, {
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(CLERK_VERIFY_TIMEOUT_MS),
      }),
      fetchImpl(`https://api.clerk.com/v1/sessions/${encodeURIComponent(sessionId)}`, {
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(CLERK_VERIFY_TIMEOUT_MS),
      }),
    ]);
    if (userRes.status === 404 || sessionRes.status === 404) return "inactive";
    if (!userRes.ok || !sessionRes.ok) return "unavailable";
    const user = (await userRes.json()) as { id?: unknown; banned?: unknown; locked?: unknown; deleted?: unknown; erased?: unknown };
    const session = (await sessionRes.json()) as { id?: unknown; user_id?: unknown; status?: unknown };
    if (user?.id !== subject || session?.id !== sessionId) return "unavailable";
    if (user.banned !== false || user.locked !== false || user.deleted || user.erased) return "inactive";
    if (session.user_id !== subject || session.status !== "active") return "inactive";
    return "active";
  } catch {
    return "unavailable";
  }
}

/**
 * Resolves the web feedback sender fail-closed:
 * - Unconfigured Clerk or local public-auth mode returns unavailable (503).
 * - Signed-out visitors send anonymously.
 * - Pending sessions and signed-in sessions must pass native website-session
 *   proof (strict Clerk IDs, active status, non-pending, non-OAuth, allowed
 *   azp), live Clerk user + session verification, and live Moving account and
 *   erasure verification before a Clerk user id is attached.
 */
export async function resolveWebFeedbackSender(deps: ResolveWebFeedbackSenderDeps): Promise<FeedbackSender> {
  const env = deps.env ?? process.env;
  if (!env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY || deps.localPublicAuth) return { kind: "unavailable" };
  try {
    const session = await deps.getSession();
    // Clerk JWTs omit `sts` (`sessionStatus: null`) on instances that have not
    // opted into session tasks; any present non-active status or pending claim
    // fails closed before the signed-out fallback, and liveClerkUserAndSession()
    // below always enforces live `status === "active"`.
    if (
      (session.sessionStatus != null && session.sessionStatus !== "active")
      || session.sessionClaims?.sts === "pending"
    ) {
      return { kind: "inactive" };
    }
    if (!session.isAuthenticated) return { kind: "anonymous" };
    if (
      !session.userId || !/^user_[A-Za-z0-9]+$/.test(session.userId)
      || !session.sessionId || !/^sess_[A-Za-z0-9]+$/.test(session.sessionId)
      || !session.sessionClaims
      || hasOAuthSessionMarkers(session.sessionClaims)
      || !websiteAuthorizedParty(session.sessionClaims.azp, WEBSITE_ALLOWED_ORIGINS)
    ) {
      return { kind: "inactive" };
    }

    const clerkState = await liveClerkUserAndSession(
      session.userId,
      session.sessionId,
      env,
      deps.fetchImpl ?? fetch,
    );
    if (clerkState === "inactive") return { kind: "inactive" };
    if (clerkState === "unavailable") return { kind: "unavailable" };

    if (!env.NEXT_PUBLIC_CONVEX_URL || !session.getToken) return { kind: "unavailable" };
    const token = session.sessionClaims.aud === "convex"
      ? await session.getToken()
      : await session.getToken({ template: "convex" });
    if (!token) return { kind: "unavailable" };

    const account = await deps.checkMovingAccount(token);
    if (account.status === "inactive") return { kind: "inactive" };
    if (account.status !== "active" || account.subject !== session.userId) return { kind: "unavailable" };
    return { kind: "person", subject: account.subject };
  } catch {
    return { kind: "unavailable" };
  }
}

export type FeedbackProxyDeps = {
  /** Resolves the signed-in person from the verified server session only. */
  resolveSender: () => Promise<FeedbackSender>;
  env?: Record<string, string | undefined>;
  submit?: typeof submitFeedbackToHub;
  limiter?: FeedbackRateLimiter;
};

const RATE_LIMITED = "Please wait before sending more feedback.";
const MAX_TRACKED_SOURCES = 4096;

/**
 * A per-instance budget keyed by the ingress source. Only Vercel's own
 * `x-vercel-forwarded-for`, which its edge overwrites, is trusted; every other
 * host shares one bucket, because a forwarded-for header there is just
 * something the caller typed. The hub keeps its own durable limit as well.
 */
export class FeedbackRateLimiter {
  private window = -1;
  private readonly attempts = new Map<string, number>();

  constructor(
    private readonly limit = FEEDBACK_SOURCE_LIMIT,
    private readonly windowMs = FEEDBACK_RATE_WINDOW_MS,
  ) {}

  take(source: string, now = Date.now()) {
    const window = Math.floor(now / this.windowMs);
    if (window !== this.window) {
      this.attempts.clear();
      this.window = window;
    }
    const count = this.attempts.get(source) ?? 0;
    if (count >= this.limit) return false;
    if (count === 0 && this.attempts.size >= MAX_TRACKED_SOURCES) return false;
    this.attempts.set(source, count + 1);
    return true;
  }
}

export function trustedIngressSource(request: Request, env: Record<string, string | undefined> = process.env) {
  if (env.VERCEL !== "1") return "unknown";
  const forwarded = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  return forwarded && isIP(forwarded) ? forwarded : "unknown";
}

const defaultLimiter = new FeedbackRateLimiter();

function reply(body: Record<string, unknown>, status: number) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

const unavailable = () => reply({ message: FEEDBACK_UNAVAILABLE }, 503);

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  return origin !== null && origin === new URL(request.url).origin && (site === null || site === "same-origin");
}

export async function handleFeedbackPost(request: Request, deps: FeedbackProxyDeps): Promise<Response> {
  const env = deps.env ?? process.env;
  if (!sameOrigin(request)) {
    return reply({ message: "Send feedback from the Assist With Moving feedback form." }, 403);
  }
  if (request.headers.has("authorization")) {
    return reply(
      { message: `Use the website feedback form or the MCP send_feedback tool. Feedback can also go to ${FEEDBACK_SUPPORT_EMAIL}.` },
      403,
    );
  }
  const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType !== "application/json") {
    return reply({ message: "Use the feedback form to send a message." }, 415);
  }

  let input: Record<string, unknown> | null;
  try {
    input = feedbackRecord(JSON.parse(await readFeedbackBody(request)));
  } catch (error) {
    return error instanceof RangeError
      ? reply({ message: "That feedback is too large to send." }, 413)
      : reply({ message: "The feedback could not be read." }, 400);
  }

  // Copy only the person's own fields. Sender, product and channel are never
  // taken from the browser, and an unknown page key falls back to "feedback".
  const routeKey = FEEDBACK_ROUTE_KEYS.find((key) => key === input?.sourceRouteKey) ?? "feedback";
  const payload = validateFeedbackPayload({
    kind: input?.kind,
    message: input?.message,
    replyEmail: input?.replyEmail,
    website: input?.website,
    submissionId: input?.submissionId,
    sourceRouteKey: routeKey,
    sourceProductId: FEEDBACK_PRODUCT_ID,
    submissionChannel: "web",
  });
  if (!payload) return reply({ message: "Check the category, message, and reply email." }, 400);

  // Honeypot: look successful, send nothing.
  if (payload.website) return reply({ ticketNumber: "Received" }, 201);

  if (!(deps.limiter ?? defaultLimiter).take(trustedIngressSource(request, env))) {
    return reply({ message: RATE_LIMITED }, 429);
  }

  const secret = feedbackHubSecret(env);
  const hubOrigin = feedbackHubOrigin(env);
  if (!secret || !hubOrigin) return unavailable();

  let sender: FeedbackSender;
  try {
    sender = await deps.resolveSender();
  } catch {
    sender = { kind: "unavailable" };
  }
  if (sender.kind === "inactive") {
    return reply({ message: `This Assist With Moving account is not active. Send feedback to ${FEEDBACK_SUPPORT_EMAIL}.` }, 403);
  }
  if (sender.kind === "unavailable") return unavailable();

  try {
    const receipt = await (deps.submit ?? submitFeedbackToHub)(
      { ...payload, ...(sender.kind === "person" ? { sender: { provider: "clerk", subject: sender.subject } } : {}) },
      secret,
      hubOrigin,
    );
    return reply({ ticketNumber: receipt.ticketNumber }, 201);
  } catch (error) {
    if (error instanceof Error && error.message === RATE_LIMITED) return reply({ message: RATE_LIMITED }, 429);
    return unavailable();
  }
}
