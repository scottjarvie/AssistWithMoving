// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- the convex-test ActionCtx bridge is intentionally synthetic. */
import { createMcpHandler } from "@modelcontextprotocol/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { createMovingServer, queuePulseToolResult, readQueuePulseForMcp, STATELESS_MOVING_TOOL_NAMES } from "../../convex/httpRoutes/mcp";
import { MOVING_TOOL_SCOPES, movingScopes } from "../../convex/lib/aiGrants";
import { QUEUE2_PULSE_MAX_BYTES, QUEUE2_PULSE_TOOL } from "../../convex/lib/queue2Kit/contract";
import { applyQueuePulseTransition, queueWatchItem } from "../../convex/lib/queuePulseProjection";
import { listMovingToolNames, listedMovingToolName } from "../../shared/moving-mcp-tool-names.mjs";
import { accessFixture, type AccessFixture } from "../helpers/ai-access";
import { nativeWebsiteIdentity } from "../helpers/website-session";

const SUBJECT = "awl-owner";
const bytes = (text: string) => new TextEncoder().encode(text).length;

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

async function counter(f: AccessFixture) {
  return f.t.run((ctx) => ctx.db.query("queuePulseCounters").withIndex("by_owner", (q) => q.eq("ownerUserId", f.userId)).unique());
}

async function scheduled(f: AccessFixture) {
  return f.t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
}

async function prepare(f: AccessFixture) {
  for (let page = 0; page < 10; page += 1) if ((await f.person.mutation(api.queuePulse.prepare, {})).ready) return;
  throw new Error("Queue pulse never became ready");
}

async function ask(f: AccessFixture, directive = "Find two moving companies with weekend slots") {
  return f.person.mutation(api.queue.createDirective, {
    householdId: f.householdId, moveId: f.moveId, directive, idempotencyKey: `pulse-${Math.random()}`,
  });
}

async function connected(f: AccessFixture, ...clients: string[]) {
  for (const client of clients) await f.connect(client, `AI ${client}`);
  await f.finish();
  for (const client of clients) await f.connect(client, `AI ${client}`);
}

const opKey = () => crypto.randomUUID();
const bridge = (f: AccessFixture) => ({ runQuery: (reference: any, args: any) => f.t.query(reference, args) }) as any;

async function start(f: AccessFixture, minutes: 15 | 30 = 15, grantId?: Id<"aiGrants">) {
  const options = await f.person.query(api.queuePulse.watchOptions, {});
  return f.person.mutation(api.queuePulse.startWatch, {
    minutes, opKey: opKey(), expectedGeneration: options.generation, grantId, renewHandle: options.active?.handle,
  });
}

describe("queue pulse projection", () => {
  it("maps queue rows to kit watch items", () => {
    const base = { state: "waitingForAi", directive: "x", priority: "normal", version: 1 } as any;
    expect(queueWatchItem({ ...base, archivedAt: 1 })).toBeNull();
    expect(queueWatchItem(base)).toMatchObject({ status: "waiting", needsInput: false });
    expect(queueWatchItem({ ...base, state: "working" })).toMatchObject({ status: "working" });
    expect(queueWatchItem({ ...base, state: "done" })).toMatchObject({ status: "answered" });
    expect(queueWatchItem({ ...base, state: "done", terminalReason: "canceled" })).toMatchObject({ status: "cancelled" });
    expect(queueWatchItem({ ...base, needsInput: true })).toMatchObject({ needsInput: true });
    expect(queueWatchItem({ ...base, addedBy: "ai_suggestion", suggestionStatus: "open" })).toMatchObject({ kind: "open_suggestion" });
    expect(queueWatchItem({ ...base, addedBy: "ai_suggestion", suggestionStatus: "dismissed" })).toBeNull();
  });

  it("counts every Queue write path atomically once the recount is ready", async () => {
    const f = await accessFixture();
    await ask(f);
    expect(await counter(f)).toMatchObject({ seq: 1, ready: false });
    await prepare(f);
    expect(await counter(f)).toMatchObject({ seq: 1, ready: true, p: 1, n: 0 });

    const second = await ask(f, "Price out portable storage pods");
    expect(await counter(f)).toMatchObject({ seq: 2, ready: true, p: 2, n: 0 });

    await f.person.mutation(api.queue.cancel, {
      householdId: f.householdId, moveId: f.moveId, queueItemId: second.queueItemId, reason: "Not needed",
    });
    expect(await counter(f)).toMatchObject({ seq: 3, ready: true, p: 1, n: 0 });
  });

  it("turns an underflow into ready:false without failing the user's write, and schedules one recount only while watched", async () => {
    const f = await accessFixture();
    const item = await ask(f);
    await prepare(f);
    await f.t.run(async (ctx) => {
      const row = await ctx.db.query("queuePulseCounters").withIndex("by_owner", (q) => q.eq("ownerUserId", f.userId)).unique();
      await ctx.db.patch(row!._id, { p: 0, n: 0 });
    });
    await f.person.mutation(api.queue.cancel, {
      householdId: f.householdId, moveId: f.moveId, queueItemId: item.queueItemId, reason: "Drifted",
    });
    expect(await counter(f)).toMatchObject({ ready: false, seq: 2 });
    expect((await scheduled(f)).filter((job: any) => job.name.includes("backfillStep"))).toHaveLength(0);

    // With an active watch, the same drift schedules exactly one bounded recount.
    await prepare(f);
    await connected(f, "ai-one");
    expect(await start(f)).toMatchObject({ status: "active" });
    await f.t.run(async (ctx) => {
      const row = await ctx.db.query("queuePulseCounters").withIndex("by_owner", (q) => q.eq("ownerUserId", f.userId)).unique();
      await ctx.db.patch(row!._id, { p: 0, n: 0 });
      await applyQueuePulseTransition(ctx, { ...(await ctx.db.get(item.queueItemId))!, state: "waitingForAi", terminalReason: undefined }, null);
      await applyQueuePulseTransition(ctx, { ...(await ctx.db.get(item.queueItemId))!, state: "waitingForAi", terminalReason: undefined }, null);
    });
    expect(await counter(f)).toMatchObject({ ready: false });
    expect((await scheduled(f)).filter((job: any) => job.name.includes("backfillStep"))).toHaveLength(1);
  });
});

describe("Watch my queue binding", () => {
  it("refuses cleanly with no eligible connection", async () => {
    const f = await accessFixture();
    await prepare(f);
    expect(await start(f)).toEqual({ status: "refused", reason: "no_connection" });
  });

  it("auto-binds exactly one eligible connection and serves a compact pulse only to that grant and client", async () => {
    const f = await accessFixture();
    await ask(f);
    await prepare(f);
    await connected(f, "ai-one");
    const started = await start(f, 30);
    expect(started).toMatchObject({ status: "active", minutes: 30 });
    if (started.status !== "active") throw new Error("not active");

    const row = await counter(f);
    expect(row).toMatchObject({ watchGrantId: started.grantId, watchClientId: "ai-one" });
    const reply = await readQueuePulseForMcp(bridge(f), SUBJECT, "ai-one");
    expect(reply.ok).toBe(true);
    if (!reply.ok) throw new Error("not ok");
    expect(bytes(reply.body)).toBeLessThanOrEqual(QUEUE2_PULSE_MAX_BYTES);
    expect(JSON.parse(reply.body)).toMatchObject({ v: 2, p: 1, n: 0 });

    // readForMcp fails closed for any other grant or client.
    const now = Date.now();
    expect(await f.t.query(internal.queuePulse.readForMcp, { subject: SUBJECT, clientId: "ai-two", grantId: String(started.grantId), now }))
      .toEqual({ ok: false, error: "stopped" });
    expect(await f.t.query(internal.queuePulse.readForMcp, { subject: SUBJECT, clientId: "ai-one", grantId: "other-grant", now }))
      .toEqual({ ok: false, error: "stopped" });

    // The website session reads the same pulse; an OAuth-shaped identity cannot.
    expect(await f.person.query(api.queuePulse.read, {})).toMatchObject({ ok: true });
    const oauth = f.t.withIdentity({ ...nativeWebsiteIdentity(SUBJECT, undefined, "sess_awl_owner"), client_id: "ai-one" });
    expect(await oauth.query(api.queuePulse.read, {})).toEqual({ ok: false, error: "unauthorized" });
  });

  it("requires an explicit chooser when several connections are eligible, and stops only the bound grant's watch", async () => {
    const f = await accessFixture();
    await prepare(f);
    await connected(f, "ai-one", "ai-two");
    expect(await start(f)).toEqual({ status: "refused", reason: "choose_connection" });
    const options = await f.person.query(api.queuePulse.watchOptions, {});
    expect(options.connections).toHaveLength(2);
    const two = (await f.connection("ai-two"))!.grantId!;
    expect(await start(f, 15, two)).toMatchObject({ status: "active", grantId: two });

    // Narrowing a different connection leaves this watch running.
    await f.reduce({ opId: "narrow-one", scopes: movingScopes.filter((scope) => scope !== "moving.queue.work") }, "ai-one");
    expect((await counter(f))!.watch).toMatchObject({ status: "active" });
    expect(await readQueuePulseForMcp(bridge(f), SUBJECT, "ai-two")).toMatchObject({ ok: true });

    // Pausing the bound connection stops its watch.
    await f.reduce({ opId: "pause-two", action: "pause" }, "ai-two");
    expect((await counter(f))!.watch).toMatchObject({ status: "stopped" });
    expect(await readQueuePulseForMcp(bridge(f), SUBJECT, "ai-two")).toEqual({ ok: false, error: "unauthorized" });
  });

  it("excludes move-limited and Queue-less connections and fails closed when the bound revision changes", async () => {
    const f = await accessFixture();
    await prepare(f);
    await connected(f, "ai-one");
    await f.reduce({ opId: "limit-moves", moveIds: [String(f.moveId)] });
    expect(await start(f)).toEqual({ status: "refused", reason: "no_connection" });

    const g = await accessFixture("awl-second");
    await prepare(g);
    await connected(g, "ai-one");
    expect(await start(g)).toMatchObject({ status: "active" });
    // A person change on the bound connection stops it; the old lease never revives.
    await g.change({ action: "pause", opId: "person-pause" });
    expect((await counter(g))!.watch).toMatchObject({ status: "stopped" });
    expect(await g.person.query(api.queuePulse.read, {})).toEqual({ ok: false, error: "stopped" });
  });

  it("stops on request and on sign-out without a handle, and never throws for a missing session", async () => {
    const f = await accessFixture();
    await prepare(f);
    await connected(f, "ai-one");
    expect(await start(f)).toMatchObject({ status: "active" });
    expect(await f.person.mutation(api.queuePulse.stopWatch, {})).toEqual({ stopped: true });
    expect(await f.person.query(api.queuePulse.read, {})).toEqual({ ok: false, error: "stopped" });
    expect(await f.t.mutation(api.queuePulse.stopWatch, {})).toEqual({ stopped: false });
  });
});

describe("queue_pulse over MCP", () => {
  it("is catalogued, unprefixed, Queue-scoped and uses the kit's exact contract", () => {
    expect(STATELESS_MOVING_TOOL_NAMES).toContain("queue_pulse");
    expect(MOVING_TOOL_SCOPES.queue_pulse).toBe("moving.queue.work");
    expect(listedMovingToolName("queue_pulse")).toBe("queue_pulse");
  });

  it("marks every refusal isError and keeps every body within 93 bytes", () => {
    for (const error of ["unauthorized", "lane_unavailable", "not_ready", "stopped", "expired"] as const) {
      const result = queuePulseToolResult({ ok: false, error });
      expect(result.isError).toBe(true);
      expect(bytes(result.content[0].text)).toBeLessThanOrEqual(QUEUE2_PULSE_MAX_BYTES);
    }
    const largest = JSON.stringify({ v: 2, seq: Number.MAX_SAFE_INTEGER, p: Number.MAX_SAFE_INTEGER, n: Number.MAX_SAFE_INTEGER, t: 99_999_999_999 });
    expect(bytes(largest)).toBeLessThanOrEqual(QUEUE2_PULSE_MAX_BYTES);
    expect(queuePulseToolResult({ ok: true, body: '{"v":2,"seq":1,"p":0,"n":0,"t":1}' })).not.toHaveProperty("isError");
  });

  it("answers tools/call with queries only: zero mutations, zero actions, zero scheduler calls", async () => {
    const f = await accessFixture();
    await ask(f);
    await prepare(f);
    await connected(f, "ai-one");
    const started = await start(f);
    if (started.status !== "active") throw new Error("not active");
    const writes = vi.fn(() => { throw new Error("write attempted"); });
    const actionCtx = {
      runQuery: (reference: any, args: any) => f.t.query(reference, args),
      runMutation: writes, runAction: writes, scheduler: { runAfter: writes, runAt: writes },
    } as any;
    const principal = { issuer: "https://clerk.test", subject: SUBJECT, clientId: "ai-one" };
    const handler = createMcpHandler(() => createMovingServer(actionCtx, principal).server, { legacy: "stateless", responseMode: "json" });
    const listed = listMovingToolNames(await (await handler.fetch(rpc("tools/list"))).json());
    const tool = listed.result.tools.find((entry: { name: string }) => entry.name === QUEUE2_PULSE_TOOL.name);
    expect(tool).toMatchObject({ description: QUEUE2_PULSE_TOOL.description });
    expect(tool.annotations).toMatchObject({ readOnlyHint: true });
    const reply = await (await handler.fetch(rpc("tools/call", { name: "queue_pulse", arguments: { watchHandle: started.handle } }))).json() as any;
    await handler.close();
    expect(reply.result.isError).toBeFalsy();
    expect(bytes(reply.result.content[0].text)).toBeLessThanOrEqual(QUEUE2_PULSE_MAX_BYTES);
    expect(JSON.parse(reply.result.content[0].text)).toMatchObject({ v: 2, p: 1 });
    expect(writes).not.toHaveBeenCalled();

    const withoutQueue = createMcpHandler(
      () => createMovingServer(actionCtx, principal, movingScopes.filter((scope) => scope !== "moving.queue.work")).server,
      { legacy: "stateless", responseMode: "json" },
    );
    const narrowed = await (await withoutQueue.fetch(rpc("tools/list"))).json() as any;
    await withoutQueue.close();
    expect(narrowed.result.tools.map(({ name }: { name: string }) => name)).not.toContain("queue_pulse");
  });

  it("intercepts queue_pulse in the HTTP door before the connection touch", async () => {
    const source = (await import("node:fs")).readFileSync("convex/httpRoutes/mcp.ts", "utf8");
    const intercept = source.indexOf("const pulse = queuePulseCall(envelope);");
    const touch = source.indexOf("internal.aiGrants.touchLegacyConnection, {", intercept - 2000);
    expect(intercept).toBeGreaterThan(0);
    expect(touch).toBeGreaterThan(intercept);
    const begin = source.indexOf("QUEUE2_PULSE_TOOL.name,");
    const registration = source.slice(begin, source.indexOf("registerGranted(", begin));
    expect(registration).not.toMatch(/registerGranted|noteGrantUse|runMutation|scheduler/);
  });
});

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
      jsonrpc: "2.0", id: method, method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientInfo": { name: "queue-pulse-synthetic-proof", version: "1" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}
