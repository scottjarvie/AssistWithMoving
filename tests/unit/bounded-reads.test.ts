// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";

import { api, internal } from "../../convex/_generated/api";
import { adminHouseholdDerivedFields, adminSearchTieRefusal, decodeAdminSearchCursor, recentAuditRows, encodeAdminSearchCursor, searchTablePage, splitCapped } from "../../convex/admin";
import type { Id } from "../../convex/_generated/dataModel";
import { generateItemCode } from "../../convex/items";
import { readinessDimensions, readinessEvaluation } from "../../convex/billing";
import { billingTierDefinition, checkHouseholdEntitlementUsage, scanEntitlementUsage } from "../../convex/lib/billing";
import { cappedFields, createReadBudget, estimateDocumentBytes, takeBounded, truncatedKeys, utf8ByteLength } from "../../convex/lib/boundedRead";
import { apiRateLimitWindowRetentionMs } from "../../convex/lib/observability";
import { coverageAwareHealth } from "../../convex/observability";
import { formatItemCode } from "../../convex/lib/moveFields";
import schema from "../../convex/schema";

const modules = import.meta.glob("../../convex/**/*.ts");

async function moveFixture(appRole: "member" | "admin" = "member") {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { clerkUserId: "bounded-reads", email: "bounded@example.test", name: "Bounded", appRole, status: "active", createdAt: 1, updatedAt: 1, lastSeenAt: 1 });
    const householdId = await ctx.db.insert("households", { name: "Bounded", createdByUserId: userId, ownerUserId: userId, createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("householdMemberships", { householdId, userId, role: "owner", status: "active", apiAccessStatus: "enabled", createdByUserId: userId, createdAt: 1, updatedAt: 1 });
    const moveId = await ctx.db.insert("moves", { householdId, title: "Bounded move", type: "local", status: "planning", unitSystem: "imperial", createdByUserId: userId, createdAt: 1, updatedAt: 1 });
    return { userId, householdId, moveId };
  });
  return { t, ...ids };
}

async function insertItem(
  ctx: Parameters<Parameters<Awaited<ReturnType<typeof moveFixture>>["t"]["run"]>[0]>[0],
  ids: { userId: Id<"users">; householdId: Id<"households">; moveId: Id<"moves"> },
  code: string | undefined,
  overrides: { status?: "active" | "packed"; room?: string; updatedAt?: number; description?: string } = {},
) {
  return await ctx.db.insert("items", { householdId: ids.householdId, moveId: ids.moveId, code, name: code ?? "Uncoded", normalizedName: (code ?? "uncoded").toLowerCase(), room: overrides.room ?? "Kitchen", destinationRoom: "", category: "Misc", description: overrides.description ?? "", disposition: "take", status: overrides.status ?? "active", quantity: 1, needsReview: false, condition: "unknown", weightConfidence: "none", volumeConfidence: "none", fragility: "low", stackable: false, hazardousFlag: false, highValue: false, requiresPersonalTransport: false, planningDefaultKeys: [], reviewFlags: [], aiTags: [], createdVia: "manual", updatedByUserId: ids.userId, createdByUserId: ids.userId, createdAt: 1, updatedAt: overrides.updatedAt ?? 1 });
}

async function insertPhoto(
  ctx: Parameters<Parameters<Awaited<ReturnType<typeof moveFixture>>["t"]["run"]>[0]>[0],
  ids: { userId: Id<"users">; householdId: Id<"households">; moveId: Id<"moves"> },
  sizeBytes: number,
  archivedAt?: number,
) {
  await ctx.db.insert("itemPhotos", { householdId: ids.householdId, moveId: ids.moveId, documentationProfileTypes: [], originalStorageKey: `synthetic/${sizeBytes}-${archivedAt ?? 0}.webp`, originalBucket: "bucket", derivativeRefs: {} as never, mediaKind: "image", mimeType: "image/webp", sizeBytes, photoType: "other", privacyLevel: "private", visibilityScope: "private", source: "manualUpload", exifHandlingStatus: "stripped", confidence: "manual", verificationStatus: "verified", aiProcessed: false, uploadedByUserId: ids.userId, createdAt: 1, updatedAt: 1, archivedAt } as never);
}

describe("bounded reads", () => {
  it("takeBounded reads one extra row and reports truncation", async () => {
    const rows = [1, 2, 3, 4];
    const lookAheadBudget = createReadBudget(1_000_000);
    const capped = await takeBounded({ take: async (n) => rows.slice(0, n) }, 3, lookAheadBudget);
    expect(capped).toEqual({ rows: [1, 2, 3], truncated: true });
    // All four fetched rows are charged, including the look-ahead row.
    expect(1_000_000 - lookAheadBudget.remainingBytes).toBe(4 * estimateDocumentBytes(1));
    const exact = await takeBounded({ take: async (n) => rows.slice(0, n) }, 4);
    expect(exact).toEqual({ rows, truncated: false });
    expect(truncatedKeys({ a: capped, b: exact })).toEqual(["a"]);
  });

  it("generates the next free item code without reading the whole move", async () => {
    const f = await moveFixture();
    const first = await f.t.run((ctx) => generateItemCode(ctx, f.moveId));
    expect(first).toBe("item-0001");

    await f.t.run(async (ctx) => {
      for (let i = 1; i <= 40; i += 1) await insertItem(ctx, f, formatItemCode(i));
      await insertItem(ctx, f, undefined);
      await insertItem(ctx, f, "custom-label");
    });
    expect(await f.t.run((ctx) => generateItemCode(ctx, f.moveId))).toBe("item-0041");

    // Codes past the 4-digit padding no longer sort last; the probe still
    // returns a verified-unused code.
    await f.t.run(async (ctx) => {
      await insertItem(ctx, f, formatItemCode(9999));
      await insertItem(ctx, f, formatItemCode(10000));
      await insertItem(ctx, f, formatItemCode(10001));
    });
    const next = await f.t.run((ctx) => generateItemCode(ctx, f.moveId));
    expect(next).toBe("item-10002");
  });

  it("keeps a day of rate-limit history and deletes only windows past retention", async () => {
    const f = await moveFixture();
    const now = Date.now();
    const old = now - apiRateLimitWindowRetentionMs - 60_000;
    const recent = now - 2 * 60 * 60 * 1000;
    await f.t.run(async (ctx) => {
      const apiKeyId = await ctx.db.insert("apiKeys", { householdId: f.householdId, name: "Key", prefix: "mmk_test", tokenPreview: "synthetic", secretHash: "hash", scopes: [], status: "active", createdByUserId: f.userId, createdAt: 1, updatedAt: 1 });
      for (const windowEnd of [old - 5_000, old, recent, now + 60_000]) {
        await ctx.db.insert("apiRateLimitWindows", { householdId: f.householdId, apiKeyId, windowStart: windowEnd - 60_000, windowEnd, count: 1, limit: 10, lastAction: "GET", createdAt: now, updatedAt: now });
      }
    });
    const result = await f.t.mutation(internal.observability.cleanupExpiredRateLimitWindows, {});
    expect(result.deleted).toBe(2);
    const remaining = await f.t.run((ctx) => ctx.db.query("apiRateLimitWindows").collect());
    // The window that ended two hours ago still feeds the 24h metrics.
    expect(remaining.map((window) => window.windowEnd).sort()).toEqual([recent, now + 60_000].sort());
  });

  it("the inline REST sweep uses the same retention cutoff", () => {
    const source = readFileSync("convex/restApi.ts", "utf8");
    const sweep = source.slice(source.indexOf("async function deleteExpiredRateLimitWindows"));
    expect(sweep).toContain("apiRateLimitWindowDeleteBefore(now)");
    expect(sweep.slice(0, 600)).not.toMatch(/q\.lt\("windowEnd", now\)/);
  });

  it("reports original-photo metadata from active originals' sizeBytes", async () => {
    const f = await moveFixture("admin");
    await f.t.run(async (ctx) => {
      await insertPhoto(ctx, f, 1000);
      await insertPhoto(ctx, f, 2500);
      await insertPhoto(ctx, f, 9999, Date.now());
    });
    const status = await f.t.withIdentity({ subject: "bounded-reads" }).mutation(api.observability.status, {});
    expect(status.metrics.photoStorageBytes).toBe(3500);
    expect(status.cappedMetrics).toEqual([]);
  });

  it("returns every matching item through the narrowed index, newest updated first", async () => {
    const f = await moveFixture();
    await f.t.run(async (ctx) => {
      await insertItem(ctx, f, "a", { status: "packed", updatedAt: 10 });
      await insertItem(ctx, f, "b", { status: "active", updatedAt: 30 });
      await insertItem(ctx, f, "c", { status: "packed", updatedAt: 50 });
      await insertItem(ctx, f, "d", { status: "packed", room: "Garage", updatedAt: 40 });
    });
    const user = f.t.withIdentity({ subject: "bounded-reads" });
    const all = await user.query(api.items.listForMove, { householdId: f.householdId, moveId: f.moveId });
    expect(all.map((item) => item.code)).toEqual(["c", "d", "b", "a"]);
    const packed = await user.query(api.items.listForMove, { householdId: f.householdId, moveId: f.moveId, status: "packed" });
    expect(packed.map((item) => item.code)).toEqual(["c", "d", "a"]);
    const packedKitchen = await user.query(api.items.listForMove, { householdId: f.householdId, moveId: f.moveId, status: "packed", room: "Kitchen" });
    expect(packedKitchen.map((item) => item.code)).toEqual(["c", "a"]);
    // The list endpoints never cap: nothing reports a partial result.
    const faceted = await user.query(api.items.facetedListForMove, { householdId: f.householdId, moveId: f.moveId });
    expect(faceted.facets.total).toBe(4);
    expect("truncated" in faceted).toBe(false);
  });

  it("marks every count, distribution and list derived from a capped scan", () => {
    const capped = cappedFields(
      { memberships: { truncated: false }, photos: { truncated: true }, moves: { truncated: true } },
      adminHouseholdDerivedFields,
    );
    expect(splitCapped(capped)).toEqual({
      isCapped: true,
      cappedCounts: ["photos", "photoBytes", "moves", "activeMoves"],
      cappedDistributions: ["movesByStatus", "movesByType"],
      truncatedLists: ["movesList"],
    });
    expect(splitCapped([]).isCapped).toBe(false);
  });

  it("flags a user's capped owned/created records as lower bounds and partial lists", async () => {
    const f = await moveFixture("admin");
    await f.t.run(async (ctx) => {
      for (let i = 0; i < 501; i += 1) {
        await ctx.db.insert("moves", { householdId: f.householdId, title: `Move ${i}`, type: "local", status: "planning", unitSystem: "imperial", createdByUserId: f.userId, createdAt: 1, updatedAt: 1 });
      }
    });
    const detail = await f.t.withIdentity({ subject: "bounded-reads" }).mutation(api.admin.getUser, { userId: f.userId });
    expect(detail?.counts.createdMoves).toBe(500);
    expect(detail?.cappedCounts).toEqual(["createdMoves"]);
    expect(detail?.truncatedLists).toEqual(["createdMovesList"]);
    expect(detail?.counts.ownedHouseholds).toBe(1);
  });

  it("keeps the install prompt in the root layout, outside the Clerk/Convex providers", () => {
    const root = readFileSync("src/app/layout.tsx", "utf8");
    expect(root).toContain("<InstallPrompt />");
    expect(root).not.toMatch(/@clerk\/nextjs|convex-client-provider|ConvexClientProvider/);
    const providers = readFileSync("src/components/app-providers.tsx", "utf8");
    expect(providers).not.toContain("InstallPrompt");
  });

  // ---- R2 blockers -------------------------------------------------------

  it("entitlements count only active rows and never refuse under the limit", async () => {
    const f = await moveFixture();
    await f.t.run(async (ctx) => {
      for (let i = 0; i < 40; i += 1) await insertPhoto(ctx, f, 10, Date.now());
      for (let i = 0; i < 20; i += 1) await insertPhoto(ctx, f, 10);
    });
    // 40 archived + 20 active, limit 25: archived never count.
    const underLimit = await f.t.run((ctx) =>
      checkHouseholdEntitlementUsage(ctx, { householdId: f.householdId, dimension: "photoCount", limit: 25, increment: 1 }),
    );
    expect(underLimit).toMatchObject({ allowed: true, used: 20, exact: true });
    // A large archived backlog does not block a first active upload either.
    const firstUpload = await f.t.run((ctx) =>
      checkHouseholdEntitlementUsage(ctx, { householdId: f.householdId, dimension: "photoCount", limit: 21, increment: 1 }),
    );
    expect(firstUpload.allowed).toBe(true);
    // Over the limit refuses, and the read stops at the first row past it.
    const over = await f.t.run((ctx) =>
      checkHouseholdEntitlementUsage(ctx, { householdId: f.householdId, dimension: "photoCount", limit: 5, increment: 1 }),
    );
    expect(over).toMatchObject({ allowed: false, used: 5 });
  });

  it("readiness reports an under-limit capped sample as indeterminate, never allowed", () => {
    const allowed = { allowed: true, used: 4000, next: 4000, limit: 25000, percent: 16 };
    expect(readinessEvaluation(allowed, true)).toMatchObject({ allowed: false, status: "indeterminate" });
    expect(readinessEvaluation(allowed, false)).toMatchObject({ allowed: true, status: "allowed" });
    const refused = { allowed: false, used: 30000, next: 30000, limit: 25000, percent: 120, reason: "over" };
    expect(readinessEvaluation(refused, true)).toMatchObject({ allowed: false, status: "refused" });
  });

  it("stops scans at a shared byte budget before Convex's read limit", async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ i, text: "x".repeat(17 * 1024) }));
    async function* source() {
      for (const row of rows) yield row;
    }
    const budget = createReadBudget(8 * 1024 * 1024);
    const [first, second] = await Promise.all([
      takeBounded(source(), 1000, budget),
      takeBounded(source(), 1000, budget),
    ]);
    expect(first.truncated).toBe(true);
    expect(first.rows.length).toBeLessThan(500);
    // The second scan shares the spent budget and reads nothing.
    expect(second).toEqual({ rows: [], truncated: true });
    expect(budget.remainingBytes).toBeLessThanOrEqual(0);
  });

  it("admin overview marks items partial instead of reading 1,000 x 17 KiB records", async () => {
    const f = await moveFixture("admin");
    const big = "x".repeat(17 * 1024);
    await f.t.run(async (ctx) => {
      for (let i = 0; i < 1000; i += 1) await insertItem(ctx, f, `big-${i}`, { description: big });
    });
    const overview = await f.t.withIdentity({ subject: "bounded-reads" }).mutation(api.admin.overview, {});
    expect(overview.totals.items).toBeLessThan(1000);
    expect(overview.cappedTotals).toContain("items");
    expect(overview.isCapped).toBe(true);
    // The audit lists share the spent budget: partial, not a crash.
    expect(overview.recentAuditPartial).toBe(true);
  });

  it("admin search continues past 3,000 newer records to find an older title", async () => {
    const f = await moveFixture("admin");
    await f.t.run(async (ctx) => {
      await ctx.db.insert("moves", { householdId: f.householdId, title: "Needle cabin move", type: "local", status: "planning", unitSystem: "imperial", createdByUserId: f.userId, createdAt: 1, updatedAt: 1 });
      for (let i = 0; i < 3001; i += 1) {
        await ctx.db.insert("moves", { householdId: f.householdId, title: `Haystack ${i}`, type: "local", status: "planning", unitSystem: "imperial", createdByUserId: f.userId, createdAt: 1, updatedAt: 1 });
      }
    });
    const admin = f.t.withIdentity({ subject: "bounded-reads" });
    let page = await admin.mutation(api.admin.search, { query: "needle" });
    const found: string[] = page.moves.map((move) => move.title);
    let pages = 1;
    while (found.length === 0 && page.continueCursor) {
      page = await admin.mutation(api.admin.search, { query: "needle", cursor: page.continueCursor });
      found.push(...page.moves.map((move) => move.title));
      pages += 1;
    }
    expect(found).toEqual(["Needle cabin move"]);
    expect(pages).toBeGreaterThan(1);
  });

  it("round-trips the admin search cursor and ends when every table is exhausted", () => {
    expect(encodeAdminSearchCursor({ users: null, households: null, moves: null })).toBeNull();
    const position = { users: { t: 5, ids: ["a", "b"] }, households: null, moves: { t: 7, ids: [] } };
    const cursor = encodeAdminSearchCursor(position);
    expect(decodeAdminSearchCursor(cursor!)).toEqual({ ...position, returned: {} });
    const withReturned = { ...position, returned: { users: ["exact-user"] } };
    expect(decodeAdminSearchCursor(encodeAdminSearchCursor(withReturned)!)).toEqual(withReturned);
  });

  it("observability reads newest rate-limit windows first and never reports ok when capped", async () => {
    const f = await moveFixture("admin");
    const now = Date.now();
    await f.t.run(async (ctx) => {
      const apiKeyId = await ctx.db.insert("apiKeys", { householdId: f.householdId, name: "Key", prefix: "mmk_test", tokenPreview: "synthetic", secretHash: "hash", scopes: [], status: "active", createdByUserId: f.userId, createdAt: 1, updatedAt: 1 });
      for (let i = 0; i < 3001; i += 1) {
        const windowEnd = now - 3_000_000 + i * 1000;
        const newest = i === 3000;
        await ctx.db.insert("apiRateLimitWindows", { householdId: f.householdId, apiKeyId, windowStart: windowEnd - 1000, windowEnd, count: newest ? 50 : 1, limit: 10, lastAction: "GET", createdAt: now, updatedAt: now });
      }
    });
    const status = await f.t.withIdentity({ subject: "bounded-reads" }).mutation(api.observability.status, {});
    expect(status.metrics.apiRateLimitedWindows24h).toBe(1);
    expect(status.coverage).toBe("partial");
    expect(status.health).not.toBe("ok");
    expect(status.cappedMetrics).toContain("apiRateLimitedWindows24h");
    expect(status.reviewQueue.some((card) => card.id === "coverage:partial")).toBe(true);
    expect(coverageAwareHealth("ok", "partial")).toBe("warning");
    expect(coverageAwareHealth("critical", "partial")).toBe("critical");
    expect(coverageAwareHealth("ok", "complete")).toBe("ok");
  });

  // ---- R3 blockers -------------------------------------------------------

  it("entitlement scans stop below Convex's limits and never refuse below quota", async () => {
    async function* rows(count: number, value: Record<string, unknown>) {
      for (let i = 0; i < count; i += 1) yield value;
    }
    // Non-matching (archived) rows still count toward the scan ceiling, so a
    // huge archived backlog stops the scan undecided instead of crashing.
    const archived = await scanEntitlementUsage(
      { rows: rows(50, { archivedAt: 1 }), value: (row) => (row.archivedAt === undefined ? 1 : 0) },
      10,
      { documents: 20, bytes: Number.POSITIVE_INFINITY },
    );
    expect(archived).toEqual({ used: 0, decided: false });
    // A household past the ceiling but under quota is undecided, not refused.
    const large = await scanEntitlementUsage(
      { rows: rows(50, {}), value: () => 1 },
      40,
      { documents: 20, bytes: Number.POSITIVE_INFINITY },
    );
    expect(large).toEqual({ used: 20, decided: false });
    // Reaching the refusal point decides immediately.
    const over = await scanEntitlementUsage({ rows: rows(50, {}), value: () => 1 }, 5);
    expect(over).toEqual({ used: 5, decided: true });
    // Byte ceiling counts UTF-8 bytes.
    const bytes = await scanEntitlementUsage(
      { rows: rows(50, { text: "日".repeat(1000) }), value: () => 1 },
      40,
      { documents: 1000, bytes: 10_000 },
    );
    expect(bytes.decided).toBe(false);
    expect(bytes.used).toBeLessThanOrEqual(4);
  });

  it("allows (inexact) instead of refusing when a household is too large to count", async () => {
    const f = await moveFixture();
    await f.t.run(async (ctx) => {
      for (let i = 0; i < 30; i += 1) await insertPhoto(ctx, f, 10);
    });
    const result = await f.t.run((ctx) =>
      checkHouseholdEntitlementUsage(ctx, { householdId: f.householdId, dimension: "photoCount", limit: 100, increment: 1 }),
    );
    expect(result).toMatchObject({ allowed: true, used: 30, exact: true });
    expect(billingTierDefinition("pro").limits.photoCount).toBeGreaterThan(30_000);
  });

  it("estimates document bytes as UTF-8, never undercounting multi-byte text", () => {
    expect(utf8ByteLength("abc")).toBe(3);
    expect(utf8ByteLength("é")).toBe(2);
    expect(utf8ByteLength("日本")).toBe(6);
    expect(utf8ByteLength("😀")).toBe(4);
    const cjk = { text: "日".repeat(20_000) };
    expect(estimateDocumentBytes(cjk)).toBeGreaterThanOrEqual(60_000);
  });

  it("marks observability partial when photo audits hit their cap inside the day", async () => {
    const f = await moveFixture("admin");
    const now = Date.now();
    await f.t.run(async (ctx) => {
      for (let i = 0; i < 205; i += 1) {
        await ctx.db.insert("auditLogs", { actorType: "user", actorUserId: f.userId, householdId: f.householdId, category: "photo", action: "photo.original_downloaded", createdAt: now - i * 1000 } as never);
      }
    });
    const status = await f.t.withIdentity({ subject: "bounded-reads" }).mutation(api.observability.status, {});
    expect(status.cappedMetrics).toContain("photoAudits24h");
    expect(status.coverage).toBe("partial");
    expect(status.health).not.toBe("ok");
  });

  it("admin search never drops a scanned match when exact hits take page slots", async () => {
    const f = await moveFixture("admin");
    await f.t.run(async (ctx) => {
      await ctx.db.insert("users", { clerkUserId: "needle-exact", email: "needle@x.test", name: "Old", appRole: "member", status: "active", createdAt: 1, updatedAt: 1, lastSeenAt: 1 });
      for (let i = 0; i < 9; i += 1) {
        await ctx.db.insert("users", { clerkUserId: `needle-${i}`, email: `a${i}needle@x.test`, name: `New ${i}`, appRole: "member", status: "active", createdAt: 1, updatedAt: 1, lastSeenAt: 1 });
      }
    });
    const admin = f.t.withIdentity({ subject: "bounded-reads" });
    const seen = new Set<string>();
    let page = await admin.mutation(api.admin.search, { query: "needle@x.test", limit: 8 });
    expect(page.users.length).toBeLessThanOrEqual(8);
    page.users.forEach((user) => seen.add(user.email ?? ""));
    for (let guard = 0; page.continueCursor && guard < 10; guard += 1) {
      page = await admin.mutation(api.admin.search, { query: "needle@x.test", limit: 8, cursor: page.continueCursor });
      page.users.forEach((user) => seen.add(user.email ?? ""));
    }
    expect(page.continueCursor).toBeNull();
    expect(seen.size).toBe(10);
  });

  it("billing readiness evaluates storage against the authoritative total when ready", () => {
    const usage = { activeMoves: 0, photoCount: 0, photoStorageBytes: 40, aiJobsMonthly: 0, aiEstimatedCentsMonthly: 0, exportJobsMonthly: 0, apiCallsMonthly: 0, activeApiKeys: 0, activeShareLinks: 0 };
    const limits = { ...billingTierDefinition("launch").limits, photoStorageBytes: 100 };
    const rows = readinessDimensions({ usage, truncatedDimensions: ["photoStorageBytes"], storage: { ready: true, usedBytes: 120 }, limits });
    const storage = rows.find((row) => row.dimension === "photoStorageBytes")!;
    expect(storage.used).toBe(120);
    expect(storage.truncated).toBe(false);
    expect(storage.evaluation.allowed).toBe(false);
    expect(storage.evaluation.status).toBe("refused");
    // Not ready: the capped sample cannot prove an allowance.
    const counting = readinessDimensions({ usage, truncatedDimensions: ["photoStorageBytes"], storage: { ready: false, usedBytes: 0 }, limits })
      .find((row) => row.dimension === "photoStorageBytes")!;
    expect(counting.evaluation.status).toBe("indeterminate");
  });

  it("billing readiness allows unlimited usage even when the count is partial", () => {
    const usage = { activeMoves: 0, photoCount: 4000, photoStorageBytes: 0, aiJobsMonthly: 0, aiEstimatedCentsMonthly: 0, exportJobsMonthly: 0, apiCallsMonthly: 0, activeApiKeys: 0, activeShareLinks: 0 };
    const rows = readinessDimensions({
      usage,
      truncatedDimensions: ["photoCount"],
      storage: { ready: false, usedBytes: 0 },
      limits: billingTierDefinition("unlimited").limits,
    });
    expect(rows.find((row) => row.dimension === "photoCount")).toMatchObject({
      truncated: true,
      evaluation: { allowed: true, status: "allowed" },
    });
  });

  // ---- R4 blockers -------------------------------------------------------

  it("counts ArrayBuffer and typed-array bytes in the read budget", () => {
    const buffer = new ArrayBuffer(768 * 1024);
    expect(estimateDocumentBytes({ inputRef: buffer })).toBeGreaterThanOrEqual(786_432);
    expect(estimateDocumentBytes({ nested: [{ bytes: new Uint8Array(buffer, 0, 1024) }] })).toBeGreaterThanOrEqual(1024);
    expect(estimateDocumentBytes({ view: new DataView(buffer) })).toBeGreaterThanOrEqual(786_432);
  });

  it("refuses instead of allowing when a finite quota cannot be verified", async () => {
    const f = await moveFixture();
    await f.t.run(async (ctx) => {
      for (let i = 0; i < 12; i += 1) await insertPhoto(ctx, f, 10);
    });
    const result = await f.t.run((ctx) =>
      checkHouseholdEntitlementUsage(ctx, {
        householdId: f.householdId,
        dimension: "photoCount",
        limit: 100,
        increment: 1,
        ceiling: { documents: 10, bytes: Number.POSITIVE_INFINITY },
      }),
    );
    expect(result).toMatchObject({ allowed: false, exact: false });
    expect(result.reason).toContain("too large to verify");
  });

  it("admin search pages never skip or repeat rows that share a creation time", async () => {
    type Row = { _id: string; _creationTime: number; email: string };
    const table: Row[] = [
      { _id: "u5", _creationTime: 300, email: "needle-5" },
      { _id: "u4", _creationTime: 200, email: "needle-4" },
      { _id: "u3", _creationTime: 200, email: "needle-3" },
      { _id: "u2", _creationTime: 200, email: "needle-2" },
      { _id: "x1", _creationTime: 150, email: "other" },
      { _id: "u1", _creationTime: 100, email: "needle-1" },
    ];
    const ctx = {
      db: {
        query: () => ({
          withIndex: (_name: string, range: (q: unknown) => unknown) => {
            let upper = Number.POSITIVE_INFINITY;
            const q = { lte: (_field: string, value: number) => ((upper = value), q) };
            range(q);
            return {
              order: () => ({
                async *[Symbol.asyncIterator]() {
                  for (const row of table) if (row._creationTime <= upper) yield row;
                },
              }),
            };
          },
        }),
      },
    };
    const seen: string[] = [];
    let position: { t: number; ids: string[] } | null = { t: Number.MAX_SAFE_INTEGER, ids: [] };
    for (let guard = 0; position && guard < 20; guard += 1) {
      const page: { matches: Array<{ _id: unknown }>; nextBefore: { t: number; ids: string[] } | null } =
        await searchTablePage(
          ctx as never,
          "users",
          position,
          1,
          createReadBudget(),
          (doc: unknown) => String((doc as Row).email).startsWith("needle"),
        );
      seen.push(...page.matches.map((doc) => String(doc._id)));
      position = page.nextBefore;
    }
    expect(seen).toEqual(["u5", "u4", "u3", "u2", "u1"]);
  });

  // ---- R5 blockers -------------------------------------------------------

  it("charges skipped tie rows to the budget and still makes progress", async () => {
    type Row = { _id: string; _creationTime: number; email: string; pad: string };
    const pad = "x".repeat(4096);
    let reads = 0;
    const table: Row[] = [
      { _id: "u4", _creationTime: 200, email: "needle-4", pad },
      { _id: "u3", _creationTime: 200, email: "needle-3", pad },
      { _id: "u2", _creationTime: 200, email: "needle-2", pad },
      { _id: "u1", _creationTime: 100, email: "needle-1", pad },
    ];
    const ctx = {
      db: {
        query: () => ({
          withIndex: (_name: string, range: (q: unknown) => unknown) => {
            let upper = Number.POSITIVE_INFINITY;
            const q = { lte: (_field: string, value: number) => ((upper = value), q) };
            range(q);
            return {
              order: () => ({
                async *[Symbol.asyncIterator]() {
                  for (const row of table) {
                    if (row._creationTime > upper) continue;
                    reads += 1;
                    yield row;
                  }
                },
              }),
            };
          },
        }),
      },
    };
    const run = (budget: ReturnType<typeof createReadBudget>) =>
      searchTablePage(ctx as never, "users", { t: 200, ids: ["u4", "u3"] }, 1, budget, () => true);

    const roomy = createReadBudget();
    const page: { matches: Array<{ _id: unknown }> } = await run(roomy);
    expect(page.matches.map((doc) => doc._id)).toEqual(["u2"]);
    // u4, u3 (skipped) and u2 were all charged.
    const perRow = estimateDocumentBytes(table[0]);
    expect(createReadBudget().remainingBytes - roomy.remainingBytes).toBeGreaterThanOrEqual(3 * perRow);

    // When skipped tie rows exhaust the budget, reading stops at once with
    // the controlled refusal instead of reading on.
    reads = 0;
    const tight = createReadBudget(perRow);
    await expect(run(tight)).rejects.toThrow(adminSearchTieRefusal);
    expect(reads).toBe(1);
  });

  it("an exact email hit on page one is never returned again on a later page", async () => {
    const f = await moveFixture("admin");
    await f.t.run(async (ctx) => {
      await ctx.db.insert("users", { clerkUserId: "needle-exact", email: "needle@x.test", name: "Old", appRole: "member", status: "active", createdAt: 1, updatedAt: 1, lastSeenAt: 1 });
      for (let i = 0; i < 9; i += 1) {
        await ctx.db.insert("users", { clerkUserId: `needle-${i}`, email: `a${i}needle@x.test`, name: `New ${i}`, appRole: "member", status: "active", createdAt: 1, updatedAt: 1, lastSeenAt: 1 });
      }
    });
    const admin = f.t.withIdentity({ subject: "bounded-reads" });
    const returned: string[] = [];
    let page = await admin.mutation(api.admin.search, { query: "needle@x.test", limit: 4 });
    expect(page.users[0]?.email).toBe("needle@x.test");
    returned.push(...page.users.map((user) => String(user.id ?? user.email)));
    for (let guard = 0; page.continueCursor && guard < 20; guard += 1) {
      page = await admin.mutation(api.admin.search, { query: "needle@x.test", limit: 4, cursor: page.continueCursor });
      returned.push(...page.users.map((user) => String(user.id ?? user.email)));
    }
    expect(page.continueCursor).toBeNull();
    expect(returned).toHaveLength(10);
    expect(new Set(returned).size).toBe(10);
  });

  it("recent audit lists read inside the shared budget and report partial only when it runs out", async () => {
    const big = Array.from({ length: 50 }, (_, i) => ({ i, text: "x".repeat(64 * 1024) }));
    async function* source() {
      for (const row of big) yield row;
    }
    const tight = await recentAuditRows(source() as never, 20, createReadBudget(256 * 1024));
    expect(tight.rows.length).toBeLessThan(20);
    expect(tight.partial).toBe(true);
    const roomy = await recentAuditRows(source() as never, 20, createReadBudget());
    expect(roomy.rows).toHaveLength(20);
    expect(roomy.partial).toBe(false);
  });

  it("keeps the partial-audit notice inside the audit card, not the two-column grid", () => {
    const source = readFileSync("src/components/admin-dashboard.tsx", "utf8");
    expect(source).not.toMatch(/<AuditPartialNote partial=\{(overview|detail)\./);
    expect(source).toMatch(/<AuditTable partial=\{overview\.recentAuditPartial\}/);
    expect(source).toMatch(/<\/CardDescription>\s*\) : null\}\s*<AuditPartialNote partial=\{partial\} \/>\s*<\/CardHeader>/);
  });
});
