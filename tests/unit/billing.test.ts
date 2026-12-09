import { describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import type { QueryCtx } from "../../convex/_generated/server";

import {
  billingProviderDecision,
  billingTierDefinition,
  defaultBillingTier,
  evaluateEntitlement,
  normalizeBillingTier,
  tierDefinitions,
  usagePercent,
  type UsageSnapshot,
  checkHouseholdEntitlementUsage,
  entitlementReadCeiling,
  usageSnapshotForHousehold,
  usageSnapshotScanCaps,
  usageSnapshotWithCoverageForHousehold,
} from "../../convex/lib/billing";

const emptyUsage: UsageSnapshot = {
  activeMoves: 0,
  photoCount: 0,
  photoStorageBytes: 0,
  aiJobsMonthly: 0,
  aiEstimatedCentsMonthly: 0,
  exportJobsMonthly: 0,
  apiCallsMonthly: 0,
  activeApiKeys: 0,
  activeShareLinks: 0,
};

describe("billing readiness helpers", () => {
  it("uses a generous non-billing launch default", () => {
    expect(defaultBillingTier).toBe("launch");
    expect(tierDefinitions.launch.limits.activeMoves).toBeGreaterThan(2);
    expect(tierDefinitions.launch.limits.apiCallsMonthly).toBeGreaterThan(1000);
  });

  it("evaluates limits with an increment", () => {
    const usage = { ...emptyUsage, activeMoves: 2 };
    const result = evaluateEntitlement(
      usage,
      tierDefinitions.free.limits,
      "activeMoves",
      1
    );

    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("activeMoves");
  });

  it("allows unlimited internal tiers", () => {
    const usage = { ...emptyUsage, activeMoves: 1_000_000 };
    const result = evaluateEntitlement(
      usage,
      tierDefinitions.unlimited.limits,
      "activeMoves",
      1
    );

    expect(result.allowed).toBe(true);
    expect(result.percent).toBe(0);
  });

  it("normalizes valid tiers and rejects unknown tiers", () => {
    expect(normalizeBillingTier("pro")).toBe("pro");
    expect(() => normalizeBillingTier("enterprise")).toThrow(
      "Unknown billing tier"
    );
  });

  it("reports usage percentages without exceeding display bounds", () => {
    expect(usagePercent(5, 10)).toBe(50);
    expect(usagePercent(20, 10)).toBe(200);
    expect(usagePercent(5, Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("keeps payment activation outside the code default", () => {
    expect(billingProviderDecision.activeProvider).toBe("none");
    expect(billingProviderDecision.candidates).toContain("stripe");
    expect(billingProviderDecision.note).toContain(
      "Payment collection is intentionally inactive"
    );
    expect(billingTierDefinition("launch").label).toContain("Launch");
  });

  it("uses launch-ready tier copy without placeholder wording", () => {
    const copy = Object.values(tierDefinitions)
      .flatMap((definition) => [definition.label, definition.description])
      .join(" ");

    expect(copy).not.toMatch(/placeholder/i);
    expect(billingTierDefinition("plus").label).toBe("Plus household");
    expect(billingTierDefinition("pro").label).toBe("Pro operations");
  });

  it("excludes expired stored-active keys from entitlement usage", async () => {
    const now = Date.now();
    const recordsByTable: Record<string, unknown[]> = {
      apiKeys: [
        { status: "active", expiresAt: now - 1 },
        { status: "active", expiresAt: now + 60_000 },
        { status: "revoked", expiresAt: now + 60_000 },
      ],
    };
    const query = vi.fn((table: string) => ({
      withIndex: vi.fn(() => ({
        collect: vi.fn().mockResolvedValue(recordsByTable[table] ?? []),
        take: vi.fn(async (n: number) => (recordsByTable[table] ?? []).slice(0, n)),
      })),
    }));
    const ctx = { db: { query } } as unknown as QueryCtx;

    const usage = await usageSnapshotForHousehold(
      ctx,
      "household_123" as Id<"households">,
      now,
    );

    expect(usage.activeApiKeys).toBe(1);
  });

  it("reports capped usage dimensions as lower bounds instead of reading unbounded", async () => {
    const now = Date.now();
    const photos = Array.from(
      { length: usageSnapshotScanCaps.photos + 5 },
      () => ({ sizeBytes: 10 }),
    );
    const take = vi.fn(async (n: number) => photos.slice(0, n));
    const query = vi.fn((table: string) => ({
      withIndex: vi.fn(() => ({
        collect: vi.fn(() => {
          throw new Error(`unbounded collect on ${table}`);
        }),
        take: table === "itemPhotos" ? take : vi.fn().mockResolvedValue([]),
      })),
    }));
    const ctx = { db: { query } } as unknown as QueryCtx;

    const result = await usageSnapshotWithCoverageForHousehold(
      ctx,
      "household_123" as Id<"households">,
      now,
    );

    expect(result.usage.photoCount).toBe(usageSnapshotScanCaps.photos);
    expect(result.truncatedDimensions).toEqual(["photoCount", "photoStorageBytes"]);
    expect(take).toHaveBeenCalledWith(usageSnapshotScanCaps.photos + 1);
  });

  describe("entitlement enforcement reads only the checked dimension, exactly", () => {
    function ctxWith(table: string, rows: unknown[]) {
      const queried: string[] = [];
      const query = vi.fn((name: string) => {
        queried.push(name);
        return {
          withIndex: vi.fn(() => ({
            collect: vi.fn(() => {
              throw new Error("unbounded collect");
            }),
            take: vi.fn(async (n: number) => (name === table ? rows : []).slice(0, n)),
          })),
        };
      });
      return { ctx: { db: { query } } as unknown as QueryCtx, queried };
    }
    const householdId = "household_123" as Id<"households">;

    it("refuses the 10,001st Launch photo even past the old 4,000-row snapshot cap", async () => {
      const photos = Array.from({ length: 10_000 }, () => ({ sizeBytes: 1 }));
      const { ctx, queried } = ctxWith("itemPhotos", photos);
      const result = await checkHouseholdEntitlementUsage(ctx, {
        householdId,
        dimension: "photoCount",
        limit: billingTierDefinition("launch").limits.photoCount,
        increment: 1,
      });
      expect(result).toMatchObject({ allowed: false, used: 10_000, exact: true });
      expect(queried).toEqual(["itemPhotos"]);
    });

    it("allows when the exact count is under the limit", async () => {
      const photos = Array.from({ length: 4_500 }, () => ({ sizeBytes: 1 }));
      const { ctx } = ctxWith("itemPhotos", photos);
      const result = await checkHouseholdEntitlementUsage(ctx, {
        householdId,
        dimension: "photoCount",
        limit: 10_000,
        increment: 1,
      });
      expect(result).toMatchObject({ allowed: true, used: 4_500, exact: true });
    });

    it("refuses instead of guessing when the rows run past the read ceiling", async () => {
      const photos = Array.from({ length: entitlementReadCeiling + 5 }, () => ({ sizeBytes: 1 }));
      const { ctx } = ctxWith("itemPhotos", photos);
      const result = await checkHouseholdEntitlementUsage(ctx, {
        householdId,
        dimension: "photoCount",
        limit: 25_000,
        increment: 1,
      });
      expect(result.allowed).toBe(false);
      expect(result.exact).toBe(false);
      expect(result.reason).toContain("too large to count");
    });

    it("does not read anything for an unlimited dimension", async () => {
      const { ctx, queried } = ctxWith("itemPhotos", []);
      const result = await checkHouseholdEntitlementUsage(ctx, {
        householdId,
        dimension: "photoStorageBytes",
        limit: Number.POSITIVE_INFINITY,
        increment: 1,
      });
      expect(result.allowed).toBe(true);
      expect(queried).toEqual([]);
    });
  });
});
