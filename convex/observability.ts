import { adminProofArgs } from "./lib/adminProof";
import { internal } from "./_generated/api";
import {
  internalMutation,
  mutation,
  type MutationCtx,
} from "./_generated/server";
import { requireAppAdmin, recordAdminAccess } from "./lib/admin";
import { countBy, safeAuditSummary, sumBy } from "./lib/adminSummaries";
import { countEffectivelyActiveApiKeys } from "./lib/apiKeys";
import {
  cappedFields,
  createReadBudget,
  takeBounded,
  truncatedKeys,
  type ReadBudget,
} from "./lib/boundedRead";
import {
  apiRateLimitWindowDeleteBefore,
  buildAbuseReviewQueue,
  type AbuseReviewCard,
  evaluateOperationalSignals,
  operationalHealth,
  type OperationalMetrics,
} from "./lib/observability";

export const observabilityScanCaps = {
  recentRows: 3000,
  activeRows: 2000,
  photos: 3000,
} as const;

const creationSkewMs = 60 * 60 * 1000;

export const status = mutation({
  args: { ...adminProofArgs },
  handler: async (ctx, args) => {
    const admin = await requireAppAdmin(ctx, args.adminProof);
    // One read budget shared by every scan below.
    const budget = createReadBudget();
    const now = Date.now();
    const dayStart = now - 24 * 60 * 60 * 1000;
    const [
      authAuditsScan,
      apiAuditsScan,
      shareAuditsScan,
      exportAuditsScan,
      aiAuditsScan,
      photoAuditsScan,
      systemAuditsScan,
      aiJobsScan,
      exportJobsScan,
      uploadSessionsScan,
      shareLinksScan,
      apiKeysScan,
      apiRateLimitWindowsScan,
      photosScan,
    ] = await Promise.all([
      recentAuditsByCategory(ctx, "auth", 100, budget),
      recentAuditsByCategory(ctx, "apiKey", 200, budget),
      recentAuditsByCategory(ctx, "shareLink", 200, budget),
      recentAuditsByCategory(ctx, "export", 200, budget),
      recentAuditsByCategory(ctx, "ai", 200, budget),
      recentAuditsByCategory(ctx, "photo", 200, budget),
      recentAuditsByCategory(ctx, "system", 100, budget),
      // 24h job/session windows read only the last day through the built-in
      // creation-time index (createdAt is stamped at insert; a small skew
      // margin keeps borderline rows, and the JS filter below stays exact).
      takeBounded(
        ctx.db
          .query("aiJobs")
          .withIndex("by_creation_time", (q) =>
            q.gte("_creationTime", dayStart - creationSkewMs),
          )
          .order("desc"),
        observabilityScanCaps.recentRows, budget,
      ),
      takeBounded(
        ctx.db
          .query("exportJobs")
          .withIndex("by_creation_time", (q) =>
            q.gte("_creationTime", dayStart - creationSkewMs),
          )
          .order("desc"),
        observabilityScanCaps.recentRows, budget,
      ),
      takeBounded(
        ctx.db
          .query("photoUploadSessions")
          .withIndex("by_creation_time", (q) =>
            q.gte("_creationTime", dayStart - creationSkewMs),
          )
          .order("desc"),
        observabilityScanCaps.recentRows, budget,
      ),
      // Only unexpired links can be active.
      takeBounded(
        ctx.db
          .query("shareLinks")
          .withIndex("by_expires", (q) => q.gt("expiresAt", now))
          .order("desc"),
        observabilityScanCaps.activeRows, budget,
      ),
      takeBounded(
        ctx.db.query("apiKeys").order("desc"),
        observabilityScanCaps.activeRows, budget,
      ),
      // A window touched in the last 24h ends at or after dayStart. Newest
      // first, so a capped scan still sees the most recent (riskiest) windows.
      takeBounded(
        ctx.db
          .query("apiRateLimitWindows")
          .withIndex("by_expires", (q) => q.gte("windowEnd", dayStart))
          .order("desc"),
        observabilityScanCaps.recentRows, budget,
      ),
      // Original-photo metadata (active originals' sizeBytes), newest first.
      // A capped scan makes photoStorageBytes a lower bound.
      takeBounded(
        ctx.db.query("itemPhotos").order("desc"),
        observabilityScanCaps.photos, budget,
      ),
    ]);
    const aiJobs = aiJobsScan.rows;
    const exportJobs = exportJobsScan.rows;
    const uploadSessions = uploadSessionsScan.rows;
    const shareLinks = shareLinksScan.rows;
    const apiKeys = apiKeysScan.rows;
    const apiRateLimitWindows = apiRateLimitWindowsScan.rows;
    // Metrics named here hit a scan cap and are lower bounds.
    const cappedScanMetrics = truncatedKeys({
      failedAiJobs24h: aiJobsScan,
      aiEstimatedCents24h: aiJobsScan,
      exportJobs24h: exportJobsScan,
      uploadFailures24h: uploadSessionsScan,
      activeShareLinks: shareLinksScan,
      activeApiKeys: apiKeysScan,
      apiRateLimitedWindows24h: apiRateLimitWindowsScan,
      apiHighestWindowUsagePercent24h: apiRateLimitWindowsScan,
      photoStorageBytes: photosScan,
    });
    // Audit reads take the newest N per category (inside the read budget); if
    // a read stopped while still inside the 24h window, older same-day events
    // were not seen by the metrics or the abuse review.
    const cappedAuditFields = cappedFields(
      {
        auth: auditWindowScan(authAuditsScan, dayStart),
        apiKey: auditWindowScan(apiAuditsScan, dayStart),
        shareLink: auditWindowScan(shareAuditsScan, dayStart),
        export: auditWindowScan(exportAuditsScan, dayStart),
        ai: auditWindowScan(aiAuditsScan, dayStart),
        photo: auditWindowScan(photoAuditsScan, dayStart),
        system: auditWindowScan(systemAuditsScan, dayStart),
      },
      auditCoverageFields,
    );
    const cappedMetrics = [...new Set([...cappedScanMetrics, ...cappedAuditFields])];

    const audits = [
      ...authAuditsScan.rows,
      ...apiAuditsScan.rows,
      ...shareAuditsScan.rows,
      ...exportAuditsScan.rows,
      ...aiAuditsScan.rows,
      ...photoAuditsScan.rows,
      ...systemAuditsScan.rows,
    ];
    const recentAudits = audits.filter((entry) => entry.createdAt >= dayStart);
    const recentAiJobs = aiJobs.filter((job) => job.createdAt >= dayStart);
    const recentExportJobs = exportJobs.filter((job) => job.createdAt >= dayStart);
    const recentUploadSessions = uploadSessions.filter(
      (session) => session.createdAt >= dayStart
    );
    const recentApiRateLimitWindows = apiRateLimitWindows.filter(
      (window) => window.updatedAt >= dayStart || window.windowEnd >= dayStart
    );
    const metrics: OperationalMetrics = {
      authFailures24h: recentAudits.filter(
        (entry) =>
          entry.category === "auth" &&
          /failed|failure|error|rejected/i.test(entry.action)
      ).length,
      apiEvents24h: recentAudits.filter((entry) => entry.category === "apiKey")
        .length,
      shareLinkAccesses24h: recentAudits.filter(
        (entry) => entry.action === "share_link.accessed"
      ).length,
      activeShareLinks: shareLinks.filter(
        (link) => link.status === "active" && link.expiresAt > now
      ).length,
      exportJobs24h: recentExportJobs.length,
      failedAiJobs24h: recentAiJobs.filter((job) => job.status === "failed")
        .length,
      aiEstimatedCents24h: sumBy(
        recentAiJobs,
        (job) => job.cost?.estimatedCents
      ),
      uploadFailures24h: recentUploadSessions.filter(
        (session) => session.status === "failed"
      ).length,
      photoStorageBytes: sumBy(
        photosScan.rows.filter((photo) => !photo.archivedAt),
        (photo) => photo.sizeBytes,
      ),
      activeApiKeys: countEffectivelyActiveApiKeys(apiKeys, now),
      apiRateLimitedWindows24h: recentApiRateLimitWindows.filter(
        (window) => window.count > window.limit
      ).length,
      apiHighestWindowUsagePercent24h: Math.round(
        Math.max(
          0,
          ...recentApiRateLimitWindows.map((window) =>
            window.limit > 0 ? (window.count / window.limit) * 100 : 0
          )
        )
      ),
    };
    const signals = evaluateOperationalSignals(metrics);
    const coverage = cappedMetrics.length > 0 ? ("partial" as const) : ("complete" as const);
    // Partial coverage is never "ok": a capped scan can hide a breach.
    const health = coverageAwareHealth(operationalHealth(signals), coverage);
    const abuseQueue = buildAbuseReviewQueue({
      signals,
      audits: audits.map(safeAuditSummary),
      rateLimitWindows: recentApiRateLimitWindows.map((window) => ({
        id: window._id,
        householdId: window.householdId,
        moveId: window.moveId,
        apiKeyId: window.apiKeyId,
        windowStart: window.windowStart,
        windowEnd: window.windowEnd,
        count: window.count,
        limit: window.limit,
        lastAction: window.lastAction,
        updatedAt: window.updatedAt,
      })),
      now,
    });

    const reviewQueue =
      coverage === "partial"
        ? [coverageReviewCard(cappedMetrics, now), ...abuseQueue]
        : abuseQueue;

    await recordAdminAccess(ctx, admin, "admin.observability_viewed", {
      health,
      coverage,
      signalCount: signals.length,
      reviewCount: reviewQueue.length,
    });

    return {
      generatedAt: now,
      health,
      coverage,
      signals,
      reviewQueue,
      metrics,
      isCapped: cappedMetrics.length > 0,
      cappedMetrics,
      distributions: {
        auditByCategory24h: countBy(recentAudits, (entry) => entry.category),
        aiJobsByStatus24h: countBy(recentAiJobs, (job) => job.status),
        exportsByStatus24h: countBy(recentExportJobs, (job) => job.status),
        uploadSessionsByStatus24h: countBy(
          recentUploadSessions,
          (session) => session.status
        ),
        apiRateLimitWindowsByStatus24h: countBy(
          recentApiRateLimitWindows,
          (window) => (window.count > window.limit ? "limited" : "withinLimit")
        ),
      },
      healthChecks: [
        {
          key: "metricCoverage",
          label: "Metric coverage",
          status: coverage === "partial" ? "warning" : "ok",
          detail:
            coverage === "partial"
              ? `Read limits were reached for: ${cappedMetrics.join(", ")}. Those metrics are lower bounds, so health cannot be reported as ok.`
              : "Every metric read its full 24-hour window.",
        },
        {
          key: "convexFunctions",
          label: "Convex functions",
          status: "ok",
          detail: "Observability mutation executed successfully.",
        },
        {
          key: "auditRedaction",
          label: "Audit redaction",
          status: "ok",
          detail:
            "Operational rows use the shared redacted audit summary helper before reaching the admin UI.",
        },
        {
          key: "externalAlerting",
          label: "External alerting",
          status: "planned",
          detail:
            "No paid alerting provider is active yet; admin-visible signals are live and provider-ready.",
        },
      ],
      recentEvents: audits
        .sort((first, second) => second.createdAt - first.createdAt)
        .slice(0, 25)
        .map(safeAuditSummary),
    };
  },
});

// REST requests delete a few old rate-limit windows inline, but a key that
// stops calling leaves its windows behind forever. This cron sweeps them in
// bounded batches with the same retention cutoff as the inline sweep (a day
// after a window ends, so the 24h metrics keep their history) and
// re-schedules itself while a full batch was found.
export const rateLimitWindowCleanupBatchSize = 500;

export const cleanupExpiredRateLimitWindows = internalMutation({
  args: {},
  handler: async (ctx) => {
    const deleteBefore = apiRateLimitWindowDeleteBefore(Date.now());
    const expired = await ctx.db
      .query("apiRateLimitWindows")
      .withIndex("by_expires", (q) => q.lt("windowEnd", deleteBefore))
      .take(rateLimitWindowCleanupBatchSize);
    for (const window of expired) {
      await ctx.db.delete(window._id);
    }
    if (expired.length === rateLimitWindowCleanupBatchSize) {
      await ctx.scheduler.runAfter(
        0,
        internal.observability.cleanupExpiredRateLimitWindows,
        {},
      );
    }
    return { deleted: expired.length };
  },
});

/** A "newest N" audit read is partial for 24h metrics when all N fall inside the day. */
export function auditWindowScan(
  scan: { rows: Array<{ createdAt: number }>; truncated: boolean },
  dayStart: number,
) {
  const oldest = scan.rows[scan.rows.length - 1];
  // Stopped (by row cap or read budget) while still inside the day: older
  // same-day events were not read.
  return { truncated: scan.truncated && (oldest === undefined || oldest.createdAt >= dayStart) };
}

/** Every metric/coverage key fed by each audit category's newest-N read. */
export const auditCoverageFields = {
  auth: ["authFailures24h", "authAudits24h"],
  apiKey: ["apiEvents24h", "apiKeyAudits24h"],
  shareLink: ["shareLinkAccesses24h", "shareLinkAudits24h"],
  export: ["exportAudits24h"],
  ai: ["aiAudits24h"],
  photo: ["photoAudits24h"],
  system: ["systemAudits24h"],
} as const;

export function coverageAwareHealth(
  health: ReturnType<typeof operationalHealth>,
  coverage: "partial" | "complete",
) {
  return coverage === "partial" && health === "ok" ? ("warning" as const) : health;
}

export function coverageReviewCard(cappedMetrics: string[], now: number): AbuseReviewCard {
  return {
    id: "coverage:partial",
    title: "Observability coverage is incomplete",
    severity: "warning",
    area: "observability",
    reason: `Read limits were reached for ${cappedMetrics.join(", ")}; signals and this queue may miss older events.`,
    count: cappedMetrics.length,
    thresholdLabel: "Any capped scan",
    lastSeenAt: now,
    recommendedAction:
      "Treat the metrics as lower bounds and review rate-limit and audit activity directly before concluding everything is healthy.",
    events: [],
  };
}

/** Newest `limit` audits of one category, inside the shared read budget. */
async function recentAuditsByCategory(
  ctx: MutationCtx,
  category:
    | "auth"
    | "apiKey"
    | "shareLink"
    | "export"
    | "ai"
    | "photo"
    | "system",
  limit: number,
  budget: ReadBudget,
) {
  return await takeBounded(
    ctx.db
      .query("auditLogs")
      .withIndex("by_shared_category_time", (q) => q.eq("category", category).eq("projectionOnly", undefined))
      .order("desc"),
    limit,
    budget,
  );
}
