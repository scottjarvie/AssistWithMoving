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
  FEEDBACK_UNAVAILABLE,
  feedbackHubOrigin,
  feedbackHubSecret,
} from "../../shared/feedback";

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
  | { kind: "unavailable" };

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
