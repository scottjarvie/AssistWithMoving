import { register } from "convex-mcp-gateway/test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import { POST } from "../../src/app/api/mcp/route";
import { accessFixture } from "../helpers/ai-access";

const subject = "user_synthetic_mcp_owner";
const clientId = "synthetic-mcp-client";
const email = "moving-owner@example.test";
const name = "Moving Owner";
const note = "Each Assist With site uses its own separate login ID.";
const identityFields = ["email", "displayName", "siteUserId", "note"];
const issuer = "https://synthetic-clerk.example.test";
const backend = "https://synthetic-backend.example.test";
const ownerUnavailable = "No active Assist With Moving profile is linked to this connection.";

vi.mock("jose", async (importOriginal) => ({
  ...await importOriginal<typeof import("jose")>(),
  jwtVerify: async () => ({
    protectedHeader: { typ: "at+jwt" },
    payload: {
      sub: subject,
      azp: clientId,
      exp: Math.floor(Date.now() / 1000) + 600,
      email: "token-only@example.test",
      name: "Token-only Name",
    },
  }),
}));

beforeEach(() => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", issuer);
  vi.stubEnv("MCP_RESOURCE_URL", `${backend}/mcp`);
  vi.stubEnv("CONVEX_HTTP_ACTIONS_URL", backend);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function rpc(method: string, params: Record<string, unknown>, headers: Record<string, string>): RequestInit {
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  };
}

async function toolResult(response: Response) {
  const body = await response.text();
  expect(response.status, body).toBe(200);
  const message = JSON.parse(body.match(/^data: (\{.*\})$/m)?.[1] ?? body);
  expect(message.result, body).toBeDefined();
  return message.result;
}

function readPayload(result: Awaited<ReturnType<typeof toolResult>>) {
  expect(result.isError).not.toBe(true);
  expect(result.content[0].type).toBe("text");
  return JSON.parse(result.content[0].text);
}

async function setup() {
  const fixture = await accessFixture(subject);
  const { t, person, householdId, userId } = fixture;
  register(t);
  await t.run((ctx) => ctx.db.patch(userId, { email, name }));
  const { rawKey } = await person.mutation(api.apiKeys.create, { householdId, name: "Synthetic key" });
  const oauth = { authorization: "Bearer synthetic.oauth.token" };
  const initialized = await t.fetch("/mcp/legacy", rpc("initialize", { protocolVersion: "2025-06-18" }, oauth));
  expect(initialized.status).toBe(200);
  const sessionId = initialized.headers.get("mcp-session-id");
  expect(sessionId).toBeTruthy();
  const legacy = { ...oauth, "mcp-session-id": sessionId! };

  vi.stubGlobal("fetch", async (input: URL, init: RequestInit) => {
    expect(input.origin).toBe(backend);
    return t.fetch(input.pathname + input.search, init);
  });

  return {
    ...fixture,
    rawKey,
    callCanonical: (headers: Record<string, string> = oauth) => t.fetch("/mcp", rpc(
      "tools/call", { name: "moving_describe_connection", arguments: {} }, headers,
    )),
    callLegacy: (headers: Record<string, string> = legacy) => t.fetch("/mcp/legacy", rpc(
      "tools/call", { name: "moving_describe_connection", arguments: {} }, headers,
    )),
    callKey: (headers: Record<string, string> = { authorization: `Bearer ${rawKey}` }) => POST(new Request(
      "https://moving.example.test/api/mcp",
      rpc("tools/call", { name: "moving_get_api_context", arguments: {} }, headers),
    )),
  };
}

it.each([
  { profile: "populated", storedEmail: email, displayName: name },
  { profile: "absent", storedEmail: null, displayName: null },
])("returns the stored owner on all MCP doors with $profile profile fields", async ({ storedEmail, displayName }) => {
  const f = await setup();
  await f.t.run((ctx) => ctx.db.patch(f.userId, { email: storedEmail ?? undefined, name: displayName ?? undefined }));
  const identity = { email: storedEmail, displayName, siteUserId: f.userId, note };
  const canonical = await toolResult(await f.callCanonical());
  const payload = readPayload(canonical);
  expect(payload).toMatchObject({ ...identity, connection: { status: "active" } });
  expect(canonical.structuredContent).toEqual(payload);
  expect(readPayload(await toolResult(await f.callLegacy()))).toMatchObject({ ...identity, status: "active" });
  expect(readPayload(await toolResult(await f.callKey())).data).toMatchObject({
    ...identity,
    apiKey: { status: "active", createdByUserId: f.userId },
  });
});

it.each([
  { action: "pause", status: "paused" },
  { action: "revoke", status: "revoked" },
])("keeps $status connection metadata while omitting identity on all MCP doors", async ({ action, status }) => {
  const f = await setup();
  await f.reduce({ opId: `oauth-${action}`, action }, clientId);
  const key = readPayload(await toolResult(await f.callKey())).data.apiKey;
  const reduced = await f.request(f.rawKey, "POST", "me/access", { opId: `key-${action}`, action, expectedVersion: key.version });
  expect(reduced.status).toBe(200);

  const canonical = await toolResult(await f.callCanonical());
  const payload = readPayload(canonical);
  const legacy = readPayload(await toolResult(await f.callLegacy()));
  const apiKey = readPayload(await toolResult(await f.callKey())).data;
  expect(payload.connection.status).toBe(status);
  expect(legacy.status).toBe(status);
  expect(apiKey.apiKey.status).toBe(status);
  expect(canonical.structuredContent).toEqual(payload);
  for (const body of [payload, payload.connection, legacy, apiKey]) {
    for (const field of identityFields) expect(body).not.toHaveProperty(field);
    expect(JSON.stringify(body)).not.toContain(email);
    expect(JSON.stringify(body)).not.toContain(name);
  }
});

it.each(["legacy deleted", "tombstoned"] as const)("denies inspection of a %s owner on all MCP doors", async (state) => {
  const f = await setup();
  // Leave the stored PII in place to exercise the guard independently of cleanup.
  await f.t.run(async (ctx) => {
    const now = Date.now();
    if (state === "legacy deleted") {
      await ctx.db.patch(f.userId, { status: "disabled" });
      await ctx.db.insert("accountDeletionRequests", {
        userId: f.userId, status: "completed", requestedAt: now, scheduledDeletionAt: now, completedAt: now,
      });
    } else {
      await ctx.db.insert("accountDeletionTombstones", { userId: f.userId, source: "moving", deletedAt: now });
    }
  });
  for (const call of [f.callCanonical, f.callLegacy, f.callKey]) {
    const result = await toolResult(await call());
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(ownerUnavailable);
    expect(JSON.stringify(result)).not.toContain(email);
    expect(JSON.stringify(result)).not.toContain(name);
    expect(JSON.stringify(result)).not.toContain(f.userId);
  }
});

it("refuses anonymous inspection before returning connection identity", async () => {
  const f = await setup();
  for (const call of [f.callCanonical, f.callLegacy, f.callKey]) {
    const response = await call({});
    expect(response.status).toBe(401);
    const body = await response.text();
    expect(body).not.toContain(email);
    expect(body).not.toContain(name);
    expect(body).not.toContain(f.userId);
  }
});
