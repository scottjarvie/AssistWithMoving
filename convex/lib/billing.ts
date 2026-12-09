import { ConvexError } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { countEffectivelyActiveApiKeys } from "./apiKeys";
import { takeBounded, truncatedKeys } from "./boundedRead";
import { applyFlagOverrides, featureEnvironment } from "./featureFlags";

export const billingTiers = ["free", "launch", "plus", "pro", "unlimited"] as const;
export type BillingTier = (typeof billingTiers)[number];

export const usageDimensions = [
  "activeMoves",
  "photoCount",
  "photoStorageBytes",
  "aiJobsMonthly",
  "aiEstimatedCentsMonthly",
  "exportJobsMonthly",
  "apiCallsMonthly",
  "activeApiKeys",
  "activeShareLinks",
] as const;
export type UsageDimension = (typeof usageDimensions)[number];
export type UsageSnapshot = Record<UsageDimension, number>;
export type EntitlementLimits = Record<UsageDimension, number>;

export const defaultBillingTier: BillingTier = "launch";
export const billingProviderDecision = {
  activeProvider: "none",
  candidates: ["stripe", "vercelMarketplace"],
  note: "Payment collection is intentionally inactive until pricing and provider setup are approved.",
} as const;

export const tierDefinitions: Record<
  BillingTier,
  {
    label: string;
    description: string;
    limits: EntitlementLimits;
  }
> = {
  free: {
    label: "Free readiness",
    description: "Small trial-style limits for validating product gates.",
    limits: {
      activeMoves: 2,
      photoCount: 250,
      photoStorageBytes: Number.POSITIVE_INFINITY, // Storage is governed by usageLimits settings.
      aiJobsMonthly: 50,
      aiEstimatedCentsMonthly: 250,
      exportJobsMonthly: 25,
      apiCallsMonthly: 500,
      activeApiKeys: 2,
      activeShareLinks: 5,
    },
  },
  launch: {
    label: "Launch default",
    description: "Generous non-billing default while pricing is undecided.",
    limits: {
      activeMoves: 25,
      photoCount: 10_000,
      photoStorageBytes: Number.POSITIVE_INFINITY, // Storage is governed by usageLimits settings.
      aiJobsMonthly: 2_000,
      aiEstimatedCentsMonthly: 10_000,
      exportJobsMonthly: 1_000,
      apiCallsMonthly: 25_000,
      activeApiKeys: 25,
      activeShareLinks: 250,
    },
  },
  plus: {
    label: "Plus household",
    description:
      "Expanded household tier for larger moves, photo evidence, exports, and API use.",
    limits: {
      activeMoves: 50,
      photoCount: 25_000,
      photoStorageBytes: Number.POSITIVE_INFINITY, // Storage is governed by usageLimits settings.
      aiJobsMonthly: 5_000,
      aiEstimatedCentsMonthly: 25_000,
      exportJobsMonthly: 2_500,
      apiCallsMonthly: 100_000,
      activeApiKeys: 50,
      activeShareLinks: 500,
    },
  },
  pro: {
    label: "Pro operations",
    description:
      "High-volume household or small-operations tier for heavy inventory, evidence, exports, and automations.",
    limits: {
      activeMoves: 200,
      photoCount: 100_000,
      photoStorageBytes: Number.POSITIVE_INFINITY, // Storage is governed by usageLimits settings.
      aiJobsMonthly: 25_000,
      aiEstimatedCentsMonthly: 100_000,
      exportJobsMonthly: 10_000,
      apiCallsMonthly: 1_000_000,
      activeApiKeys: 200,
      activeShareLinks: 2_500,
    },
  },
  unlimited: {
    label: "Unlimited/internal",
    description: "Internal override for migrations, demos, and exceptional accounts.",
    limits: {
      activeMoves: Number.POSITIVE_INFINITY,
      photoCount: Number.POSITIVE_INFINITY,
      photoStorageBytes: Number.POSITIVE_INFINITY,
      aiJobsMonthly: Number.POSITIVE_INFINITY,
      aiEstimatedCentsMonthly: Number.POSITIVE_INFINITY,
      exportJobsMonthly: Number.POSITIVE_INFINITY,
      apiCallsMonthly: Number.POSITIVE_INFINITY,
      activeApiKeys: Number.POSITIVE_INFINITY,
      activeShareLinks: Number.POSITIVE_INFINITY,
    },
  },
};

export function billingTierDefinition(tier: BillingTier) {
  return tierDefinitions[tier] ?? tierDefinitions[defaultBillingTier];
}

export function usagePercent(used: number, limit: number) {
  if (!Number.isFinite(limit)) {
    return 0;
  }
  if (limit <= 0) {
    return used > 0 ? 100 : 0;
  }
  return Math.min(Math.round((used / limit) * 100), 999);
}

export function evaluateEntitlement(
  usage: UsageSnapshot,
  limits: EntitlementLimits,
  dimension: UsageDimension,
  increment = 1
) {
  const used = usage[dimension] ?? 0;
  const limit = limits[dimension];
  if (!Number.isFinite(limit)) {
    return { allowed: true, used, next: used + increment, limit, percent: 0 };
  }

  const next = used + increment;
  return {
    allowed: next <= limit,
    used,
    next,
    limit,
    percent: usagePercent(used, limit),
    reason:
      next <= limit
        ? undefined
        : `This household has reached the ${dimension} limit for its current tier.`,
  };
}

export function normalizeBillingTier(value: string): BillingTier {
  if ((billingTiers as readonly string[]).includes(value)) {
    return value as BillingTier;
  }
  throw new Error("Unknown billing tier.");
}

export async function billingGatesEnabled(ctx: QueryCtx | MutationCtx) {
  const environment = featureEnvironment();
  const overrides = await ctx.db
    .query("featureFlags")
    .withIndex("by_environment", (q) => q.eq("environment", environment))
    .collect();
  const flags = applyFlagOverrides(environment, overrides);
  return flags.find((flag) => flag.key === "billingGates")?.enabled ?? false;
}

export async function billingProfileForHousehold(
  ctx: QueryCtx | MutationCtx,
  householdId: Id<"households">
) {
  return await ctx.db
    .query("householdBillingProfiles")
    .withIndex("by_household", (q) => q.eq("householdId", householdId))
    .unique();
}

export function effectiveBillingTier(
  profile: Doc<"householdBillingProfiles"> | null
) {
  return profile?.tier ?? defaultBillingTier;
}

export async function assertHouseholdEntitlement(
  ctx: MutationCtx,
  args: {
    householdId: Id<"households">;
    dimension: UsageDimension;
    increment?: number;
  }
) {
  if (!(await billingGatesEnabled(ctx))) {
    return;
  }

  const profile = await billingProfileForHousehold(ctx, args.householdId);
  const tier = effectiveBillingTier(profile);
  const result = await checkHouseholdEntitlementUsage(ctx, {
    householdId: args.householdId,
    dimension: args.dimension,
    limit: billingTierDefinition(tier).limits[args.dimension],
    increment: args.increment ?? 1,
  });
  if (!result.allowed) {
    throw new ConvexError(result.reason ?? "Plan limit reached.");
  }
}

// Enforcement reads only the one dimension being checked, never more than this
// many rows. That covers every finite Free/Launch limit exactly; when a larger
// household's rows run past it and the partial count is still under the limit,
// the check refuses rather than guess (a partial count is never treated as
// exact).
export const entitlementReadCeiling = 12_000;

type UsageRow = Record<string, unknown>;

/** The household-scoped rows behind one usage dimension, read with a cap. */
function dimensionRows(
  ctx: QueryCtx | MutationCtx,
  householdId: Id<"households">,
  dimension: UsageDimension,
  monthStart: number,
  cap: number,
) {
  switch (dimension) {
    case "activeMoves":
      return takeBounded<UsageRow>(
        ctx.db
          .query("moves")
          .withIndex("by_household_status", (q) => q.eq("householdId", householdId)),
        cap,
      );
    case "photoCount":
    case "photoStorageBytes":
      return takeBounded<UsageRow>(
        ctx.db
          .query("itemPhotos")
          .withIndex("by_household", (q) => q.eq("householdId", householdId)),
        cap,
      );
    case "aiJobsMonthly":
    case "aiEstimatedCentsMonthly":
      return takeBounded<UsageRow>(
        ctx.db
          .query("aiJobs")
          .withIndex("by_household_created", (q) =>
            q.eq("householdId", householdId).gte("createdAt", monthStart),
          ),
        cap,
      );
    case "exportJobsMonthly":
      return takeBounded<UsageRow>(
        ctx.db
          .query("exportJobs")
          .withIndex("by_household_created", (q) =>
            q.eq("householdId", householdId).gte("createdAt", monthStart),
          ),
        cap,
      );
    case "apiCallsMonthly":
      return takeBounded<UsageRow>(
        ctx.db
          .query("auditLogs")
          .withIndex("by_shared_household_time", (q) =>
            q
              .eq("householdId", householdId)
              .eq("projectionOnly", undefined)
              .gte("createdAt", monthStart),
          ),
        cap,
      );
    case "activeApiKeys":
      return takeBounded<UsageRow>(
        ctx.db
          .query("apiKeys")
          .withIndex("by_household_status", (q) => q.eq("householdId", householdId)),
        cap,
      );
    case "activeShareLinks":
      return takeBounded<UsageRow>(
        ctx.db
          .query("shareLinks")
          .withIndex("by_household_status", (q) => q.eq("householdId", householdId)),
        cap,
      );
  }
}

function dimensionUsage(dimension: UsageDimension, rows: UsageRow[], now: number) {
  switch (dimension) {
    case "activeMoves":
      return rows.filter((move) => move.status !== "archived").length;
    case "photoCount":
      return rows.filter((photo) => !photo.archivedAt).length;
    case "photoStorageBytes":
      return rows.reduce((total, photo) => total + Number(photo.sizeBytes ?? 0), 0);
    case "aiJobsMonthly":
    case "exportJobsMonthly":
      return rows.length;
    case "aiEstimatedCentsMonthly":
      return rows.reduce(
        (total, job) =>
          total + ((job.cost as { estimatedCents?: number } | undefined)?.estimatedCents ?? 0),
        0,
      );
    case "apiCallsMonthly":
      return rows.filter((entry) => entry.category === "apiKey").length;
    case "activeApiKeys":
      return countEffectivelyActiveApiKeys(
        rows as unknown as Parameters<typeof countEffectivelyActiveApiKeys>[0],
        now,
      );
    case "activeShareLinks":
      return rows.filter(
        (link) => link.status === "active" && Number(link.expiresAt) > now,
      ).length;
  }
}

/**
 * Decides one entitlement from that dimension's own rows. Exact whenever the
 * rows fit under `entitlementReadCeiling`; a partial count that already
 * exceeds the limit refuses (it can only grow), and a partial count under the
 * limit refuses as "too large to count" instead of allowing on a guess.
 */
export async function checkHouseholdEntitlementUsage(
  ctx: QueryCtx | MutationCtx,
  args: {
    householdId: Id<"households">;
    dimension: UsageDimension;
    limit: number;
    increment: number;
    now?: number;
  },
) {
  const now = args.now ?? Date.now();
  if (!Number.isFinite(args.limit)) {
    return { allowed: true, used: 0, exact: true as boolean, reason: undefined as string | undefined };
  }
  const monthStart = now - 30 * 24 * 60 * 60 * 1000;
  const scan = await dimensionRows(
    ctx,
    args.householdId,
    args.dimension,
    monthStart,
    entitlementReadCeiling,
  );
  const used = dimensionUsage(args.dimension, scan.rows, now);
  const exceeds = used + args.increment > args.limit;
  if (exceeds) {
    return {
      allowed: false,
      used,
      exact: !scan.truncated,
      reason: `This household has reached the ${args.dimension} limit for its current tier.`,
    };
  }
  if (scan.truncated) {
    return {
      allowed: false,
      used,
      exact: false,
      reason: `This household's ${args.dimension} usage is too large to count safely, so the ${args.dimension} limit cannot be confirmed.`,
    };
  }
  return { allowed: true, used, exact: true, reason: undefined };
}

// Per-dimension scan caps. Every capped dimension is a lower bound, which is
// safe for gating: a lower bound already over the limit still refuses, and the
// largest finite tier limits are far above what one household reaches today.
export const usageSnapshotScanCaps = {
  moves: 1000,
  photos: 4000,
  aiJobs: 2000,
  exportJobs: 2000,
  auditLogs: 4000,
  apiKeys: 500,
  shareLinks: 1000,
} as const;

export type UsageSnapshotCoverage = {
  usage: UsageSnapshot;
  /** Dimensions whose value hit a scan cap and is a lower bound. */
  truncatedDimensions: UsageDimension[];
};

export async function usageSnapshotForHousehold(
  ctx: QueryCtx | MutationCtx,
  householdId: Id<"households">,
  now = Date.now()
): Promise<UsageSnapshot> {
  return (await usageSnapshotWithCoverageForHousehold(ctx, householdId, now))
    .usage;
}

export async function usageSnapshotWithCoverageForHousehold(
  ctx: QueryCtx | MutationCtx,
  householdId: Id<"households">,
  now = Date.now()
): Promise<UsageSnapshotCoverage> {
  const monthStart = now - 30 * 24 * 60 * 60 * 1000;
  const caps = usageSnapshotScanCaps;
  const [
    movesScan,
    photosScan,
    aiJobsScan,
    exportJobsScan,
    apiAuditsScan,
    apiKeysScan,
    shareLinksScan,
  ] = await Promise.all([
    takeBounded(
      ctx.db
        .query("moves")
        .withIndex("by_household_status", (q) => q.eq("householdId", householdId)),
      caps.moves,
    ),
    takeBounded(
      ctx.db
        .query("itemPhotos")
        .withIndex("by_household", (q) => q.eq("householdId", householdId)),
      caps.photos,
    ),
    takeBounded(
      ctx.db
        .query("aiJobs")
        .withIndex("by_household_created", (q) =>
          q.eq("householdId", householdId).gte("createdAt", monthStart)
        ),
      caps.aiJobs,
    ),
    takeBounded(
      ctx.db
        .query("exportJobs")
        .withIndex("by_household_created", (q) =>
          q.eq("householdId", householdId).gte("createdAt", monthStart)
        ),
      caps.exportJobs,
    ),
    takeBounded(
      ctx.db
        .query("auditLogs")
        .withIndex("by_shared_household_time", (q) =>
          q.eq("householdId", householdId).eq("projectionOnly", undefined).gte("createdAt", monthStart)
        ),
      caps.auditLogs,
    ),
    takeBounded(
      ctx.db
        .query("apiKeys")
        .withIndex("by_household_status", (q) => q.eq("householdId", householdId)),
      caps.apiKeys,
    ),
    takeBounded(
      ctx.db
        .query("shareLinks")
        .withIndex("by_household_status", (q) =>
          q.eq("householdId", householdId)
        ),
      caps.shareLinks,
    ),
  ]);
  const moves = movesScan.rows;
  const photos = photosScan.rows;
  const aiJobs = aiJobsScan.rows;
  const exportJobs = exportJobsScan.rows;
  const apiAudits = apiAuditsScan.rows;
  const apiKeys = apiKeysScan.rows;
  const shareLinks = shareLinksScan.rows;

  const usage: UsageSnapshot = {
    activeMoves: moves.filter((move) => move.status !== "archived").length,
    photoCount: photos.filter((photo) => !photo.archivedAt).length,
    photoStorageBytes: photos.reduce((total, photo) => total + photo.sizeBytes, 0),
    aiJobsMonthly: aiJobs.length,
    aiEstimatedCentsMonthly: aiJobs.reduce(
      (total, job) => total + (job.cost?.estimatedCents ?? 0),
      0
    ),
    exportJobsMonthly: exportJobs.length,
    apiCallsMonthly: apiAudits.filter((entry) => entry.category === "apiKey")
      .length,
    activeApiKeys: countEffectivelyActiveApiKeys(apiKeys, now),
    activeShareLinks: shareLinks.filter(
      (link) => link.status === "active" && link.expiresAt > now
    ).length,
  };
  const truncatedDimensions = truncatedKeys({
    activeMoves: movesScan,
    photoCount: photosScan,
    photoStorageBytes: photosScan,
    aiJobsMonthly: aiJobsScan,
    aiEstimatedCentsMonthly: aiJobsScan,
    exportJobsMonthly: exportJobsScan,
    apiCallsMonthly: apiAuditsScan,
    activeApiKeys: apiKeysScan,
    activeShareLinks: shareLinksScan,
  }) as UsageDimension[];
  return { usage, truncatedDimensions };
}
