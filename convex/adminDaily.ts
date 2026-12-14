import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { adminDailyExpiredBefore } from "./lib/adminCommandCenter/convexGuard";
import { modelLabel } from "./lib/reportedModel";

export const DAY_MS = 86_400_000;
export const dayKey = (at: number) => new Date(at).toISOString().slice(0, 10);

export const snapshotTables = ["users", "households", "moves", "items", "boxes", "itemPhotos",
  "moveSpaces", "transportResources", "floorPlans", "queueItems", "usageCounters"] as const;
const tableValidator = v.union(
  v.literal("users"), v.literal("households"), v.literal("moves"), v.literal("items"),
  v.literal("boxes"), v.literal("itemPhotos"), v.literal("moveSpaces"),
  v.literal("transportResources"), v.literal("floorPlans"), v.literal("queueItems"), v.literal("usageCounters"),
);

function savedRow(table: typeof snapshotTables[number], row: Doc<typeof snapshotTables[number]>) {
  if (table === "users") return "status" in row && row.status === "active";
  if (table === "items") return "deletedAt" in row ? row.deletedAt === undefined : true;
  return !("archivedAt" in row) || row.archivedAt === undefined;
}

export const snapshot = internalMutation({
  args: {},
  handler: async (ctx) => {
    const asOf = Date.now();
    const day = dayKey(asOf);
    const expired = await ctx.db.query("adminDaily").withIndex("by_day_metric_shard",
      (q) => q.lt("day", adminDailyExpiredBefore(asOf))).take(512);
    for (const row of expired) await ctx.db.delete(row._id);
    for (const table of snapshotTables) {
      await ctx.scheduler.runAfter(0, internal.adminDaily.snapshotPage,
        { table, day, asOf, cursor: null, total: 0, added: 0, bytes: 0 });
    }
  },
});

export const snapshotPage = internalMutation({
  args: {
    table: tableValidator, day: v.string(), asOf: v.number(),
    cursor: v.union(v.null(), v.string()), total: v.number(), added: v.number(), bytes: v.number(),
  },
  handler: async (ctx, { table, day, asOf, cursor, total, added, bytes }) => {
    const dayStart = Date.parse(day);
    const page = await ctx.db.query(table).withIndex("by_creation_time", (q) => q.lt("_creationTime", asOf))
      .paginate({ cursor, numItems: 12, maximumRowsRead: 12, maximumBytesRead: 14_000_000 });
    for (const row of page.page) {
      if (!savedRow(table, row)) continue;
      total++;
      if (row._creationTime >= dayStart - DAY_MS && row._creationTime < dayStart) added++;
      if ("ready" in row && row.ready) bytes += row.storedBytes;
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.adminDaily.snapshotPage,
        { table, day, asOf, cursor: page.continueCursor, total, added, bytes });
      return;
    }
    const existing = await ctx.db.query("adminDaily").withIndex("by_day_metric_shard",
      (q) => q.eq("day", day).eq("metric", table).eq("shard", 0)).unique();
    const values = { total, added, bytes, asOf };
    if (!existing) await ctx.db.insert("adminDaily", { day, metric: table, shard: 0, values });
    else if (existing.values.asOf <= asOf) await ctx.db.patch(existing._id, { values });
  },
});

export const mcpLatencyBuckets = [25, 50, 100, 250, 500, 1000, 2500, 5000, 15000, 60000] as const;
export const REPORTED_MODEL_PREFIX = "reportedModel_";
const MAX_MODELS_PER_SHARD = 16;

export const recordMcpCall = internalMutation({
  args: {
    day: v.string(), hour: v.number(), shard: v.number(), tool: v.string(),
    client: v.union(v.literal("registered"), v.literal("dynamic"), v.literal("unknown")),
    outcome: v.union(v.literal("ok"), v.literal("error"), v.literal("refused")),
    durationMs: v.number(), reportedModel: v.optional(v.string()),
  },
  handler: async (ctx, { day, hour, shard, tool, client, outcome, durationMs, reportedModel }) => {
    if (!/^[a-z_]{1,50}$/.test(tool)) return;
    const metric = "mcp";
    const existing = await ctx.db.query("adminDaily").withIndex("by_day_metric_shard",
      (q) => q.eq("day", day).eq("metric", metric).eq("shard", shard)).unique();
    const values = { ...existing?.values };
    const bucket = mcpLatencyBuckets.find((threshold) => durationMs <= threshold) ?? mcpLatencyBuckets.at(-1);
    const counters = [`tool_${tool}`, `client_${client}`, `calls_${hour}`, `latency_${bucket}`];
    if (outcome !== "ok") counters.push(`errors_${hour}`, `toolError_${tool}`, `hourError_${tool}_${hour}`);
    if (outcome === "refused") counters.push("refused");
    const label = modelLabel(reportedModel)?.toLowerCase();
    if (label) {
      const key = `${REPORTED_MODEL_PREFIX}${label}`;
      // Keep the existing daily aggregate bounded even when callers vary their labels.
      counters.push(Object.hasOwn(values, key) ||
        Object.keys(values).filter((entry) => entry.startsWith(REPORTED_MODEL_PREFIX)).length < MAX_MODELS_PER_SHARD
        ? key : "reportedModelOverflow");
    }
    for (const counter of counters) values[counter] = (values[counter] ?? 0) + 1;
    if (existing) await ctx.db.patch(existing._id, { values });
    else await ctx.db.insert("adminDaily", { day, metric, shard, values });
  },
});
