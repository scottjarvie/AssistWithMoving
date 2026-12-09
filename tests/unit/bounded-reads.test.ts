// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";

import { api, internal } from "../../convex/_generated/api";
import { adminHouseholdDerivedFields, splitCapped } from "../../convex/admin";
import type { Id } from "../../convex/_generated/dataModel";
import { generateItemCode } from "../../convex/items";
import { cappedFields, takeBounded, truncatedKeys } from "../../convex/lib/boundedRead";
import { apiRateLimitWindowRetentionMs } from "../../convex/lib/observability";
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
  overrides: { status?: "active" | "packed"; room?: string; updatedAt?: number } = {},
) {
  return await ctx.db.insert("items", { householdId: ids.householdId, moveId: ids.moveId, code, name: code ?? "Uncoded", normalizedName: (code ?? "uncoded").toLowerCase(), room: overrides.room ?? "Kitchen", destinationRoom: "", category: "Misc", description: "", disposition: "take", status: overrides.status ?? "active", quantity: 1, needsReview: false, condition: "unknown", weightConfidence: "none", volumeConfidence: "none", fragility: "low", stackable: false, hazardousFlag: false, highValue: false, requiresPersonalTransport: false, planningDefaultKeys: [], reviewFlags: [], aiTags: [], createdVia: "manual", updatedByUserId: ids.userId, createdByUserId: ids.userId, createdAt: 1, updatedAt: overrides.updatedAt ?? 1 });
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
    const capped = await takeBounded({ take: async (n) => rows.slice(0, n) }, 3);
    expect(capped).toEqual({ rows: [1, 2, 3], truncated: true });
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
});
