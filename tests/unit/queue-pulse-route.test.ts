// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { stopQueueWatchThenSignOut } from "../../src/components/account-menu";
import { handleQueuePulseGet, type QueuePulseSession } from "../../src/lib/queue-pulse-http";

const URL_BASE = "https://movingmanifest.test/api/queue/pulse";
const PULSE = '{"v":2,"seq":4,"p":1,"n":0,"t":1765400000}';

function session(overrides: Partial<QueuePulseSession> = {}, claims: Record<string, unknown> = {}): QueuePulseSession {
  return {
    userId: "user_synthetic",
    sessionId: "sess_synthetic",
    sessionStatus: "active",
    actor: null,
    sessionClaims: { sub: "user_synthetic", sid: "sess_synthetic", azp: "https://movingmanifest.com", ...claims },
    getToken: vi.fn(async () => "convex-token"),
    ...overrides,
  };
}

async function call(current: QueuePulseSession | (() => Promise<QueuePulseSession>), query = "") {
  const read = vi.fn(async () => ({ ok: true as const, body: PULSE }));
  const response = await handleQueuePulseGet(new Request(`${URL_BASE}${query}`), {
    getSession: typeof current === "function" ? current : async () => current,
    read,
    now: () => 1_765_400_000_000,
  });
  return { response, read, body: await response.text() };
}

function expectCompact(response: Response, body: string) {
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(new TextEncoder().encode(body).length).toBeLessThanOrEqual(93);
}

describe("GET /api/queue/pulse", () => {
  it("serves the literal pulse to a native active session with one read", async () => {
    const { response, read, body } = await call(session());
    expect(response.status).toBe(200);
    expect(body).toBe(PULSE);
    expectCompact(response, body);
    expect(read).toHaveBeenCalledWith("convex-token", { handle: undefined, now: 1_765_400_000_000 });
  });

  it.each([
    ["missing user", session({ userId: null })],
    ["missing session", session({ sessionId: null })],
    ["impersonation actor", session({ actor: { sub: "user_admin" } })],
    ["impersonation act claim", session({}, { act: { sub: "user_admin" } })],
    ["pending sts claim", session({}, { sts: "pending" })],
    ["non-active session status", session({ sessionStatus: "pending" })],
    ["OAuth token", session({}, { client_id: "ai-one" })],
    ["no token", session({ getToken: async () => null })],
    ["getToken throws", session({ getToken: async () => { throw new Error("token"); } })],
  ])("refuses %s with a compact 401", async (_label, current) => {
    const { response, read, body } = await call(current);
    expect(response.status).toBe(401);
    expect(body).toBe('{"v":2,"error":"unauthorized"}');
    expectCompact(response, body);
    expect(read).not.toHaveBeenCalled();
  });

  it("refuses with a compact 401 when auth() throws", async () => {
    const { response, body } = await call(async () => { throw new Error("clerk down"); });
    expect(response.status).toBe(401);
    expect(body).toBe('{"v":2,"error":"unauthorized"}');
    expectCompact(response, body);
  });

  it("refuses a malformed handle without reading and maps read errors to compact statuses", async () => {
    const malformed = await call(session(), "?handle=../../x");
    expect(malformed.response.status).toBe(410);
    expect(malformed.read).not.toHaveBeenCalled();

    for (const [error, status] of [["stopped", 410], ["expired", 410], ["not_ready", 409], ["lane_unavailable", 403]] as const) {
      const response = await handleQueuePulseGet(new Request(URL_BASE), {
        getSession: async () => session(), read: async () => ({ ok: false, error }),
      });
      const body = await response.text();
      expect(response.status).toBe(status);
      expect(body).toBe(JSON.stringify({ v: 2, error }));
      expectCompact(response, body);
    }
    const thrown = await handleQueuePulseGet(new Request(URL_BASE), {
      getSession: async () => session(), read: async () => { throw new Error("convex"); },
    });
    expect(thrown.status).toBe(409);
  });

  it("asks Clerk for pending sessions explicitly and is never cached", () => {
    const route = readFileSync("src/app/api/queue/pulse/route.ts", "utf8");
    expect(route).toContain("auth({ treatPendingAsSignedOut: false })");
    expect(route).toContain('export const dynamic = "force-dynamic"');
    expect(route).not.toMatch(/fetchMutation|fetchAction/);
  });
});

describe("sign-out ends any running watch first", () => {
  it("stops before signing out, and a failing or hanging stop never blocks sign-out", async () => {
    const order: string[] = [];
    await stopQueueWatchThenSignOut(async () => { order.push("stop"); }, async () => { order.push("signOut"); });
    expect(order).toEqual(["stop", "signOut"]);

    const signOut = vi.fn(async () => undefined);
    await stopQueueWatchThenSignOut(async () => { throw new Error("offline"); }, signOut);
    expect(signOut).toHaveBeenCalledTimes(1);

    vi.useFakeTimers();
    try {
      const hung = stopQueueWatchThenSignOut(() => new Promise(() => undefined), signOut, 2500);
      await vi.advanceTimersByTimeAsync(2500);
      await hung;
      expect(signOut).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
