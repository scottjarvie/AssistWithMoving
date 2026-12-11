/* eslint-disable @typescript-eslint/no-explicit-any -- protocol envelopes and the convex-test ActionCtx bridge are intentionally synthetic. */
import { createMcpHandler } from "@modelcontextprotocol/server";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { liveClerkAccount } from "../../convex/feedbackHub";
import { createMovingServer, STATELESS_MOVING_TOOL_NAMES } from "../../convex/httpRoutes/mcp";
import { MOVING_TOOL_SCOPES, movingScopes } from "../../convex/lib/aiGrants";
import { sendFeedbackTool } from "../../convex/lib/feedbackKit/feedbackMcp";
import { clerkSubjectDigest } from "../../convex/lib/proPassAccess";
import schema from "../../convex/schema";
import { verifyFeedbackSignature } from "../../src/components/feedbackKit/contract";
import { FEEDBACK_SUPPORT_EMAIL } from "../../shared/feedback";
import { listMovingToolNames, listedMovingToolName, normalizeMovingToolCall } from "../../shared/moving-mcp-tool-names.mjs";

const modules = import.meta.glob("../../convex/**/*.ts");
const SECRET = "f".repeat(40);
const principal = {
  issuer: "https://feedback-test.clerk.accounts.dev",
  subject: "user_feedbackSynthetic",
  clientId: "feedback-test-client",
};
const INPUT = { kind: "idea", message: "Let me print the box labels two to a page." };
const feedback = (internal as any).feedbackHub.submitFromMcp;

type Clerk = { status?: number; body?: Record<string, unknown> } | "throw";

/** One fetch stub for both upstreams: Clerk's user lookup and the Life hub. */
function upstreams({ clerk = {}, hub = { status: 201, body: { ticketNumber: "AWL-2001" } } }: {
  clerk?: Clerk;
  hub?: { status: number; body: unknown };
} = {}) {
  const hubCalls: { url: string; init: RequestInit }[] = [];
  const clerkCalls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: URL | string, init: RequestInit) => {
    const href = String(url);
    if (href.startsWith("https://api.clerk.com/")) {
      clerkCalls.push(href);
      if (clerk === "throw") throw new Error("clerk offline");
      return Response.json(
        clerk.body ?? { id: principal.subject, banned: false, locked: false },
        { status: clerk.status ?? 200 },
      );
    }
    hubCalls.push({ url: href, init });
    return Response.json(hub.body, { status: hub.status });
  }));
  return { hubCalls, clerkCalls };
}

async function seedAccount({ grant = true } = {}) {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", principal.issuer);
  vi.stubEnv("CLERK_SECRET_KEY", "sk_test_synthetic");
  vi.stubEnv("FEEDBACK_HUB_SHARED_SECRET", SECRET);
  const t = convexTest(schema, modules);
  const userId = await t.run(async (ctx) => {
    const now = Date.now();
    const userId = await ctx.db.insert("users", {
      clerkUserId: principal.subject, appRole: "member", status: "active",
      createdAt: now, updatedAt: now, lastSeenAt: now,
    });
    const householdId = await ctx.db.insert("households", {
      name: "Synthetic feedback household", createdByUserId: userId, ownerUserId: userId,
      createdAt: now, updatedAt: now,
    });
    await ctx.db.patch(userId, { defaultHouseholdId: householdId });
    return userId;
  });
  if (grant) await t.mutation(internal.aiGrants.touchLegacyConnection, { subject: principal.subject, clientId: principal.clientId });
  return { t, userId };
}

async function reduce(t: Awaited<ReturnType<typeof seedAccount>>["t"], change: { action?: "pause" | "revoke"; scopes?: string[] }) {
  const { grants } = await t.query(internal.aiGrants.grantsForPrincipal, { subject: principal.subject, clientId: principal.clientId });
  await t.mutation(internal.aiGrants.reduceConnection, {
    subject: principal.subject, clientId: principal.clientId, opId: `feedback-test-${Math.random()}`,
    expectedVersion: grants[0].version, ...change,
  } as any);
}

function rpc(method: string, params: Record<string, unknown> = {}) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2026-07-28",
    "mcp-method": method,
  };
  if (typeof params.name === "string") headers["mcp-name"] = params.name;
  return new Request("https://movingmanifest.test/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: method,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientInfo": { name: "feedback-synthetic-proof", version: "1" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("send_feedback catalog", () => {
  it("is scoped to moving.work.write and listed without the moving_ prefix", () => {
    expect(STATELESS_MOVING_TOOL_NAMES).toContain("send_feedback");
    expect(MOVING_TOOL_SCOPES.send_feedback).toBe("moving.work.write");
    expect(listedMovingToolName("send_feedback")).toBe("send_feedback");
    expect(listedMovingToolName("get_move_brief")).toBe("moving_get_move_brief");
    const call = { method: "tools/call", params: { name: "moving_send_feedback" } };
    expect(normalizeMovingToolCall(call)).toBe(call);
    expect(normalizeMovingToolCall({ method: "tools/call", params: { name: "send_feedback" } }).params.name).toBe("send_feedback");
  });

  it("publishes the shared kit's exact name, description, schema and annotations in tools/list", async () => {
    const actionCtx = { runAction: async () => { throw new Error("not expected during discovery"); } } as any;
    const handler = createMcpHandler(() => createMovingServer(actionCtx, principal).server, { legacy: "stateless", responseMode: "json" });
    const listed = listMovingToolNames(await (await handler.fetch(rpc("tools/list"))).json());
    const tool = listed.result.tools.find((entry: { name: string }) => entry.name === "send_feedback");
    expect(tool).toBeDefined();
    expect(tool.description).toBe(sendFeedbackTool.description);
    expect(tool.inputSchema).toEqual(sendFeedbackTool.inputSchema);
    expect(tool.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true });
    expect(listed.result.tools.some((entry: { name: string }) => entry.name === "moving_send_feedback")).toBe(false);
    await handler.close();

    const withoutWrite = createMcpHandler(
      () => createMovingServer(actionCtx, principal, movingScopes.filter((scope) => scope !== "moving.work.write")).server,
      { legacy: "stateless", responseMode: "json" },
    );
    const narrowed = await (await withoutWrite.fetch(rpc("tools/list"))).json() as any;
    expect(narrowed.result.tools.map(({ name }: { name: string }) => name)).not.toContain("send_feedback");
    await withoutWrite.close();
  });
});

describe("send_feedback delivery", () => {
  it("signs a receipt whose sender, product, channel and route are derived on the server", async () => {
    const { t } = await seedAccount();
    const { hubCalls, clerkCalls } = upstreams();
    const actionCtx = {
      runAction: (reference: any, args: any) => t.action(reference, args),
      scheduler: { runAfter: async () => undefined },
    } as any;
    const handler = createMcpHandler(() => createMovingServer(actionCtx, principal).server, { legacy: "stateless", responseMode: "json" });
    const reply = await (await handler.fetch(rpc("tools/call", {
      name: "send_feedback",
      arguments: { ...INPUT, replyEmail: "mover@example.com" },
    }))).json() as any;
    await handler.close();

    expect(reply.result.isError).toBeFalsy();
    expect(reply.result.structuredContent).toEqual({ ticketNumber: "AWL-2001" });
    expect(clerkCalls).toEqual([`https://api.clerk.com/v1/users/${principal.subject}`]);
    expect(hubCalls).toHaveLength(1);
    expect(hubCalls[0].url).toBe("https://assistwithlife.com/api/feedback");
    const body = String(hubCalls[0].init.body);
    const headers = hubCalls[0].init.headers as Record<string, string>;
    expect(await verifyFeedbackSignature(SECRET, body, headers["x-feedback-timestamp"], headers["x-feedback-signature"])).toBe(true);
    const sent = JSON.parse(body);
    expect(sent).toMatchObject({
      ...INPUT,
      replyEmail: "mover@example.com",
      sourceProductId: "assist-with-moving",
      submissionChannel: "mcp",
      sourceRouteKey: "mcp",
      sender: { provider: "clerk", subject: principal.subject },
    });
    expect(sent.submissionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body).not.toContain(SECRET);
  });

  it("refuses unknown keys, including a forged sender, before anything is sent", async () => {
    const { t } = await seedAccount();
    const { hubCalls } = upstreams();
    const actionCtx = { runAction: (reference: any, args: any) => t.action(reference, args), scheduler: { runAfter: async () => undefined } } as any;
    const handler = createMcpHandler(() => createMovingServer(actionCtx, principal).server, { legacy: "stateless", responseMode: "json" });
    for (const extra of [{ sender: { provider: "clerk", subject: "user_other" } }, { sourceProductId: "assist-with-homes" }, { acknowledgeContactDetails: { emails: 0, phones: 0, addresses: 0 } }]) {
      const reply = await (await handler.fetch(rpc("tools/call", { name: "send_feedback", arguments: { ...INPUT, ...extra } }))).json() as any;
      expect(reply.result?.isError ?? Boolean(reply.error)).toBe(true);
    }
    await handler.close();
    expect(hubCalls).toHaveLength(0);
    await expect(t.action(feedback, { principal, kind: "rant", message: "x" })).rejects.toThrow("INVALID_INPUT");
  });

  it.each([
    ["no grant", "GRANT_REQUIRED"],
    ["paused", "GRANT_REQUIRED"],
    ["revoked", "GRANT_REQUIRED"],
    ["work.write removed", "GRANT_SCOPE_MISSING"],
    ["disabled account", "FORBIDDEN"],
    ["erased account", "FORBIDDEN"],
  ] as const)("fails closed when the connection or account is %s", async (state, code) => {
    const { t, userId } = await seedAccount({ grant: state !== "no grant" });
    const { hubCalls } = upstreams();
    if (state === "paused") await reduce(t, { action: "pause" });
    if (state === "revoked") await reduce(t, { action: "revoke" });
    if (state === "work.write removed") await reduce(t, { scopes: ["moving.context.read", "moving.evidence.read"] });
    if (state === "disabled account") await t.run((ctx) => ctx.db.patch(userId, { status: "disabled" }));
    if (state === "erased account") {
      await t.run(async (ctx) => {
        await ctx.db.insert("accountDeletionTombstones", {
          userId, deletedAt: Date.now(), source: "moving", subjectDigest: await clerkSubjectDigest(principal.subject),
        });
      });
    }
    await expect(t.action(feedback, { principal, ...INPUT })).rejects.toThrow(code);
    expect(hubCalls).toHaveLength(0);
  });

  it.each([
    ["banned", { body: { id: principal.subject, banned: true, locked: false } }, "FORBIDDEN"],
    ["locked", { body: { id: principal.subject, banned: false, locked: true } }, "FORBIDDEN"],
    ["deleted upstream", { status: 404, body: {} }, "FORBIDDEN"],
    ["erroring", { status: 500, body: {} }, "feedback_unavailable"],
    ["unreachable", "throw", "feedback_unavailable"],
    ["returning another user", { body: { id: "user_someoneElse", banned: false, locked: false } }, "feedback_unavailable"],
  ] as const)("checks the live Clerk account and fails closed when Clerk is %s", async (_state, clerk, code) => {
    const { t } = await seedAccount();
    const { hubCalls } = upstreams({ clerk: clerk as Clerk });
    await expect(t.action(feedback, { principal, ...INPUT })).rejects.toThrow(code);
    expect(hubCalls).toHaveLength(0);
  });

  it("fails closed without a Clerk secret", async () => {
    expect(await liveClerkAccount(principal.subject, {})).toBe("unavailable");
    expect(await liveClerkAccount("../admin", { CLERK_SECRET_KEY: "sk" })).toBe("unavailable");
  });

  it("returns feedback_unavailable with the support email when the hub secret is missing or the hub fails", async () => {
    const { t } = await seedAccount();
    const { hubCalls } = upstreams({ hub: { status: 500, body: { error: "internal stack trace" } } });
    for (const secret of ["", "too-short"]) {
      vi.stubEnv("FEEDBACK_HUB_SHARED_SECRET", secret);
      const error = await t.action(feedback, { principal, ...INPUT }).catch((caught: unknown) => caught);
      expect(String(error)).toContain("feedback_unavailable");
      expect(String(error)).toContain(FEEDBACK_SUPPORT_EMAIL);
    }
    expect(hubCalls).toHaveLength(0);

    vi.stubEnv("FEEDBACK_HUB_SHARED_SECRET", SECRET);
    const failed = await t.action(feedback, { principal, ...INPUT }).catch((caught: unknown) => caught);
    expect(String(failed)).toContain("feedback_unavailable");
    expect(String(failed)).toContain(FEEDBACK_SUPPORT_EMAIL);
    expect(String(failed)).not.toContain("stack trace");
    expect(String(failed)).not.toContain(SECRET);
  });

  it("reports the hub's rate limit as feedback_rate_limited", async () => {
    const { t } = await seedAccount();
    upstreams({ hub: { status: 429, body: {} } });
    await expect(t.action(feedback, { principal, ...INPUT })).rejects.toThrow("feedback_rate_limited");
  });

  it("webSenderStatus enforces native website session and refuses missing, disabled, or erased accounts", async () => {
    const { t, userId } = await seedAccount();
    const person = t.withIdentity({ subject: principal.subject, sid: "sess_web_ok", azp: "https://www.movingmanifest.com" } as any);
    expect(await person.query(api.feedbackAccess.webSenderStatus, {})).toEqual({ status: "active", subject: principal.subject });

    const missingUser = t.withIdentity({ subject: "user_noMovingRow123", sid: "sess_web_ok", azp: "https://www.movingmanifest.com" } as any);
    expect(await missingUser.query(api.feedbackAccess.webSenderStatus, {})).toEqual({ status: "inactive" });

    const oauth = t.withIdentity({ subject: principal.subject, sid: "sess_web_ok", client_id: "ai_client" } as any);
    await expect(oauth.query(api.feedbackAccess.webSenderStatus, {})).rejects.toThrow();

    await t.run((ctx) => ctx.db.patch(userId, { status: "disabled" }));
    expect(await person.query(api.feedbackAccess.webSenderStatus, {})).toEqual({ status: "inactive" });

    // Tombstone matched only by userId (different subjectDigest).
    await t.run((ctx) => ctx.db.patch(userId, { status: "active" }));
    const userIdTombstone = await t.run((ctx) =>
      ctx.db.insert("accountDeletionTombstones", {
        userId, deletedAt: Date.now(), source: "moving", subjectDigest: "unrelated-subject-digest",
      }),
    );
    expect(await person.query(api.feedbackAccess.webSenderStatus, {})).toEqual({ status: "inactive" });

    // Tombstone matched only by Clerk subjectDigest (different userId).
    await t.run((ctx) => ctx.db.delete(userIdTombstone));
    expect(await person.query(api.feedbackAccess.webSenderStatus, {})).toEqual({ status: "active", subject: principal.subject });
    const now = Date.now();
    const otherUserId = await t.run((ctx) =>
      ctx.db.insert("users", {
        clerkUserId: "user_otherTombstone123",
        appRole: "member",
        status: "disabled",
        createdAt: now,
        updatedAt: now,
        lastSeenAt: now,
      }),
    );
    await t.run(async (ctx) => {
      await ctx.db.insert("accountDeletionTombstones", {
        userId: otherUserId, deletedAt: Date.now(), source: "moving", subjectDigest: await clerkSubjectDigest(principal.subject),
      });
    });
    expect(await person.query(api.feedbackAccess.webSenderStatus, {})).toEqual({ status: "inactive" });
  });
});
