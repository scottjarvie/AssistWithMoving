import { afterEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import {
  assertHouseholdEntitlement,
  tierDefinitions,
  type BillingTier,
} from "../../convex/lib/billing";
import { featureEnvironment } from "../../convex/lib/featureFlags";
import { accessFixture } from "../helpers/ai-access";

type EntitlementCase = {
  name: string;
  stored: BillingTier;
  expected: BillingTier;
  admin?: "role" | "email" | "disabled";
  pass?: "active" | "expired" | "revoked";
};

afterEach(() => vi.unstubAllEnvs());

describe("household billing status and enforcement", () => {
  it.each<EntitlementCase>([
    { name: "an active site admin", stored: "free", expected: "unlimited", admin: "role" },
    { name: "an admin configured by email", stored: "free", expected: "unlimited", admin: "email" },
    { name: "a disabled site admin", stored: "free", expected: "free", admin: "disabled" },
    { name: "an active Pro pass on Free", stored: "free", expected: "pro", pass: "active" },
    { name: "an active Pro pass on Launch", stored: "launch", expected: "pro", pass: "active" },
    { name: "an active Pro pass on Plus", stored: "plus", expected: "pro", pass: "active" },
    { name: "an active Pro pass on Pro", stored: "pro", expected: "pro", pass: "active" },
    { name: "an active Pro pass on Unlimited", stored: "unlimited", expected: "unlimited", pass: "active" },
    { name: "an expired Pro pass", stored: "free", expected: "free", pass: "expired" },
    { name: "a revoked Pro pass", stored: "launch", expected: "launch", pass: "revoked" },
  ])("uses $expected for $name", async ({ stored, expected, admin, pass }) => {
    vi.stubEnv("ADMIN_EMAILS", "billing-admin@example.com");
    const { t, person, userId, householdId } = await accessFixture();
    await t.run(async (ctx) => {
      const now = Date.now();
      if (admin === "email") {
        await ctx.db.patch(userId, { email: "billing-admin@example.com" });
      } else if (admin) {
        await ctx.db.patch(userId, { appRole: "admin", status: admin === "disabled" ? "disabled" : "active" });
      }
      if (pass) {
        await ctx.db.insert("proPasses", {
          userId: String(userId),
          email: null,
          grantedAt: now - 86_400_000,
          expiresAt: pass === "expired" ? now : now + 86_400_000,
          durationDays: 1,
          note: null,
          grantedBy: "test-admin",
          revokedAt: pass === "revoked" ? now : null,
        });
      }
      await ctx.db.insert("householdBillingProfiles", {
        householdId, tier: stored, provider: "none", status: "none", createdAt: now, updatedAt: now,
      });
      await ctx.db.insert("featureFlags", {
        key: "billingGates", enabled: true, environment: featureEnvironment(), createdAt: now, updatedAt: now,
      });
    });

    const limit = tierDefinitions[expected].limits.activeMoves;
    const status = await person.query(api.billing.statusForHousehold, { householdId });
    expect(status).toMatchObject({
      profile: { tier: stored },
      effectiveTier: expected,
      definition: { limits: { activeMoves: limit } },
      gatesEnabled: true,
    });

    const check = (increment: number) => t.run((ctx) =>
      assertHouseholdEntitlement(ctx, { householdId, dimension: "activeMoves", increment }),
    );
    // The fixture already has one active move.
    if (Number.isFinite(limit)) {
      await expect(check(limit - 1)).resolves.toBeNull();
      await expect(check(limit)).rejects.toThrow(/activeMoves limit/);
    } else {
      await expect(check(10_000)).resolves.toBeNull();
    }
  });
});
