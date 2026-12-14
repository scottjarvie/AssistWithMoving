// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";
import { DAY_MS, dayKey, snapshotTables } from "../../convex/adminDaily";
import { STATELESS_MOVING_TOOL_NAMES } from "../../convex/httpRoutes/mcp";
import { tools as legacyTools } from "../../convex/mcp";
import { effectiveLegacyScopeForTool } from "../../convex/lib/mcpLegacyGrantGate";
import { findUnguardedExports } from "../../convex/lib/adminCommandCenter/convexGuard";
import { recordVerifiedEmails } from "../../convex/lib/proPassAccess";
import { readReportedModel } from "../../convex/lib/reportedModel";
import { emptyCounters } from "../../convex/lib/usageLimits/core";
import { registerTools } from "../../mcp-server/assistwithmoving-mcp.mjs";
import { listMovingToolNames, listedMovingToolName } from "../../shared/moving-mcp-tool-names.mjs";
import story from "../../src/lib/admin/siteStory.json";
import config from "../../site-story.config.json";
import { nativeWebsiteIdentity } from "../helpers/website-session";

const modules = import.meta.glob("../../convex/**/*.ts");
const identity = nativeWebsiteIdentity("user_synthetic_operator");
const source = (path: string) => readFileSync(path, "utf8");
const seed = async () => {
  const db = convexTest(schema, modules);
  const operator = db.withIdentity(identity);
  const now = Date.now();
  const account = await db.run((ctx) => ctx.db.insert("users", {
    clerkUserId: identity.subject, email: "synthetic-admin@example.test", name: "Synthetic Name",
    appRole: "member", status: "active", createdAt: now, updatedAt: now, lastSeenAt: now,
  }));
  return { db, operator, account, now };
};

function clerkStub(overrides: Record<string, unknown> = {}, sessionStatus = "active") {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", identity.issuer);
  vi.stubEnv("CLERK_SECRET_KEY", "synthetic-admin-key");
  vi.stubEnv("ADMIN_EMAILS", "synthetic-admin@example.test");
  const fetcher = vi.fn(async (url: string) => url.includes("/sessions/")
    ? Response.json({ id: identity.sid, user_id: identity.subject, status: sessionStatus })
    : Response.json({
      id: identity.subject, banned: false, locked: false,
      email_addresses: [{ email_address: "synthetic-admin@example.test", verification: { status: "verified" } }],
      ...overrides,
    }));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Moving Admin Command Center", () => {
  it("authorizes the existing allowlisted operator with a verified email and unset Clerk role", async () => {
    const { operator, db } = await seed();
    const fetcher = clerkStub();
    expect(await operator.action(api.adminCommandCenter.viewerIsAdmin, {})).toBe(true);
    const result = await operator.action(api.adminCommandCenter.dashboard, { view: "overview" });
    expect(result).toMatchObject({ view: "overview", data: { roster: { count: 1, status: "ok" } } });
    expect(JSON.stringify(result)).not.toMatch(/synthetic-admin@example|Synthetic Name|user_synthetic_operator/);
    expect(fetcher).toHaveBeenCalledTimes(4);
    const { proof } = await operator.action(api.adminCommandCenter.operationsProof, {});
    expect(await operator.query(api.admin.viewerIsAdmin, { adminProof: proof })).toBe(true);
    expect(await operator.query(api.admin.viewerIsAdmin, {})).toBe(false);
    expect(await db.withIdentity({ ...identity, sid: "sess_other" }).query(api.admin.viewerIsAdmin, { adminProof: proof })).toBe(false);
    await expect(db.withIdentity({ ...identity, client_id: "ai-client" }).mutation(api.admin.overview, { adminProof: proof })).rejects.toThrow();
  });

  it.each([
    { banned: true }, { locked: true }, { deleted: true }, { erased: true },
    { public_metadata: { role: "member" } }, { private_metadata: { role: null } },
    { email_addresses: [{ email_address: "synthetic-admin@example.test", verification: { status: "unverified" } }] },
    { email_addresses: [{ email_address: "other@example.test", verification: { status: "verified" } }] },
  ])("refuses a disallowed live Clerk account (%j)", async (overrides) => {
    const { operator } = await seed();
    clerkStub(overrides);
    await expect(operator.action(api.adminCommandCenter.dashboard, { view: "overview" })).rejects.toMatchObject({
      data: { code: "ADMIN_FORBIDDEN", message: "Not available" },
    });
  });

  it("rejects revoked sessions, OAuth tokens and account tombstones", async () => {
    const { operator, db, account, now } = await seed();
    clerkStub({}, "revoked");
    expect(await operator.action(api.adminCommandCenter.viewerIsAdmin, {})).toBe(false);
    const fetcher = clerkStub();
    const oauth = db.withIdentity({ ...identity, typ: "at+jwt", scope: "openid", client_id: "synthetic-ai" });
    expect(await oauth.action(api.adminCommandCenter.viewerIsAdmin, {})).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    await db.run((ctx) => ctx.db.insert("accountDeletionTombstones", { userId: account, source: "moving", deletedAt: now }));
    expect(await operator.action(api.adminCommandCenter.viewerIsAdmin, {})).toBe(false);
  });

  it("deduplicates only positively verified primary emails and keeps the roster anonymous", async () => {
    const { db, operator, now } = await seed();
    clerkStub({
      primary_email_address_id: "primary",
      email_addresses: [{ id: "primary", email_address: "synthetic-admin@example.test", verification: { status: "verified" } }],
    });
    vi.stubEnv("ADMIN_EMAILS", "synthetic-admin@example.test,other-admin@example.test");
    await db.run(async (ctx) => {
      const adminRow = (clerkUserId: string, email: string) => ctx.db.insert("users", {
        clerkUserId, email, appRole: "admin", status: "active", createdAt: now, updatedAt: now, lastSeenAt: now,
      });
      const alias = await adminRow("user_duplicate", "SYNTHETIC-ADMIN@example.test");
      const other = await adminRow("user_other", "other-admin@example.test");
      for (const [account, email] of [[alias, "synthetic-admin@example.test"], [other, "other-admin@example.test"]] as const) {
        await recordVerifiedEmails(ctx, account, [email], "clerk_webhook", { replace: true, sourceUpdatedAt: now });
      }
    });
    const result = await operator.action(api.adminCommandCenter.dashboard, { view: "overview" });
    expect(result).toMatchObject({ data: { roster: { count: 2, message: "2 admins" } } });
    expect(JSON.stringify(result)).not.toMatch(/example\.test|user_duplicate|user_other/);
  });

  it("uses dated rollups for usage and preserves missing days and unknown storage", async () => {
    const { db, operator, now } = await seed();
    await db.run(async (ctx) => {
      for (const [daysAgo, added] of [[0, 1], [6, 2], [7, 4], [29, 8], [30, 16]]) {
        await ctx.db.insert("adminDaily", {
          day: dayKey(now - daysAgo * DAY_MS), metric: "moves", shard: 0,
          values: { total: 31, added, asOf: now - daysAgo * DAY_MS },
        });
      }
    });
    const result = await operator.query(internal.adminCommandCenter.readDashboard, { view: "usage" });
    expect(result).toMatchObject({ data: {
      storage: { b2Bytes: null },
      dataByPeriod: {
        "7d": { recordsByType: [{ type: "moves", added: 3, daysReported: 2, total: 31 }] },
        "30d": { recordsByType: [{ type: "moves", added: 15, daysReported: 4, total: 31 }] },
      },
    } });
    if (result.view !== "usage") throw new Error("Expected usage");
    expect(Object.keys(result.data.dataByPeriod).sort()).toEqual(["30d", "7d"]);
    expect(result.data.dataByPeriod["7d"].daily[0].points.map(({ day }) => day)).toEqual([
      dayKey(now - 7 * DAY_MS), dayKey(now - DAY_MS),
    ]);
  });

  it("keeps account record counts, activity timestamps and storage readings honest", async () => {
    const { db, operator, account, now } = await seed();
    await db.run(async (ctx) => {
      await ctx.db.insert("households", { name: "Private label", ownerUserId: account, createdByUserId: account,
        createdAt: now, updatedAt: now });
    });
    const readUsers = () => operator.query(internal.adminCommandCenter.readDashboard, { view: "users" });
    const unmeasured = await readUsers();
    expect(unmeasured).toMatchObject({ data: { users: [{
      recordCount: 1, recordCounts: { "Owned households": 1 }, storedBytes: Number.NaN, lastSeenAt: now,
    }] } });
    expect(JSON.stringify(unmeasured)).not.toContain("Private label");
    await db.run((ctx) => ctx.db.insert("usageCounters", {
      ...emptyCounters(now), ownerId: account, ready: true, storedBytes: 0, revision: 0, updatedAt: now,
    }));
    expect(await readUsers()).toMatchObject({ data: { users: [{ storedBytes: 0 }] } });
  });

  it("reads an indexed synthetic overview in under 300 ms", async () => {
    const { operator, db, now } = await seed();
    await db.run(async (ctx) => {
      for (const metric of snapshotTables) {
        for (let offset = 0; offset < 31; offset++) {
          await ctx.db.insert("adminDaily", {
            metric, day: dayKey(now - offset * DAY_MS), shard: 0,
            values: { asOf: now - offset * DAY_MS, total: 1200 - offset * 10, added: 10, bytes: 6e9 },
          });
        }
      }
    });
    const runs = [];
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      const overview = await operator.query(internal.adminCommandCenter.readDashboard, { view: "overview" });
      runs.push(performance.now() - start);
      expect(overview).toMatchObject({ view: "overview", data: { heroes: expect.arrayContaining([
        expect.objectContaining({ key: "users", value: 1200, previous: 1130 }),
      ]) } });
    }
    const median = runs.sort((a, b) => a - b)[2];
    console.info(`Synthetic admin overview median: ${median.toFixed(1)}ms (5 reads)`);
    expect(median).toBeLessThan(300);
  });

  it("records only aggregate telemetry and reads it without exposing identifiers", async () => {
    const { operator, db, now } = await seed();
    await db.mutation(internal.adminDaily.recordMcpCall, {
      day: dayKey(now), hour: Math.floor(now / 3_600_000), shard: 3,
      tool: "get_move_brief", client: "dynamic", durationMs: 47, outcome: "ok",
    });
    const data = await operator.query(internal.adminCommandCenter.readDashboard, { view: "ai" });
    expect(data).toMatchObject({ view: "ai", data: { totals: { calls24h: 1, calls7d: 1, p50Ms: 50 },
      byTool: [{ tool: "moving_get_move_brief", calls: 1, errors: 0 }] } });
  });

  it("counts valid model labels case-insensitively and bounds new labels per telemetry shard", async () => {
    const { operator, db, now } = await seed();
    for (const reportedModel of ["GPT-4o", "gpt-4o", "gpt Bearer secret", ...Array.from({ length: 16 }, (_, n) => `gpt-${n}`)]) {
      await db.mutation(internal.adminDaily.recordMcpCall, {
        day: dayKey(now), hour: Math.floor(now / 3_600_000), shard: 3,
        tool: "get_move_brief", client: "dynamic", durationMs: 47, outcome: "ok", reportedModel,
      });
    }
    const result = await operator.query(internal.adminCommandCenter.readDashboard, { view: "ai" });
    expect(result).toMatchObject({ reportedModels: {
      models: expect.arrayContaining([{ label: "gpt-4o", calls: 2 }]), otherCalls: 2,
    } });
    expect(JSON.stringify(result)).not.toMatch(/bearer|secret/i);
  });

  it("reads model hints only from supported metadata fields and headers", () => {
    const headers = new Headers({ "X-AI-Model": "Grok 4", "X-MCP-Model": "Gemini 2.5", "X-Model": "GPT-4o" });
    expect(readReportedModel({ model: "Claude Sonnet 4" }, { model: "GPT-4o" }, headers)).toBe("Claude Sonnet 4");
    expect(readReportedModel({ model: "gpt-private@example.test" }, { agentModel: "Gemini 2.5" }, headers)).toBe("Gemini 2.5");
    expect(readReportedModel({ "io.modelcontextprotocol/clientInfo": { model: "GPT-4o mini" } }, null, headers)).toBe("GPT-4o mini");
    expect(readReportedModel({ freeText: "GPT-4o" }, [], headers)).toBe("Grok 4");
    headers.delete("X-AI-Model");
    expect(readReportedModel(undefined, undefined, headers)).toBe("Gemini 2.5");
    headers.delete("X-MCP-Model");
    expect(readReportedModel(undefined, undefined, headers)).toBe("GPT-4o");
    for (const model of ["gpt-\u0000", "gpt sk-live", "gpt-1234567890123", `gpt-${"a ".repeat(40)}`]) {
      expect(readReportedModel({ model }, {}, new Headers())).toBeUndefined();
    }
  });

  it("keeps the new functions guarded and the site inventory in parity with app routes and MCP", () => {
    expect(findUnguardedExports(source("convex/adminCommandCenter.ts"), "requireAdmin")).toEqual([]);
    const routes = readdirSync("src/app", { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => /(?:^|\/)page\.tsx?$/.test(file))
      .map((file) => "/" + file.split("/").slice(0, -1).filter((segment) => !segment.startsWith("(")).join("/"))
      .sort();
    expect(story.pages).toEqual(routes);
    const apiTools: { name: string }[] = [];
    registerTools({ registerTool: (name: string) => apiTools.push({ name }) }, {});
    const apiNames = listMovingToolNames({ result: { tools: apiTools } }, true).result.tools.map(({ name }: { name: string }) => name);
    const expected = [...new Set([
      ...STATELESS_MOVING_TOOL_NAMES.map((name) => listedMovingToolName(name)),
      ...legacyTools.filter(({ name }) => effectiveLegacyScopeForTool(name)).map(({ name }) => `moving_${name}`),
      ...apiNames,
    ])].sort();
    expect(config.mcpTools).toEqual(expected);
    expect(story.mcpTools.map(({ name }) => name)).toEqual(expected);
    expect(story.proGates).toEqual(config.proGates);
    expect(story.extras.length).toBeGreaterThanOrEqual(6);
    expect(readdirSync("convex", { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.[jt]sx?$/.test(entry.name))
      .filter((entry) => !/^[A-Za-z0-9_.]+$/.test(entry.name))).toEqual([]);
  });
});
