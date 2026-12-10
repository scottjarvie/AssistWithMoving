import { adminProofArgs } from "./lib/adminProof";
import { summaryRawFor, storagePlan } from "./usageLimits";
import { effectiveLimits } from "./lib/usageLimits/core";
import { v } from "convex/values";

import { mutation, query } from "./_generated/server";
import { requireAppAdmin, recordAdminAccess } from "./lib/admin";
import { recordAuditEvent } from "./lib/audit";
import {
  billingGatesEnabled,
  billingProfileForHousehold,
  billingProviderDecision,
  billingTierDefinition,
  billingTiers,
  evaluateEntitlement,
  normalizeBillingTier,
  resolveHouseholdBillingTier,
  usageDimensions,
  usageSnapshotWithCoverageForHousehold,
  type EntitlementLimits,
  type UsageDimension,
  type UsageSnapshot,
} from "./lib/billing";
import { requireHouseholdPermission } from "./lib/permissions";

export const statusForHousehold = query({
  args: {
    householdId: v.id("households"),
  },
  handler: async (ctx, args) => {
    await requireHouseholdPermission(ctx, args.householdId, "admin:read");
    const [profile, { usage, truncatedDimensions }, gatesEnabled] = await Promise.all([
      billingProfileForHousehold(ctx, args.householdId),
      usageSnapshotWithCoverageForHousehold(ctx, args.householdId),
      billingGatesEnabled(ctx),
    ]);
    const [tier, storage] = await Promise.all([
      resolveHouseholdBillingTier(ctx, args.householdId, profile),
      summaryRawFor(ctx, args.householdId),
    ]);
    const baseDefinition = billingTierDefinition(tier);
    const definition = { ...baseDefinition, limits: { ...baseDefinition.limits, photoStorageBytes: storage.capBytes } };

    return {
      profile: profile
        ? {
            householdBillingProfileId: profile._id,
            householdId: profile.householdId,
            tier: profile.tier,
            provider: profile.provider,
            status: profile.status,
            note: profile.note,
            createdAt: profile.createdAt,
            updatedAt: profile.updatedAt,
          }
        : null,
      effectiveTier: tier,
      definition,
      usage,
      // Dimensions whose usage hit a read cap and is a lower bound.
      truncatedDimensions,
      gatesEnabled,
      providerDecision: billingProviderDecision,
      dimensions: readinessDimensions({
        usage,
        truncatedDimensions,
        storage,
        limits: definition.limits,
      }),
      upgradeMessage:
        "Usage limits are configured. Payment collection remains inactive until pricing and provider setup are approved.",
    };
  },
});

/**
 * Per-dimension readiness rows. When the storage counter is ready its
 * authoritative total replaces the capped photo sample for BOTH the displayed
 * value and the allowance, so an over-cap total can never read as allowed.
 */
export function readinessDimensions(args: {
  usage: UsageSnapshot;
  truncatedDimensions: UsageDimension[];
  storage: { ready: boolean; usedBytes: number };
  limits: EntitlementLimits;
}) {
  const { storage, limits, truncatedDimensions } = args;
  const usage: UsageSnapshot = storage.ready
    ? { ...args.usage, photoStorageBytes: storage.usedBytes }
    : args.usage;
  return usageDimensions.map((dimension) => {
    const authoritative = dimension === "photoStorageBytes" && storage.ready;
    const truncated = truncatedDimensions.includes(dimension) && !authoritative;
    const limit = limits[dimension];
    return {
      dimension,
      used: usage[dimension],
      counting: dimension === "photoStorageBytes" && !storage.ready,
      truncated,
      limit,
      evaluation: readinessEvaluation(
        evaluateEntitlement(usage, limits, dimension, 0),
        truncated && Number.isFinite(limit),
      ),
    };
  });
}

/**
 * A capped usage sample is a lower bound: it can prove a refusal (already over
 * the limit) but never an allowance, so an under-limit partial sample reports
 * "indeterminate" instead of allowed.
 */
export function readinessEvaluation<T extends { allowed: boolean; reason?: string }>(
  evaluation: T,
  partial: boolean,
) {
  if (!partial) {
    return { ...evaluation, status: evaluation.allowed ? ("allowed" as const) : ("refused" as const) };
  }
  if (!evaluation.allowed) {
    return { ...evaluation, status: "refused" as const };
  }
  return {
    ...evaluation,
    allowed: false,
    status: "indeterminate" as const,
    reason:
      "Usage is too large to count here, so this limit cannot be confirmed from this view.",
  };
}

export const setHouseholdTier = mutation({
  args: { ...adminProofArgs,
    householdId: v.id("households"),
    tier: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const admin = await requireAppAdmin(ctx, args.adminProof);
    const tier = normalizeBillingTier(args.tier);
    const now = Date.now();
    const existing = await billingProfileForHousehold(ctx, args.householdId);

    if (existing) {
      await ctx.db.patch(existing._id, {
        tier,
        note: args.note,
        updatedByUserId: admin._id,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("householdBillingProfiles", {
        householdId: args.householdId,
        tier,
        provider: "none",
        status: "none",
        note: args.note,
        updatedByUserId: admin._id,
        createdAt: now,
        updatedAt: now,
      });
    }

    await recordAdminAccess(ctx, admin, "admin.billing_tier_updated", {
      householdId: args.householdId,
      tier,
    });
    await recordAuditEvent(ctx, {
      householdId: args.householdId,
      actorType: "user",
      actorUserId: admin._id,
      category: "admin",
      action: "billing.tier_updated",
      objectTable: "householdBillingProfiles",
      objectId: args.householdId,
      metadata: { tier },
    });
  },
});

export const tiers = query({
  args: {},
  handler: async (ctx) => {
    const site = await ctx.db.query("usageLimitSettings").withIndex("by_key", q => q.eq("key", "site")).unique();
    return billingTiers.map((tier) => {
      const definition = billingTierDefinition(tier);
      return { tier, ...definition, limits: { ...definition.limits, photoStorageBytes: effectiveLimits(site, null, storagePlan(tier, false)).limits.storedBytesPerUser } };
    });
  },
});
