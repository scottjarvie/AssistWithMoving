// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { generateItemCode } from "../../convex/items";
import { takeBounded, truncatedKeys } from "../../convex/lib/boundedRead";
import { formatItemCode } from "../../convex/lib/moveFields";
import schema from "../../convex/schema";

const modules = import.meta.glob("../../convex/**/*.ts");

async function moveFixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { clerkUserId: "bounded-reads", email: "bounded@example.test", name: "Bounded", appRole: "member", status: "active", createdAt: 1, updatedAt: 1, lastSeenAt: 1 });
    const householdId = await ctx.db.insert("households", { name: "Bounded", createdByUserId: userId, ownerUserId: userId, createdAt: 1, updatedAt: 1 });
    const moveId = await ctx.db.insert("moves", { householdId, title: "Bounded move", type: "local", status: "planning", unitSystem: "imperial", createdByUserId: userId, createdAt: 1, updatedAt: 1 });
    return { userId, householdId, moveId };
  });
  return { t, ...ids };
}

async function insertItem(
  ctx: Parameters<Parameters<Awaited<ReturnType<typeof moveFixture>>["t"]["run"]>[0]>[0],
  ids: { userId: Id<"users">; householdId: Id<"households">; moveId: Id<"moves"> },
  code: string | undefined,
) {
  await ctx.db.insert("items", { householdId: ids.householdId, moveId: ids.moveId, code, name: code ?? "Uncoded", normalizedName: (code ?? "uncoded").toLowerCase(), room: "Kitchen", destinationRoom: "", category: "Misc", description: "", disposition: "take", status: "active", quantity: 1, needsReview: false, condition: "unknown", weightConfidence: "none", volumeConfidence: "none", fragility: "low", stackable: false, hazardousFlag: false, highValue: false, requiresPersonalTransport: false, planningDefaultKeys: [], reviewFlags: [], aiTags: [], createdVia: "manual", updatedByUserId: ids.userId, createdByUserId: ids.userId, createdAt: 1, updatedAt: 1 });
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

  it("cleans up expired API rate-limit windows and keeps live ones", async () => {
    const f = await moveFixture();
    const now = Date.now();
    await f.t.run(async (ctx) => {
      const apiKeyId = await ctx.db.insert("apiKeys", { householdId: f.householdId, name: "Key", prefix: "mmk_test", tokenPreview: "synthetic", secretHash: "hash", scopes: [], status: "active", createdByUserId: f.userId, createdAt: 1, updatedAt: 1 });
      for (const windowEnd of [now - 10_000, now - 5_000, now + 60_000]) {
        await ctx.db.insert("apiRateLimitWindows", { householdId: f.householdId, apiKeyId, windowStart: windowEnd - 60_000, windowEnd, count: 1, limit: 10, lastAction: "GET", createdAt: now, updatedAt: now });
      }
    });
    const result = await f.t.mutation(internal.observability.cleanupExpiredRateLimitWindows, {});
    expect(result.deleted).toBe(2);
    const remaining = await f.t.run((ctx) => ctx.db.query("apiRateLimitWindows").collect());
    expect(remaining.map((window) => window.windowEnd)).toEqual([now + 60_000]);
  });
});
