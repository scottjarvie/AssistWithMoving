import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { action, internalQuery, type QueryCtx } from "./_generated/server";
import { dayKey, DAY_MS, mcpLatencyBuckets, REPORTED_MODEL_PREFIX, snapshotTables } from "./adminDaily";
import { isConfiguredAdminEmail } from "./lib/admin";
import {
  evaluateAdminRoster, maskKeyPrefix, type AdminAiData, type AdminHealthData,
  type AdminHealthSignals, type AdminOverviewData, type AdminSiteExtraStat, type AdminUsageData, type AdminUserRow,
} from "./lib/adminCommandCenter/contract";
import { activeProPassForAccount, clerkSubjectDigest, isAccountDeleted, isClerkSubjectDeleted, isVerifiedEmailFor } from "./lib/proPassAccess";
import { adminForbidden, requireAdmin } from "./lib/liveAdmin";
import { signAdminProof } from "./lib/adminProof";
import { modelLabel } from "./lib/reportedModel";
import { readProPassCounts } from "./proPasses";
import { DEFAULT_PLAN_STORED_BYTES, effectiveLimits, LIMIT_NAMES, ownerReady } from "./lib/usageLimits/core";

const view = v.union(v.literal("overview"), v.literal("users"), v.literal("usage"),
  v.literal("ai"), v.literal("health"), v.literal("site"), v.literal("proPasses"), v.literal("operations"));
const args = { view, cursor: v.optional(v.string()) };
const records = [
  ["moves", "Moves"], ["items", "Inventory items"], ["boxes", "Boxes"], ["itemPhotos", "Evidence files"],
  ["moveSpaces", "Spaces"], ["transportResources", "Transport resources"], ["floorPlans", "Floor plans"],
  ["queueItems", "Queue work"],
] as const;
type View = typeof view.type;
type UsersPage = { users: AdminUserRow[]; nextCursor: string | null; totalCount: number | null };
type UsageWindow = {
  recordsByType: { type: string; label: string; total: number; added: number | null; daysReported: number }[];
  daily: AdminUsageData["daily"];
};
export type MovingUsageData = Pick<AdminUsageData, "generatedAt" | "topAccounts" | "failingUploads"> & {
  dataByPeriod: Record<"7d" | "30d", UsageWindow>;
  storage: { b2Bytes: number | null; measuredAt: number | null };
};
type ModelSummary = {
  models: { label: string; calls: number }[];
  otherCalls: number;
};
type AdminData = { generatedAt: number; signals: AdminHealthSignals } & (
  | { view: "overview"; data: AdminOverviewData }
  | { view: "users"; data: UsersPage }
  | { view: "usage"; data: MovingUsageData }
  | { view: "ai"; data: AdminAiData; reportedModels: ModelSummary }
  | { view: "health"; data: AdminHealthData }
  | { view: "site"; data: { extras: AdminSiteExtraStat[]; toolCalls: Record<string, number> } }
  | { view: "proPasses"; data: Awaited<ReturnType<typeof readProPassCounts>> }
  | { view: "operations"; data: null }
);
export type MovingAdminData = AdminData;

async function requireActiveAdmin(ctx: QueryCtx) {
  // The action has fetched live Clerk proof. Re-check the Moving account inside
  // the same snapshot that reads the dashboard, including deletion tombstones.
  const identity = await ctx.auth.getUserIdentity();
  if (!identity || await isClerkSubjectDeleted(ctx, identity.subject)) throw adminForbidden();
  const user = await ctx.db.query("users").withIndex("by_clerk_user_id",
    (q) => q.eq("clerkUserId", identity.subject)).unique();
  if (!user || user.status !== "active" || await isAccountDeleted(ctx, user._id)) throw adminForbidden();
  return user;
}

export const viewerIsAdmin = action({
  args: {},
  handler: async (ctx): Promise<boolean> => {
    try {
      await requireAdmin(ctx);
      return await ctx.runQuery(internal.adminCommandCenter.activeAdmin, {});
    } catch {
      return false;
    }
  },
});

export const operationsProof = action({
  args: {},
  handler: async (ctx): Promise<{ proof: string; expiresAt: number }> => {
    const { admin } = await requireAdmin(ctx);
    if (!admin) throw adminForbidden();
    await ctx.runQuery(internal.adminCommandCenter.activeAdmin, {});
    const proof = await signAdminProof(admin.subject, admin.sessionId);
    if (!proof) throw adminForbidden();
    return proof;
  },
});

export const activeAdmin = internalQuery({
  args: {},
  handler: async (ctx) => {
    await requireActiveAdmin(ctx);
    return true;
  },
});

export const dashboard = action({
  args,
  handler: async (ctx, request): Promise<AdminData> => {
    const { admin } = await requireAdmin(ctx);
    return ctx.runQuery(internal.adminCommandCenter.readDashboard, {
      ...request, viewerPrimaryEmail: admin?.primaryEmail,
    });
  },
});

const count = (rows: readonly Doc<"adminDaily">[], key: string) =>
  rows.reduce((total, row) => total + (row.values[key] ?? 0), 0);

function summarizeMcp(rows: Doc<"adminDaily">[], now: number) {
  const since = Math.floor((now - DAY_MS) / 3_600_000);
  const totalByHour = (prefix: string) => rows.reduce((sum, row) =>
    sum + Object.entries(row.values).reduce((n, [key, value]) =>
      n + (key.startsWith(prefix) && Number(key.slice(prefix.length)) > since ? value : 0), 0), 0);
  const byPrefix = (prefix: string) => {
    const totals = new Map<string, number>();
    for (const row of rows) for (const [key, value] of Object.entries(row.values)) {
      if (key.startsWith(prefix)) {
        const name = key.slice(prefix.length);
        totals.set(name, (totals.get(name) ?? 0) + value);
      }
    }
    return [...totals].sort((a, b) => b[1] - a[1]);
  };
  const byTool = byPrefix("tool_").map(([tool, calls]) => ({
    tool: `moving_${tool}`, calls, errors: count(rows, `toolError_${tool}`),
  }));
  const calls7d = byTool.reduce((sum, entry) => sum + entry.calls, 0);
  const modelTotals = byPrefix(REPORTED_MODEL_PREFIX)
    .filter(([label]) => modelLabel(label))
    .map(([label, calls]) => ({ label, calls }));
  const reportedModels = {
    models: modelTotals.slice(0, 15),
    otherCalls: count(rows, "reportedModelOverflow") + modelTotals.slice(15).reduce((sum, model) => sum + model.calls, 0),
  };
  const percentile = (percent: number) => {
    if (!calls7d) return null;
    let cumulative = 0;
    for (const bucket of mcpLatencyBuckets) {
      cumulative += count(rows, `latency_${bucket}`);
      if (cumulative >= calls7d * percent) return bucket;
    }
    return null;
  };
  const daily = [...new Set(rows.map((row) => row.day))].sort().map((day) => ({
    day, value: rows.filter((row) => row.day === day).reduce((sum, row) =>
      sum + Object.entries(row.values).reduce((total, [key, value]) => total + (key.startsWith("calls_") ? value : 0), 0), 0),
  }));
  return {
    byTool, daily, reportedModels,
    byClient: byPrefix("client_").map(([client, calls]) => ({ client: `OAuth: ${client}`, calls, lastSeenAt: null })),
    calls24h: totalByHour("calls_"), errors24h: totalByHour("errors_"), calls7d,
    errorRate7d: calls7d ? byTool.reduce((sum, entry) => sum + entry.errors, 0) / calls7d : 0,
    refusalRate7d: calls7d ? count(rows, "refused") / calls7d : 0,
    p50Ms: percentile(0.5), p95Ms: percentile(0.95),
  };
}

async function accountLabel(user: Doc<"users">) {
  const id = (await clerkSubjectDigest(user.clerkUserId)).slice(0, 16);
  return { id, label: `Account ${id.slice(0, 8)}` };
}

function usageWindow(rollups: Doc<"adminDaily">[], todayAt: number, days: number): UsageWindow {
  // Each snapshot's "added" count covers the previous UTC day.
  const firstSnapshot = dayKey(todayAt - (days - 1) * DAY_MS);
  const history = records.flatMap(([type, label]) => {
    const series = rollups.filter((row) => row.metric === type);
    const latest = series.at(-1);
    if (!latest) return [];
    const rows = series.filter((row) => row.day >= firstSnapshot);
    const points = rows.map((row) => ({ day: dayKey(Date.parse(row.day) - DAY_MS), value: row.values.added }));
    return [{ type, label, total: latest.values.total, points }];
  });
  return {
    recordsByType: history.map(({ points, ...record }) => ({
      ...record, added: points.length ? points.reduce((total, point) => total + point.value, 0) : null,
      daysReported: points.length,
    })),
    daily: history.filter(({ type, points }) => points.length && records.slice(0, 4).some(([metric]) => metric === type))
      .map(({ type, label, points }) => ({ metric: type, label: `New ${label.toLowerCase()}`, points })),
  };
}

const MAX_OWNED_HOUSEHOLDS_COUNT = 64;

async function accountDetails(ctx: QueryCtx, user: Doc<"users">, now: number, adminId: Doc<"users">["_id"]) {
  const [identity, counter, override, households, pass, connections, site] = await Promise.all([
    accountLabel(user),
    ctx.db.query("usageCounters").withIndex("by_owner", (q) => q.eq("ownerId", user._id)).unique(),
    ctx.db.query("usageLimitOverrides").withIndex("by_owner", (q) => q.eq("ownerId", user._id)).unique(),
    ctx.db.query("households").withIndex("by_owner", (q) => q.eq("ownerUserId", user._id)).take(MAX_OWNED_HOUSEHOLDS_COUNT + 1),
    activeProPassForAccount(ctx, user, now),
    ctx.db.query("aiAccessConnections").withIndex("by_owner_current",
      (q) => q.eq("ownerUserId", user._id).eq("isCurrent", true)).take(100),
    ctx.db.query("usageLimitSettings").withIndex("by_key", (q) => q.eq("key", "site")).unique(),
  ]);
  const profiles = await Promise.all(households.slice(0, 10).map((household) =>
    ctx.db.query("householdBillingProfiles").withIndex("by_household", (q) => q.eq("householdId", household._id)).unique()));
  const plan = user._id === adminId ? "admin" : pass || profiles.some((profile) =>
    profile && profile.tier !== "free") ? "pro" : "free";
  const householdsLabel = households.length > MAX_OWNED_HOUSEHOLDS_COUNT
    ? "Owned households (at least)" : "Owned households";
  const row: AdminUserRow = {
    id: identity.id, displayName: identity.label, email: null, plan,
    joinedAt: user.createdAt, lastSeenAt: user.lastSeenAt,
    recordCount: households.length,
    recordCounts: { [householdsLabel]: households.length },
    // The shared Users formatter shows an em dash for an unavailable measurement.
    storedBytes: ownerReady(counter, site) ? counter?.storedBytes ?? 0 : Number.NaN,
    quotaBytes: effectiveLimits({ ...site, planStoredBytes: { ...DEFAULT_PLAN_STORED_BYTES, ...site?.planStoredBytes } },
      override, plan === "admin" ? "pro" : plan).limits.storedBytesPerUser,
    aiConnections: connections.length,
  };
  return row;
}

export const readDashboard = internalQuery({
  args: { ...args, viewerPrimaryEmail: v.optional(v.string()) },
  handler: async (ctx, request): Promise<AdminData> => {
    const admin = await requireActiveAdmin(ctx);
    const now = Date.now();
    const today = dayKey(now);
    const since = dayKey(now - 30 * DAY_MS);
    const [rollups, telemetry, configuredAccounts] = await Promise.all([
      Promise.all(snapshotTables.map((table) => ctx.db.query("adminDaily").withIndex("by_metric_day",
        (q) => q.eq("metric", table).gte("day", since).lte("day", today)).take(31))).then((pages) => pages.flat()),
      ctx.db.query("adminDaily").withIndex("by_metric_day", (q) => q.eq("metric", "mcp").gte("day", dayKey(now - 6 * DAY_MS)).lte("day", today)).take(224),
      ctx.db.query("users").withIndex("by_role_status", (q) => q.eq("appRole", "admin").eq("status", "active")).take(16),
    ]);
    const rosterRows = configuredAccounts.filter((user) => user._id !== admin._id && isConfiguredAdminEmail(user.email));
    const roster = evaluateAdminRoster(await Promise.all([admin, ...rosterRows].map(async (user) => ({
      ...await accountLabel(user), source: user._id === admin._id ? "Verified by Clerk" : "Configured Moving account",
      email: user._id === admin._id ? request.viewerPrimaryEmail
        : await isVerifiedEmailFor(ctx, user._id, user.email) ? user.email : undefined,
      since: user.createdAt,
    }))));
    const mcp = summarizeMcp(telemetry, now);
    const latest = (metric: string) => rollups.findLast((row) => row.metric === metric);
    const users = latest("users")?.values.total ?? null;
    const storage = latest("usageCounters")?.values.bytes ?? null;
    const signals: AdminHealthSignals = {
      users: users === null ? null : { accounts: users, admins: roster.count },
      storage: storage === null ? null : { usedBytes: storage, quotaBytes: null },
      ai: telemetry.length ? { calls24h: mcp.calls24h, errors24h: mcp.errors24h } : null,
      errors: telemetry.length ? { last24h: mcp.errors24h } : null,
    };
    const base = { generatedAt: now, signals };
    switch (request.view) {
      case "overview": {
        const heroes: Array<AdminOverviewData["heroes"][number]> = [
          ["users", "Active accounts", "users"], ["moves", "Moves", "usage"],
          ["items", "Inventory items", "usage"], ["itemPhotos", "Evidence files", "usage"],
          ["boxes", "Boxes", "usage"],
        ].flatMap(([key, label, href]) => {
          const series = rollups.filter((row) => row.metric === key);
          const current = series.at(-1);
          if (!current) return [];
          return [{ key, label, value: current.values.total, href: `/admin/${href}`,
            previous: series.findLast((row) => row.day <= dayKey(Date.parse(current.day) - 7 * DAY_MS))?.values.total,
            series: series.map((row) => row.values.total) }];
        });
        if (storage !== null) {
          const history = rollups.filter((row) => row.metric === "usageCounters");
          const before = history.findLast((row) => row.day <= dayKey(now - 7 * DAY_MS));
          heroes.push({ key: "storage", label: "B2 bytes counted", value: storage, format: "bytes",
            href: "usage", previous: before?.values.bytes, series: history.map((row) => row.values.bytes) });
        }
        if (telemetry.length) heroes.push({ key: "mcp", label: "OAuth MCP calls", href: "ai",
          value: mcp.calls7d, series: mcp.daily.map((point) => point.value), hint: "Last 7 UTC days" });
        return { ...base, view: "overview", data: { generatedAt: now, heroes, roster,
          activity: rollups.filter((row) => (row.metric === "users" || row.metric === "itemPhotos") && row.values.added > 0)
            .sort((a, b) => b.values.asOf - a.values.asOf).slice(0, 7)
            .map((row) => ({ id: `${row.day}-${row.metric}`, at: row.values.asOf,
              kind: row.metric === "users" ? "signup" : "upload",
              title: `${row.values.added} new ${row.metric === "users" ? "accounts" : "evidence files"}` })) } };
      }
      case "users": {
        const page = await ctx.db.query("users").withIndex("by_status", (q) => q.eq("status", "active"))
          .order("desc").paginate({ cursor: request.cursor ?? null, numItems: 16, maximumRowsRead: 32 });
        const active = await Promise.all(page.page.map(async (user) => await isAccountDeleted(ctx, user._id) ? null : user));
        return { ...base, view: "users", data: {
          nextCursor: page.isDone ? null : page.continueCursor, totalCount: users,
          users: await Promise.all(active.filter((user) => user !== null).map((user) => accountDetails(ctx, user, now, admin._id))),
        } };
      }
      case "usage": {
        const [failed, stuck, top] = await Promise.all([
          ctx.db.query("photoUploadSessions").withIndex("by_status_expires", (q) => q.eq("status", "failed")).order("desc").take(12),
          ctx.db.query("photoUploadSessions").withIndex("by_status_cleanup_expires", (q) =>
            q.eq("status", "authorized").eq("cleanupCompletedAt", undefined).lt("expiresAt", now)).order("desc").take(12),
          ctx.db.query("usageCounters").withIndex("by_ready_bytes", (q) => q.eq("ready", true)).order("desc").take(20),
        ]);
        const topAccounts = await Promise.all(top.map(async (counter) => {
          const userId = ctx.db.normalizeId("users", counter.ownerId);
          const user = userId ? await ctx.db.get(userId) : null;
          if (!user || user.status !== "active" || await isAccountDeleted(ctx, user._id)) return null;
          const row = await accountDetails(ctx, user, now, admin._id);
          return { id: row.id, label: row.displayName, storedBytes: row.storedBytes, quotaBytes: row.quotaBytes, recordCount: row.recordCount };
        }));
        return { ...base, view: "usage", data: {
          generatedAt: now, storage: { b2Bytes: storage, measuredAt: latest("usageCounters")?.values.asOf ?? null },
          dataByPeriod: { "7d": usageWindow(rollups, now, 7), "30d": usageWindow(rollups, now, 30) },
          topAccounts: topAccounts.filter((user) => user !== null),
          failingUploads: [...failed, ...stuck].map((upload, i) => ({
            id: String(i), accountLabel: "Evidence upload", fileKind: upload.mediaKind,
            bytes: upload.expectedSizeBytes, startedAt: upload.createdAt,
            state: upload.status === "failed" ? "failed" : "stuck",
          })),
        } };
      }
      case "ai": {
        const [keys, connections] = await Promise.all([
          ctx.db.query("apiKeys").order("desc").take(20),
          ctx.db.query("aiAccessConnections").withIndex("by_current_kind",
            (q) => q.eq("isCurrent", true).eq("kind", "oauth")).order("desc").take(20),
        ]);
        return { ...base, view: "ai", reportedModels: mcp.reportedModels, data: {
          generatedAt: now, totals: { calls24h: mcp.calls24h, calls7d: mcp.calls7d, errorRate7d: mcp.errorRate7d,
            refusalRate7d: mcp.refusalRate7d, p50Ms: mcp.p50Ms, p95Ms: mcp.p95Ms },
          byTool: mcp.byTool, byClient: mcp.byClient, daily: mcp.daily, imports: [],
          keys: [
            ...keys.map((key, i) => ({ id: `key-${i}`, label: "API key", prefix: maskKeyPrefix("mmk_"),
              kind: "api_key" as const, createdAt: key.createdAt, lastUsedAt: key.lastUsedAt ?? null })),
            ...connections.map((connection, i) => ({ id: `grant-${i}`, label: "OAuth connection", prefix: maskKeyPrefix(null),
              kind: "oauth_grant" as const, createdAt: connection.createdAt, lastUsedAt: connection.lastUsedAt ?? null })),
          ],
        } };
      }
      case "health": {
        const [failed, running, rateEvents, recount] = await Promise.all([
          ctx.db.query("aiJobs").withIndex("by_status_updated", (q) => q.eq("status", "failed").gte("updatedAt", now - 7 * DAY_MS)).order("desc").take(30),
          ctx.db.query("aiJobs").withIndex("by_status_updated", (q) => q.eq("status", "running").lt("updatedAt", now - 3_600_000)).take(30),
          ctx.db.query("usageLimitEvents").withIndex("by_at", (q) => q.gte("at", now - DAY_MS)).order("desc").take(100),
          ctx.db.query("usageRecountRuns").order("desc").first(),
        ]);
        return { ...base, view: "health", data: {
          generatedAt: now, errorsByFunction: mcp.byTool.filter((entry) => entry.errors > 0).map((entry) => ({
            fn: entry.tool, count24h: telemetry.reduce((total, row) => total + Object.entries(row.values).reduce((subtotal, [key, value]) => {
              const prefix = `hourError_${entry.tool.slice(7)}_`;
              return subtotal + (key.startsWith(prefix) && Number(key.slice(prefix.length)) > Math.floor((now - DAY_MS) / 3_600_000) ? value : 0);
            }, 0), 0),
            count7d: entry.errors, lastAt: null,
          })), jobs: [...failed, ...running].map((job, i) => ({
            id: String(i), name: job.type, state: job.status === "failed" ? "failed" : "stuck",
            since: job.updatedAt, attempts: job.retryCount + 1,
          })),
          crons: [
            { name: "Admin totals", schedule: "Daily at 00:10 UTC", lastRunAt: latest("users")?.values.asOf ?? null, lastStatus: users === null ? "never" : "ok" },
            { name: "Read-only storage reconciliation", schedule: "Sundays at 04:00 UTC", lastRunAt: recount?.updatedAt ?? null,
              lastStatus: !recount || recount.status === "running" ? "never" : recount.status === "done" ? "ok" : "failed" },
          ],
          rateLimitHits: LIMIT_NAMES.flatMap((bucket) => {
            const hits24h = rateEvents.filter((event) => event.mode === "on" && event.limit === bucket).length;
            return hits24h ? [{ bucket: rateEvents.length === 100 ? `${bucket} (latest 100 events)` : bucket, hits24h }] : [];
          }),
          deployment: { environment: "Moving", version: null, commit: null, deployedAt: null, state: "unknown" },
          uptime: [],
        } };
      }
      case "site":
        return { ...base, view: "site", data: {
          extras: records.map(([key, label]) => ({ key, label, value: latest(key)?.values.total ?? "Awaiting first rollup" })),
          toolCalls: Object.fromEntries(mcp.byTool.map(({ tool, calls }) => [tool, calls])),
        } };
      case "proPasses":
        return { ...base, view: "proPasses", data: await readProPassCounts(ctx, {}) };
      case "operations":
        return { ...base, view: request.view, data: null };
    }
  },
});

export type MovingAdminView = View;
