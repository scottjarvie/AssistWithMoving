import { NextRequest, type NextFetchEvent } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const { mockClerkAuth, mockFetchQuery } = vi.hoisted(() => ({
  mockClerkAuth: vi.fn(),
  mockFetchQuery: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@clerk/nextjs/server")>();
  return { ...actual, auth: mockClerkAuth };
});
vi.mock("convex/nextjs", () => ({ fetchQuery: mockFetchQuery }));

import { POST as routePost } from "../../src/app/api/feedback/route";
import proxy from "../../src/proxy";
import { FEEDBACK_MAX_BYTES, verifyFeedbackSignature } from "../../src/components/feedbackKit/contract";
import {
  FeedbackRateLimiter,
  handleFeedbackPost,
  resolveWebFeedbackSender,
  trustedIngressSource,
  type FeedbackAuthSession,
} from "../../src/lib/feedback-proxy";
import { FEEDBACK_SUPPORT_EMAIL, feedbackHubOrigin, feedbackHubSecret } from "../../shared/feedback";

const ORIGIN = "https://movingmanifest.com";
const SECRET = "s".repeat(32);
const ENV = { FEEDBACK_HUB_SHARED_SECRET: SECRET };
const MESSAGE = { kind: "bug", message: "The packing list jumps when I scroll.", submissionId: "6f1c2b3a-4d5e-4f60-8a71-92b3c4d5e6f7" };

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}/api/feedback`, {
    method: "POST",
    headers: { origin: ORIGIN, "sec-fetch-site": "same-origin", "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function captureHub(status = 201, body: unknown = { ticketNumber: "AWL-1042" }) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: URL | string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return Response.json(body, { status });
  }));
  return calls;
}

const anonymous = async () => ({ kind: "anonymous" as const });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  mockClerkAuth.mockReset();
  mockFetchQuery.mockReset();
});

describe("/api/feedback proxy", () => {
  it("refuses cross-site, missing-origin and cross-site fetch-metadata requests before reading the body", async () => {
    const resolveSender = vi.fn(anonymous);
    const cases = [
      post(MESSAGE, { origin: "https://evil.example" }),
      post(MESSAGE, { "sec-fetch-site": "cross-site" }),
      post(MESSAGE, { "sec-fetch-site": "same-site" }),
      new Request(`${ORIGIN}/api/feedback`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
    ];
    for (const request of cases) {
      const response = await handleFeedbackPost(request, { resolveSender, env: ENV, limiter: new FeedbackRateLimiter() });
      expect(response.status).toBe(403);
    }
    expect(resolveSender).not.toHaveBeenCalled();
  });

  it("accepts only application/json", async () => {
    const response = await handleFeedbackPost(post("kind=bug", { "content-type": "application/x-www-form-urlencoded" }), {
      resolveSender: anonymous, env: ENV, limiter: new FeedbackRateLimiter(),
    });
    expect(response.status).toBe(415);
  });

  it("caps the body at 20 KiB even when no content-length is declared", async () => {
    const big = JSON.stringify({ ...MESSAGE, message: "x".repeat(FEEDBACK_MAX_BYTES + 10) });
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(big));
        controller.close();
      },
    });
    const request = new Request(`${ORIGIN}/api/feedback`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(request.headers.get("content-length")).toBeNull();
    const response = await handleFeedbackPost(request, { resolveSender: anonymous, env: ENV, limiter: new FeedbackRateLimiter() });
    expect(response.status).toBe(413);
    const declared = await handleFeedbackPost(post(big), { resolveSender: anonymous, env: ENV, limiter: new FeedbackRateLimiter() });
    expect(declared.status).toBe(413);
  });

  it("rejects malformed JSON and invalid messages", async () => {
    const limiter = new FeedbackRateLimiter();
    expect((await handleFeedbackPost(post("{not json"), { resolveSender: anonymous, env: ENV, limiter })).status).toBe(400);
    expect((await handleFeedbackPost(post({ ...MESSAGE, kind: "rant" }), { resolveSender: anonymous, env: ENV, limiter })).status).toBe(400);
    expect((await handleFeedbackPost(post({ ...MESSAGE, message: "" }), { resolveSender: anonymous, env: ENV, limiter })).status).toBe(400);
  });

  it("treats a filled honeypot as a silent success and sends nothing", async () => {
    const hub = captureHub();
    const response = await handleFeedbackPost(post({ ...MESSAGE, website: "https://spam.example" }), {
      resolveSender: anonymous, env: ENV, limiter: new FeedbackRateLimiter(),
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ ticketNumber: "Received" });
    expect(hub).toHaveLength(0);
  });

  it("signs the hub request, hardcodes product and channel, and drops forged identity fields", async () => {
    const hub = captureHub();
    const response = await handleFeedbackPost(post({
      ...MESSAGE,
      replyEmail: "me@example.com",
      sourceRouteKey: "support",
      sourceProductId: "assist-with-finances",
      submissionChannel: "mcp",
      sender: { provider: "clerk", subject: "user_forged" },
      displayName: "Forged",
    }), { resolveSender: async () => ({ kind: "person", subject: "user_real" }), env: ENV, limiter: new FeedbackRateLimiter() });

    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ticketNumber: "AWL-1042" });
    expect(hub).toHaveLength(1);
    expect(hub[0].url).toBe("https://assistwithlife.com/api/feedback");
    expect(hub[0].init.redirect).toBe("error");
    const body = String(hub[0].init.body);
    const headers = hub[0].init.headers as Record<string, string>;
    expect(await verifyFeedbackSignature(SECRET, body, headers["x-feedback-timestamp"], headers["x-feedback-signature"])).toBe(true);
    expect(await verifyFeedbackSignature("t".repeat(32), body, headers["x-feedback-timestamp"], headers["x-feedback-signature"])).toBe(false);
    expect(JSON.parse(body)).toEqual({
      kind: "bug",
      message: MESSAGE.message,
      replyEmail: "me@example.com",
      submissionId: "6f1c2b3a-4d5e-4f60-8a71-92b3c4d5e6f7",
      sourceRouteKey: "support",
      sourceProductId: "assist-with-moving",
      submissionChannel: "web",
      sender: { provider: "clerk", subject: "user_real" },
    });
    expect(body).not.toContain("user_forged");
    expect(body).not.toContain(SECRET);
  });

  it("sends anonymous feedback without any sender and maps unknown page keys to feedback", async () => {
    const hub = captureHub();
    for (const sourceRouteKey of ["account-menu", "admin", undefined]) {
      await handleFeedbackPost(post({ ...MESSAGE, sourceRouteKey }), { resolveSender: anonymous, env: ENV, limiter: new FeedbackRateLimiter() });
    }
    const sent = hub.map(({ init }) => JSON.parse(String(init.body)));
    expect(sent.map((payload) => payload.sourceRouteKey)).toEqual(["account-menu", "feedback", "feedback"]);
    expect(sent.every((payload) => !("sender" in payload))).toBe(true);
  });

  it("returns a generic 503 with the support email when the secret is missing, short or the hub URL is unsafe", async () => {
    const hub = captureHub();
    for (const env of [
      {},
      { FEEDBACK_HUB_SHARED_SECRET: "short-secret" },
      { ...ENV, FEEDBACK_HUB_URL: "http://evil.example" },
      { ...ENV, FEEDBACK_HUB_URL: "https://user:pass@assistwithlife.com" },
    ]) {
      const response = await handleFeedbackPost(post(MESSAGE), { resolveSender: anonymous, env, limiter: new FeedbackRateLimiter() });
      expect(response.status).toBe(503);
      const text = await response.text();
      expect(text).toContain(FEEDBACK_SUPPORT_EMAIL);
      expect(text).not.toMatch(/secret|FEEDBACK_HUB/i);
    }
    expect(hub).toHaveLength(0);
  });

  it("fails closed when the signed-in session cannot be resolved", async () => {
    const hub = captureHub();
    for (const resolveSender of [async () => ({ kind: "unavailable" as const }), async () => { throw new Error("clerk down"); }]) {
      const response = await handleFeedbackPost(post(MESSAGE), { resolveSender, env: ENV, limiter: new FeedbackRateLimiter() });
      expect(response.status).toBe(503);
      expect(await response.text()).not.toContain("clerk down");
    }
    expect(hub).toHaveLength(0);
  });

  it("hides hub failures behind the same generic 503 and passes the hub's rate limit through", async () => {
    captureHub(500, { error: "database exploded at row 42" });
    const failed = await handleFeedbackPost(post(MESSAGE), { resolveSender: anonymous, env: ENV, limiter: new FeedbackRateLimiter() });
    expect(failed.status).toBe(503);
    const text = await failed.text();
    expect(text).toContain(FEEDBACK_SUPPORT_EMAIL);
    expect(text).not.toContain("exploded");

    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNREFUSED 10.0.0.1"); }));
    const offline = await handleFeedbackPost(post(MESSAGE), { resolveSender: anonymous, env: ENV, limiter: new FeedbackRateLimiter() });
    expect(offline.status).toBe(503);
    expect(await offline.text()).not.toContain("ECONNREFUSED");

    captureHub(429, { message: "slow down" });
    const limited = await handleFeedbackPost(post(MESSAGE), { resolveSender: anonymous, env: ENV, limiter: new FeedbackRateLimiter() });
    expect(limited.status).toBe(429);
  });

  it("rate-limits per trusted ingress source", async () => {
    captureHub();
    const limiter = new FeedbackRateLimiter(2, 60_000);
    const statuses = [];
    for (let index = 0; index < 3; index += 1) {
      statuses.push((await handleFeedbackPost(post(MESSAGE), { resolveSender: anonymous, env: ENV, limiter })).status);
    }
    expect(statuses).toEqual([201, 201, 429]);
  });

  it("trusts only Vercel's own forwarded-for header", () => {
    const request = post(MESSAGE, { "x-vercel-forwarded-for": "203.0.113.9", "x-forwarded-for": "198.51.100.1" });
    expect(trustedIngressSource(request, { VERCEL: "1" })).toBe("203.0.113.9");
    expect(trustedIngressSource(request, {})).toBe("unknown");
    expect(trustedIngressSource(post(MESSAGE, { "x-vercel-forwarded-for": "not-an-ip" }), { VERCEL: "1" })).toBe("unknown");
  });
});

describe("feedback hub configuration", () => {
  it("requires a 32+ character secret", () => {
    expect(feedbackHubSecret({})).toBeNull();
    expect(feedbackHubSecret({ FEEDBACK_HUB_SHARED_SECRET: "x".repeat(31) })).toBeNull();
    expect(feedbackHubSecret({ FEEDBACK_HUB_SHARED_SECRET: SECRET })).toBe(SECRET);
  });

  it("accepts only https hubs, or plain http on localhost for local testing", () => {
    expect(feedbackHubOrigin({})).toBe("https://assistwithlife.com");
    expect(feedbackHubOrigin({ FEEDBACK_HUB_URL: "https://hub.example/api/feedback" })).toBe("https://hub.example");
    expect(feedbackHubOrigin({ FEEDBACK_HUB_URL: "http://localhost:4123" })).toBe("http://localhost:4123");
    expect(feedbackHubOrigin({ FEEDBACK_HUB_URL: "http://hub.example" })).toBeNull();
    expect(feedbackHubOrigin({ FEEDBACK_HUB_URL: "https://hub.example/other" })).toBeNull();
    expect(feedbackHubOrigin({ FEEDBACK_HUB_URL: "https://hub.example/?x=1" })).toBeNull();
    expect(feedbackHubOrigin({ FEEDBACK_HUB_URL: "not a url" })).toBeNull();
  });
});

describe("web feedback live account and session verification", () => {
  const WEB_ENV = {
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_moving",
    CLERK_SECRET_KEY: "sk_test_moving",
    NEXT_PUBLIC_CONVEX_URL: "https://moving.convex.cloud",
  };
  const baseSession = (overrides: Partial<FeedbackAuthSession> = {}): FeedbackAuthSession => ({
    isAuthenticated: true,
    userId: "user_active123",
    sessionId: "sess_active123",
    sessionClaims: { sid: "sess_active123", azp: "https://www.movingmanifest.com" },
    getToken: async () => "convex-jwt-token",
    ...overrides,
  });
  const clerkFetch = (options: {
    userStatus?: number;
    userBody?: Record<string, unknown>;
    sessionStatus?: number;
    sessionBody?: Record<string, unknown>;
  } = {}): typeof fetch =>
    (async (input) => {
      const url = String(input);
      if (url.includes("/v1/users/")) {
        return new Response(
          JSON.stringify(options.userBody ?? { id: "user_active123", banned: false, locked: false }),
          { status: options.userStatus ?? 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/v1/sessions/")) {
        return new Response(
          JSON.stringify(options.sessionBody ?? { id: "sess_active123", user_id: "user_active123", status: "active" }),
          { status: options.sessionStatus ?? 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`unexpected URL ${url}`);
    }) as typeof fetch;

  it("returns anonymous for signed-out visitors and verified person for active accounts", async () => {
    expect(await resolveWebFeedbackSender({
      env: WEB_ENV,
      getSession: async () => ({ isAuthenticated: false }),
      checkMovingAccount: async () => { throw new Error("should not query Convex when signed out"); },
    })).toEqual({ kind: "anonymous" });

    expect(await resolveWebFeedbackSender({
      env: WEB_ENV,
      getSession: async () => baseSession(),
      fetchImpl: clerkFetch(),
      checkMovingAccount: async (token) => {
        expect(token).toBe("convex-jwt-token");
        return { status: "active", subject: "user_active123" };
      },
    })).toEqual({ kind: "person", subject: "user_active123" });
  });

  it.each([
    ["pending session claim", { sessionClaims: { sid: "sess_active123", sts: "pending" } }],
    ["pending sessionStatus (authenticated)", { sessionStatus: "pending" }],
    ["pending sessionStatus (signed-out fallback)", { isAuthenticated: false, sessionStatus: "pending" }],
    ["non-active sessionStatus", { sessionStatus: "revoked" }],
    ["invalid userId prefix", { userId: "other_123" }],
    ["invalid userId characters", { userId: "user_bad/id" }],
    ["invalid sessionId prefix", { sessionId: "other_123" }],
    ["invalid sessionId characters", { sessionId: "sess_bad/id" }],
    ["OAuth session marker", { sessionClaims: { sid: "sess_active123", client_id: "ai_client" } }],
    ["foreign authorized party", { sessionClaims: { sid: "sess_active123", azp: "https://evil.example" } }],
  ])("refuses %s as inactive before contacting Clerk or Convex", async (_label, overrides) => {
    const checkMovingAccount = vi.fn();
    const fetchImpl = vi.fn();
    expect(await resolveWebFeedbackSender({
      env: WEB_ENV,
      getSession: async () => baseSession(overrides),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      checkMovingAccount,
    })).toEqual({ kind: "inactive" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(checkMovingAccount).not.toHaveBeenCalled();
  });

  it.each([
    ["banned Clerk user", { userBody: { id: "user_active123", banned: true, locked: false } }],
    ["locked Clerk user", { userBody: { id: "user_active123", banned: false, locked: true } }],
    ["deleted flag on Clerk user", { userBody: { id: "user_active123", banned: false, locked: false, deleted: true } }],
    ["erased flag on Clerk user", { userBody: { id: "user_active123", banned: false, locked: false, erased: true } }],
    ["deleted Clerk user (404)", { userStatus: 404, userBody: {} }],
    ["revoked Clerk session", { sessionBody: { id: "sess_active123", user_id: "user_active123", status: "revoked" } }],
    ["missing Clerk session", { sessionStatus: 404, sessionBody: {} }],
  ])("fails closed as inactive on %s", async (_label, clerkOpts) => {
    const checkMovingAccount = vi.fn();
    expect(await resolveWebFeedbackSender({
      env: WEB_ENV,
      getSession: async () => baseSession(),
      fetchImpl: clerkFetch(clerkOpts),
      checkMovingAccount,
    })).toEqual({ kind: "inactive" });
    expect(checkMovingAccount).not.toHaveBeenCalled();
  });

  it("fails closed as unavailable when Clerk publishable key is missing or local public-auth mode is enabled", async () => {
    const getSession = vi.fn(async () => baseSession());
    const checkMovingAccount = vi.fn();

    expect(await resolveWebFeedbackSender({
      env: { ...WEB_ENV, NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: undefined },
      getSession,
      checkMovingAccount,
    })).toEqual({ kind: "unavailable" });

    expect(await resolveWebFeedbackSender({
      env: WEB_ENV,
      localPublicAuth: true,
      getSession,
      checkMovingAccount,
    })).toEqual({ kind: "unavailable" });

    expect(getSession).not.toHaveBeenCalled();
    expect(checkMovingAccount).not.toHaveBeenCalled();
  });

  it("route POST calls Clerk auth with treatPendingAsSignedOut: false and refuses pending, invalid, OAuth, and deleted/erased accounts with 403 and zero hub delivery", async () => {
    const stubRouteEnv = (overrides: Record<string, string> = {}) => {
      vi.stubEnv("FEEDBACK_HUB_SHARED_SECRET", SECRET);
      vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_moving");
      vi.stubEnv("CLERK_SECRET_KEY", "sk_test_moving");
      vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://moving.convex.cloud");
      vi.stubEnv("LOCAL_LIVE_PUBLIC_AUTH", "");
      vi.stubEnv("LOCAL_SANDBOX_PUBLIC_AUTH", "");
      vi.stubEnv("VERCEL", "1");
      for (const [k, v] of Object.entries(overrides)) vi.stubEnv(k, v);
    };
    let ipCounter = 1;
    const routeReq = (headers: Record<string, string> = {}) =>
      post(MESSAGE, { "x-vercel-forwarded-for": `198.51.100.${ipCounter++}`, ...headers });

    const stubFetch = (clerkOpts: Parameters<typeof clerkFetch>[0] = {}) => {
      const hubCalls: string[] = [];
      const clerk = clerkFetch(clerkOpts);
      vi.stubGlobal("fetch", vi.fn(async (input: URL | string, init?: RequestInit) => {
        const href = String(input);
        if (href.startsWith("https://api.clerk.com/")) return clerk(input, init);
        hubCalls.push(href);
        return Response.json({ ticketNumber: "AWL-9999" }, { status: 201 });
      }));
      return hubCalls;
    };

    // 1. Authenticated pending session -> 403, auth called with treatPendingAsSignedOut: false
    stubRouteEnv();
    let hub = stubFetch();
    mockClerkAuth.mockResolvedValueOnce(baseSession({
      userId: "user_pending123",
      sessionId: "sess_pending123",
      sessionStatus: "pending",
      sessionClaims: { sid: "sess_pending123", sts: "pending", azp: "https://www.movingmanifest.com" },
    }));
    expect((await routePost(routeReq())).status).toBe(403);
    expect(mockClerkAuth).toHaveBeenCalledWith({
      acceptsToken: "session_token",
      treatPendingAsSignedOut: false,
    });
    expect(mockFetchQuery).not.toHaveBeenCalled();
    expect(hub).toHaveLength(0);

    // 2. Signed-out fallbacks carrying any non-active sessionStatus or pending claim -> 403
    for (const fallback of [
      { isAuthenticated: false, sessionStatus: "pending" },
      { isAuthenticated: false, sessionStatus: "revoked" },
      { isAuthenticated: false, sessionClaims: { sts: "pending" } },
    ]) {
      mockClerkAuth.mockResolvedValueOnce(fallback);
      expect((await routePost(routeReq())).status).toBe(403);
      expect(hub).toHaveLength(0);
    }

    // 3. Invalid userId and invalid sessionId -> 403
    for (const overrides of [
      { userId: "user_bad/id" },
      { userId: "other_123" },
      { sessionId: "sess_bad/id" },
      { sessionId: "other_123" },
    ]) {
      mockClerkAuth.mockResolvedValueOnce(baseSession(overrides));
      expect((await routePost(routeReq())).status).toBe(403);
      expect(hub).toHaveLength(0);
    }

    // 4. Missing sessionStatus (Clerk JWT without sts) still fails closed if live Clerk session is pending -> 403
    hub = stubFetch({ sessionBody: { id: "sess_active123", user_id: "user_active123", status: "pending" } });
    mockClerkAuth.mockResolvedValueOnce(baseSession({ sessionStatus: null }));
    expect((await routePost(routeReq())).status).toBe(403);
    expect(mockFetchQuery).not.toHaveBeenCalled();
    expect(hub).toHaveLength(0);

    // 5. Clerk user deleted: true and erased: true flags -> 403
    for (const flag of [{ deleted: true }, { erased: true }]) {
      hub = stubFetch({ userBody: { id: "user_active123", banned: false, locked: false, ...flag } });
      mockClerkAuth.mockResolvedValueOnce(baseSession({ sessionStatus: "active" }));
      expect((await routePost(routeReq())).status).toBe(403);
      expect(mockFetchQuery).not.toHaveBeenCalled();
      expect(hub).toHaveLength(0);
    }

    // 6. OAuth bearer Authorization header -> 403 without calling Clerk or hub
    mockClerkAuth.mockReset();
    hub = stubFetch();
    expect((await routePost(routeReq({ authorization: "Bearer oat_secret_token" }))).status).toBe(403);
    expect(mockClerkAuth).not.toHaveBeenCalled();
    expect(hub).toHaveLength(0);

    // 7. Missing NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: middleware does not throw and route returns 503
    vi.unstubAllEnvs();
    stubRouteEnv({ NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "" });
    hub = stubFetch();
    const mwResponse = await proxy(
      new NextRequest(`${ORIGIN}/api/feedback`, { method: "POST" }),
      {} as NextFetchEvent,
    );
    expect(mwResponse?.status).toBe(200);
    expect((await routePost(routeReq())).status).toBe(503);
    expect(mockClerkAuth).not.toHaveBeenCalled();
    expect(hub).toHaveLength(0);

    // 8. Local public-auth mode -> route returns 503 with zero Clerk or hub calls
    vi.unstubAllEnvs();
    stubRouteEnv({
      NODE_ENV: "development",
      LOCAL_DEVELOPMENT_MODE: "sandbox",
      VERCEL: "",
      CI: "",
      CLERK_SECRET_KEY: "",
      CONVEX_DEPLOYMENT: "dev:grateful-jaguar-369",
      NEXT_PUBLIC_CONVEX_URL: "https://grateful-jaguar-369.convex.cloud",
    });
    hub = stubFetch();
    expect((await routePost(routeReq())).status).toBe(503);
    expect(mockClerkAuth).not.toHaveBeenCalled();
    expect(hub).toHaveLength(0);
  });

  it("fails closed as inactive when Moving Convex reports erased or disabled account, and returns 403 from POST", async () => {
    expect(await resolveWebFeedbackSender({
      env: WEB_ENV,
      getSession: async () => baseSession(),
      fetchImpl: clerkFetch(),
      checkMovingAccount: async () => ({ status: "inactive" }),
    })).toEqual({ kind: "inactive" });

    const hub = captureHub();
    const res = await handleFeedbackPost(post(MESSAGE), {
      resolveSender: async () => ({ kind: "inactive" }),
      env: ENV,
      limiter: new FeedbackRateLimiter(),
    });
    expect(res.status).toBe(403);
    expect(hub).toHaveLength(0);
  });

  it("fails closed as unavailable when Clerk or Convex verification is down or unconfigured", async () => {
    expect(await resolveWebFeedbackSender({
      env: { ...WEB_ENV, CLERK_SECRET_KEY: undefined },
      getSession: async () => baseSession(),
      checkMovingAccount: async () => ({ status: "active", subject: "user_active123" }),
    })).toEqual({ kind: "unavailable" });

    expect(await resolveWebFeedbackSender({
      env: WEB_ENV,
      getSession: async () => baseSession(),
      fetchImpl: clerkFetch({ userStatus: 503 }),
      checkMovingAccount: async () => ({ status: "active", subject: "user_active123" }),
    })).toEqual({ kind: "unavailable" });

    expect(await resolveWebFeedbackSender({
      env: WEB_ENV,
      getSession: async () => baseSession(),
      fetchImpl: clerkFetch(),
      checkMovingAccount: async () => { throw new Error("Convex timeout"); },
    })).toEqual({ kind: "unavailable" });
  });
});
