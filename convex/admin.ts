import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { mutation, type MutationCtx } from "./_generated/server";
import { requireAppAdmin, recordAdminAccess } from "./lib/admin";
import {
  apiKeyEffectiveStatus,
  countEffectivelyActiveApiKeys,
} from "./lib/apiKeys";
import {
  clampLimit,
  countBy,
  matchesAdminSearch,
  safeAuditSummary,
  safeHouseholdSummary,
  safeMoveSummary,
  safeUserSummary,
  sumBy,
} from "./lib/adminSummaries";
import { cappedFields, takeBounded } from "./lib/boundedRead";

// Whole-table scans are capped so the dashboard can never hit Convex's
// per-transaction read limits. A capped table reports a lower bound and its
// total keys are listed in `cappedTotals` so the UI shows "N+".
export const adminOverviewScanCaps = {
  users: 2000,
  households: 2000,
  moves: 2000,
  items: 1000,
  boxes: 1000,
  itemPhotos: 1000,
  photoUploadSessions: 1000,
  exportJobs: 1000,
  aiJobs: 1000,
  apiKeys: 1000,
  shareLinks: 1000,
} as const;

// Every total and distribution computed from each overview scan.
const overviewFieldsByScan: Record<keyof typeof adminOverviewScanCaps, string[]> = {
  users: ["users", "activeUsers", "adminUsers", "usersByStatus", "usersByRole"],
  households: ["households", "activeHouseholds"],
  moves: ["moves", "activeMoves", "movesByStatus", "movesByType"],
  items: ["items"],
  boxes: ["boxes"],
  itemPhotos: ["photos", "photoBytes"],
  photoUploadSessions: ["uploadSessions"],
  exportJobs: ["exportJobs", "exportBytes", "exportsByStatus"],
  aiJobs: ["aiJobs", "aiEstimatedCents", "aiJobsByStatus"],
  apiKeys: ["activeApiKeys", "apiKeysByStatus"],
  shareLinks: ["activeShareLinks", "shareLinksByStatus"],
};

const overviewDistributionFields = new Set([
  "usersByStatus",
  "usersByRole",
  "movesByStatus",
  "movesByType",
  "exportsByStatus",
  "aiJobsByStatus",
  "apiKeysByStatus",
  "shareLinksByStatus",
]);

export const overview = mutation({
  args: {},
  handler: async (ctx) => {
    const admin = await requireAppAdmin(ctx);
    const now = Date.now();
    const caps = adminOverviewScanCaps;
    const [
      usersScan,
      householdsScan,
      movesScan,
      itemsScan,
      boxesScan,
      photosScan,
      uploadSessionsScan,
      exportJobsScan,
      aiJobsScan,
      apiKeysScan,
      shareLinksScan,
      adminAudits,
      apiAudits,
      exportAudits,
      aiAudits,
    ] = await Promise.all([
      takeBounded(ctx.db.query("users").order("desc"), caps.users),
      takeBounded(ctx.db.query("households").order("desc"), caps.households),
      takeBounded(ctx.db.query("moves").order("desc"), caps.moves),
      takeBounded(ctx.db.query("items").order("desc"), caps.items),
      takeBounded(ctx.db.query("boxes").order("desc"), caps.boxes),
      takeBounded(ctx.db.query("itemPhotos").order("desc"), caps.itemPhotos),
      takeBounded(
        ctx.db.query("photoUploadSessions").order("desc"),
        caps.photoUploadSessions,
      ),
      takeBounded(ctx.db.query("exportJobs").order("desc"), caps.exportJobs),
      takeBounded(ctx.db.query("aiJobs").order("desc"), caps.aiJobs),
      takeBounded(ctx.db.query("apiKeys").order("desc"), caps.apiKeys),
      takeBounded(ctx.db.query("shareLinks").order("desc"), caps.shareLinks),
      recentAuditsByCategory(ctx, "admin", 10),
      recentAuditsByCategory(ctx, "apiKey", 8),
      recentAuditsByCategory(ctx, "export", 8),
      recentAuditsByCategory(ctx, "ai", 8),
    ]);
    const users = usersScan.rows;
    const households = householdsScan.rows;
    const moves = movesScan.rows;
    const items = itemsScan.rows;
    const boxes = boxesScan.rows;
    const photos = photosScan.rows;
    const uploadSessions = uploadSessionsScan.rows;
    const exportJobs = exportJobsScan.rows;
    const aiJobs = aiJobsScan.rows;
    const apiKeys = apiKeysScan.rows;
    const shareLinks = shareLinksScan.rows;
    const cappedOverviewFields = cappedFields({
      users: usersScan,
      households: householdsScan,
      moves: movesScan,
      items: itemsScan,
      boxes: boxesScan,
      itemPhotos: photosScan,
      photoUploadSessions: uploadSessionsScan,
      exportJobs: exportJobsScan,
      aiJobs: aiJobsScan,
      apiKeys: apiKeysScan,
      shareLinks: shareLinksScan,
    }, overviewFieldsByScan);
    const cappedTotals = cappedOverviewFields.filter(
      (field) => !overviewDistributionFields.has(field),
    );
    const cappedDistributions = cappedOverviewFields.filter((field) =>
      overviewDistributionFields.has(field),
    );

    const recentAudit = [...adminAudits, ...apiAudits, ...exportAudits, ...aiAudits]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 18)
      .map(safeAuditSummary);

    await recordAdminAccess(ctx, admin, "admin.dashboard_viewed", {
      visibleCounts: {
        users: users.length,
        households: households.length,
        moves: moves.length,
      },
      isCapped: cappedTotals.length > 0,
    });

    return {
      generatedAt: now,
      currentAdmin: safeUserSummary(admin),
      totals: {
        users: users.length,
        activeUsers: users.filter((user) => user.status === "active").length,
        adminUsers: users.filter((user) => user.appRole === "admin").length,
        households: households.length,
        activeHouseholds: households.filter(
          (household) => household.archivedAt === undefined
        ).length,
        moves: moves.length,
        activeMoves: moves.filter((move) => move.status !== "archived").length,
        items: items.length,
        boxes: boxes.length,
        photos: photos.length,
        photoBytes: sumBy(photos, (photo) => photo.sizeBytes),
        uploadSessions: uploadSessions.length,
        exportJobs: exportJobs.length,
        exportBytes: sumBy(exportJobs, (job) => job.sizeBytes),
        aiJobs: aiJobs.length,
        aiEstimatedCents: sumBy(aiJobs, (job) => job.cost?.estimatedCents),
        activeApiKeys: countEffectivelyActiveApiKeys(apiKeys, now),
        activeShareLinks: shareLinks.filter(
          (link) => link.status === "active" && link.expiresAt > now
        ).length,
      },
      // Totals listed here hit a scan cap and are lower bounds (show "N+").
      isCapped: cappedTotals.length > 0,
      cappedTotals,
      // Distributions named here were computed from a capped scan.
      cappedDistributions,
      scanCaps: caps,
      distributions: {
        usersByStatus: countBy(users, (user) => user.status),
        usersByRole: countBy(users, (user) => user.appRole),
        movesByStatus: countBy(moves, (move) => move.status),
        movesByType: countBy(moves, (move) => move.type),
        exportsByStatus: countBy(exportJobs, (job) => job.status),
        aiJobsByStatus: countBy(aiJobs, (job) => job.status),
        apiKeysByStatus: countBy(apiKeys, (key) =>
          apiKeyEffectiveStatus(key, now),
        ),
        shareLinksByStatus: countBy(shareLinks, (link) => link.status),
      },
      recentAudit,
    };
  },
});

export const search = mutation({
  args: {
    query: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const admin = await requireAppAdmin(ctx);
    const query = args.query.trim();
    const limit = clampLimit(args.limit, 8, 20);

    if (query.length < 2) {
      return { query, users: [], households: [], moves: [], truncated: false };
    }

    // Exact id / email hits are point reads and always found; the substring
    // scan covers the most recent rows of each table up to a cap.
    const [usersScan, householdsScan, movesScan, exactUsers, exactHouseholds, exactMoves] =
      await Promise.all([
        takeBounded(ctx.db.query("users").order("desc"), adminSearchScanCap),
        takeBounded(ctx.db.query("households").order("desc"), adminSearchScanCap),
        takeBounded(ctx.db.query("moves").order("desc"), adminSearchScanCap),
        exactUserMatches(ctx, query),
        exactDoc(ctx, "households", query),
        exactDoc(ctx, "moves", query),
      ]);
    const users = uniqueById([...exactUsers, ...usersScan.rows]);
    const households = uniqueById([...exactHouseholds, ...householdsScan.rows]);
    const moves = uniqueById([...exactMoves, ...movesScan.rows]);
    const searchTruncated =
      usersScan.truncated || householdsScan.truncated || movesScan.truncated;

    const matchingUsers = users
      .filter((user) =>
        matchesAdminSearch(query, [user._id, user.email, user.name])
      )
      .slice(0, limit)
      .map(safeUserSummary);
    const matchingHouseholds = households
      .filter((household) =>
        matchesAdminSearch(query, [
          household._id,
          household.name,
          household.slug,
          household.ownerUserId,
        ])
      )
      .slice(0, limit)
      .map(safeHouseholdSummary);
    const matchingMoves = moves
      .filter((move) =>
        matchesAdminSearch(query, [
          move._id,
          move.householdId,
          move.title,
          move.type,
          move.status,
          move.origin,
          move.destination,
        ])
      )
      .slice(0, limit)
      .map(safeMoveSummary);

    await recordAdminAccess(ctx, admin, "admin.search_performed", {
      queryLength: query.length,
      results: {
        users: matchingUsers.length,
        households: matchingHouseholds.length,
        moves: matchingMoves.length,
      },
    });

    return {
      query,
      users: matchingUsers,
      households: matchingHouseholds,
      moves: matchingMoves,
      // True when the substring scan stopped at its cap: older rows may match
      // too; search by exact id or email to reach them.
      truncated: searchTruncated,
    };
  },
});

export const getUser = mutation({
  args: {
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const admin = await requireAppAdmin(ctx);
    const user = await ctx.db.get(args.userId);
    if (!user) {
      return null;
    }

    const [membershipsScan, ownedHouseholdsScan, createdMovesScan, recentAudit] =
      await Promise.all([
        membershipsForUser(ctx, args.userId),
        takeBounded(
          ctx.db
            .query("households")
            .withIndex("by_owner", (q) => q.eq("ownerUserId", args.userId)),
          adminDetailScanCaps.relatedRecords,
        ),
        takeBounded(
          ctx.db
            .query("moves")
            .withIndex("by_created_by", (q) => q.eq("createdByUserId", args.userId)),
          adminDetailScanCaps.relatedRecords,
        ),
        ctx.db
          .query("auditLogs")
          .withIndex("by_shared_actor_time", (q) =>
            q.eq("actorUserId", args.userId).eq("projectionOnly", undefined)
          )
          .order("desc")
          .take(20),
      ]);

    const memberships = membershipsScan.rows;
    const ownedHouseholds = ownedHouseholdsScan.rows;
    const createdMoves = createdMovesScan.rows;
    const capped = cappedFields(
      {
        memberships: membershipsScan,
        ownedHouseholds: ownedHouseholdsScan,
        createdMoves: createdMovesScan,
      },
      adminUserDerivedFields,
    );

    const membershipSummaries = await Promise.all(
      memberships.map(async (membership) => {
        const household = await ctx.db.get(membership.householdId);
        return {
          id: membership._id,
          householdId: membership.householdId,
          householdName: household?.name ?? "Deleted household",
          role: membership.role,
          status: membership.status,
          createdAt: membership.createdAt,
          updatedAt: membership.updatedAt,
        };
      })
    );

    await recordAdminAccess(
      ctx,
      admin,
      "admin.user_viewed",
      { targetUserId: args.userId },
      { table: "users", id: args.userId }
    );

    return {
      kind: "user" as const,
      user: safeUserSummary(user),
      counts: {
        memberships: memberships.length,
        activeMemberships: memberships.filter(
          (membership) => membership.status === "active"
        ).length,
        ownedHouseholds: ownedHouseholds.length,
        createdMoves: createdMoves.length,
      },
      // Counts named here are lower bounds; lists named here are partial.
      isCapped: capped.length > 0,
      cappedCounts: capped.filter((field) => field in adminUserCountFields),
      truncatedLists: capped.filter((field) => adminUserListFields.includes(field)),
      memberships: membershipSummaries,
      ownedHouseholds: ownedHouseholds.map(safeHouseholdSummary),
      createdMoves: createdMoves.map(safeMoveSummary),
      recentAudit: recentAudit.map(safeAuditSummary),
    };
  },
});

export const getHousehold = mutation({
  args: {
    householdId: v.id("households"),
  },
  handler: async (ctx, args) => {
    const admin = await requireAppAdmin(ctx);
    const now = Date.now();
    const household = await ctx.db.get(args.householdId);
    if (!household) {
      return null;
    }

    const caps = adminDetailScanCaps;
    const [
      membershipsScan,
      movesScan,
      itemsScan,
      boxesScan,
      photosScan,
      exportJobsScan,
      aiJobsScan,
      apiKeysScan,
      shareLinksScan,
      recentAudit,
    ] = await Promise.all([
      takeBounded(
        ctx.db
        .query("householdMemberships")
        .withIndex("by_household_status_role", (q) =>
          q.eq("householdId", args.householdId)
        )
        ,
        caps.memberships,
      ),
      takeBounded(
        ctx.db
        .query("moves")
        .withIndex("by_household_status", (q) =>
          q.eq("householdId", args.householdId)
        )
        ,
        caps.moves,
      ),
      takeBounded(
        ctx.db
        .query("items")
        .withIndex("by_household", (q) => q.eq("householdId", args.householdId))
        ,
        caps.items,
      ),
      takeBounded(
        ctx.db
        .query("boxes")
        .withIndex("by_household", (q) => q.eq("householdId", args.householdId))
        ,
        caps.boxes,
      ),
      takeBounded(
        ctx.db
        .query("itemPhotos")
        .withIndex("by_household", (q) => q.eq("householdId", args.householdId))
        ,
        caps.photos,
      ),
      takeBounded(
        ctx.db
        .query("exportJobs")
        .withIndex("by_household_created", (q) =>
          q.eq("householdId", args.householdId)
        )
        ,
        caps.jobs,
      ),
      takeBounded(
        ctx.db
        .query("aiJobs")
        .withIndex("by_household_created", (q) =>
          q.eq("householdId", args.householdId)
        )
        ,
        caps.jobs,
      ),
      takeBounded(
        ctx.db
        .query("apiKeys")
        .withIndex("by_household_status", (q) =>
          q.eq("householdId", args.householdId)
        )
        ,
        caps.keysAndLinks,
      ),
      takeBounded(
        ctx.db
        .query("shareLinks")
        .withIndex("by_household_status", (q) =>
          q.eq("householdId", args.householdId)
        )
        ,
        caps.keysAndLinks,
      ),
      ctx.db
        .query("auditLogs")
        .withIndex("by_shared_household_time", (q) =>
          q.eq("householdId", args.householdId).eq("projectionOnly", undefined)
        )
        .order("desc")
        .take(25),
    ]);

    const memberships = membershipsScan.rows;
    const moves = movesScan.rows;
    const items = itemsScan.rows;
    const boxes = boxesScan.rows;
    const photos = photosScan.rows;
    const exportJobs = exportJobsScan.rows;
    const aiJobs = aiJobsScan.rows;
    const apiKeys = apiKeysScan.rows;
    const shareLinks = shareLinksScan.rows;
    const capped = cappedFields(
      {
        memberships: membershipsScan,
        moves: movesScan,
        items: itemsScan,
        boxes: boxesScan,
        photos: photosScan,
        exportJobs: exportJobsScan,
        aiJobs: aiJobsScan,
        apiKeys: apiKeysScan,
        shareLinks: shareLinksScan,
      },
      adminHouseholdDerivedFields,
    );

    const memberSummaries = await Promise.all(
      memberships.map(async (membership) => {
        const user = await ctx.db.get(membership.userId);
        return {
          id: membership._id,
          userId: membership.userId,
          userEmail: user?.email,
          userName: user?.name,
          role: membership.role,
          status: membership.status,
          createdAt: membership.createdAt,
          updatedAt: membership.updatedAt,
        };
      })
    );

    await recordAdminAccess(
      ctx,
      admin,
      "admin.household_viewed",
      { householdId: args.householdId },
      { table: "households", id: args.householdId }
    );

    return {
      kind: "household" as const,
      household: safeHouseholdSummary(household),
      counts: {
        memberships: memberships.length,
        activeMemberships: memberships.filter(
          (membership) => membership.status === "active"
        ).length,
        moves: moves.length,
        activeMoves: moves.filter((move) => move.status !== "archived").length,
        items: items.length,
        boxes: boxes.length,
        photos: photos.length,
        photoBytes: sumBy(photos, (photo) => photo.sizeBytes),
        exportJobs: exportJobs.length,
        exportBytes: sumBy(exportJobs, (job) => job.sizeBytes),
        aiJobs: aiJobs.length,
        aiEstimatedCents: sumBy(aiJobs, (job) => job.cost?.estimatedCents),
        activeApiKeys: countEffectivelyActiveApiKeys(apiKeys, now),
        activeShareLinks: shareLinks.filter(
          (link) => link.status === "active" && link.expiresAt > now
        ).length,
      },
      distributions: {
        membershipsByRole: countBy(memberships, (membership) => membership.role),
        movesByStatus: countBy(moves, (move) => move.status),
        movesByType: countBy(moves, (move) => move.type),
        aiJobsByStatus: countBy(aiJobs, (job) => job.status),
      },
      // Counts named here are lower bounds, distributions named here are
      // partial, and lists named here are partial (show "N+").
      ...splitCapped(capped),
      members: memberSummaries,
      moves: moves.map(safeMoveSummary),
      recentAudit: recentAudit.map(safeAuditSummary),
    };
  },
});

export const getMove = mutation({
  args: {
    moveId: v.id("moves"),
  },
  handler: async (ctx, args) => {
    const admin = await requireAppAdmin(ctx);
    const now = Date.now();
    const move = await ctx.db.get(args.moveId);
    if (!move) {
      return null;
    }

    const caps = adminDetailScanCaps;
    const [
      household,
      itemsScan,
      boxesScan,
      boxItemsScan,
      photosScan,
      uploadSessionsScan,
      exportJobsScan,
      aiJobsScan,
      apiKeysScan,
      shareLinksScan,
      recentAudit,
    ] = await Promise.all([
      ctx.db.get(move.householdId),
      takeBounded(
        ctx.db
        .query("items")
        .withIndex("by_move_status", (q) => q.eq("moveId", args.moveId))
        ,
        caps.items,
      ),
      takeBounded(
        ctx.db
        .query("boxes")
        .withIndex("by_move_status", (q) => q.eq("moveId", args.moveId))
        ,
        caps.boxes,
      ),
      takeBounded(
        ctx.db
        .query("boxItems")
        .withIndex("by_move", (q) => q.eq("moveId", args.moveId))
        ,
        caps.items,
      ),
      takeBounded(
        ctx.db
        .query("itemPhotos")
        .withIndex("by_move_created", (q) => q.eq("moveId", args.moveId))
        ,
        caps.photos,
      ),
      takeBounded(
        ctx.db
        .query("photoUploadSessions")
        .withIndex("by_move_status", (q) => q.eq("moveId", args.moveId))
        ,
        caps.jobs,
      ),
      takeBounded(
        ctx.db
        .query("exportJobs")
        .withIndex("by_move_created", (q) => q.eq("moveId", args.moveId))
        ,
        caps.jobs,
      ),
      takeBounded(
        ctx.db
        .query("aiJobs")
        .withIndex("by_move_created", (q) => q.eq("moveId", args.moveId))
        ,
        caps.jobs,
      ),
      takeBounded(
        ctx.db
        .query("apiKeys")
        .withIndex("by_move_status", (q) => q.eq("moveId", args.moveId))
        ,
        caps.keysAndLinks,
      ),
      takeBounded(
        ctx.db
        .query("shareLinks")
        .withIndex("by_move_status", (q) => q.eq("moveId", args.moveId))
        ,
        caps.keysAndLinks,
      ),
      ctx.db
        .query("auditLogs")
        .withIndex("by_shared_move_time", (q) => q.eq("moveId", args.moveId).eq("projectionOnly", undefined))
        .order("desc")
        .take(25),
    ]);

    const items = itemsScan.rows;
    const boxes = boxesScan.rows;
    const boxItems = boxItemsScan.rows;
    const photos = photosScan.rows;
    const uploadSessions = uploadSessionsScan.rows;
    const exportJobs = exportJobsScan.rows;
    const aiJobs = aiJobsScan.rows;
    const apiKeys = apiKeysScan.rows;
    const shareLinks = shareLinksScan.rows;
    const capped = cappedFields(
      {
        items: itemsScan,
        boxes: boxesScan,
        boxItems: boxItemsScan,
        photos: photosScan,
        uploadSessions: uploadSessionsScan,
        exportJobs: exportJobsScan,
        aiJobs: aiJobsScan,
        apiKeys: apiKeysScan,
        shareLinks: shareLinksScan,
      },
      adminMoveDerivedFields,
    );

    await recordAdminAccess(
      ctx,
      admin,
      "admin.move_viewed",
      { moveId: args.moveId, householdId: move.householdId },
      { table: "moves", id: args.moveId }
    );

    return {
      kind: "move" as const,
      move: safeMoveSummary(move),
      household: household ? safeHouseholdSummary(household) : null,
      counts: {
        items: items.length,
        boxes: boxes.length,
        assignments: boxItems.length,
        photos: photos.length,
        photoBytes: sumBy(photos, (photo) => photo.sizeBytes),
        uploadSessions: uploadSessions.length,
        exportJobs: exportJobs.length,
        exportBytes: sumBy(exportJobs, (job) => job.sizeBytes),
        aiJobs: aiJobs.length,
        aiEstimatedCents: sumBy(aiJobs, (job) => job.cost?.estimatedCents),
        activeApiKeys: countEffectivelyActiveApiKeys(apiKeys, now),
        activeShareLinks: shareLinks.filter(
          (link) => link.status === "active" && link.expiresAt > now
        ).length,
      },
      distributions: {
        itemsByStatus: countBy(items, (item) => item.status),
        boxesByStatus: countBy(boxes, (box) => box.status),
        photosByPrivacy: countBy(photos, (photo) => photo.privacyLevel),
        exportsByStatus: countBy(exportJobs, (job) => job.status),
        aiJobsByStatus: countBy(aiJobs, (job) => job.status),
      },
      // Counts named here are lower bounds; distributions named here are partial.
      ...splitCapped(capped),
      recentAudit: recentAudit.map(safeAuditSummary),
    };
  },
});

const adminSearchScanCap = 3000;

const adminUserCountFields = {
  memberships: true,
  activeMemberships: true,
  ownedHouseholds: true,
  createdMoves: true,
};
const adminUserListFields = ["ownedHouseholdsList", "createdMovesList", "membershipsList"];
const adminUserDerivedFields = {
  memberships: ["memberships", "activeMemberships", "membershipsList"],
  ownedHouseholds: ["ownedHouseholds", "ownedHouseholdsList"],
  createdMoves: ["createdMoves", "createdMovesList"],
};

// Each detail scan -> the counts ("..."), distributions ("...By...") and lists
// ("...List") computed from it.
export const adminHouseholdDerivedFields = {
  memberships: ["memberships", "activeMemberships", "membershipsByRole", "membersList"],
  moves: ["moves", "activeMoves", "movesByStatus", "movesByType", "movesList"],
  items: ["items"],
  boxes: ["boxes"],
  photos: ["photos", "photoBytes"],
  exportJobs: ["exportJobs", "exportBytes"],
  aiJobs: ["aiJobs", "aiEstimatedCents", "aiJobsByStatus"],
  apiKeys: ["activeApiKeys"],
  shareLinks: ["activeShareLinks"],
};

export const adminMoveDerivedFields = {
  items: ["items", "itemsByStatus"],
  boxes: ["boxes", "boxesByStatus"],
  boxItems: ["assignments"],
  photos: ["photos", "photoBytes", "photosByPrivacy"],
  uploadSessions: ["uploadSessions"],
  exportJobs: ["exportJobs", "exportBytes", "exportsByStatus"],
  aiJobs: ["aiJobs", "aiEstimatedCents", "aiJobsByStatus"],
  apiKeys: ["activeApiKeys"],
  shareLinks: ["activeShareLinks"],
};

/** Splits capped field names into counts, distributions and lists. */
export function splitCapped(capped: string[]) {
  const truncatedLists = capped.filter((field) => field.endsWith("List"));
  const cappedDistributions = capped.filter(
    (field) => !field.endsWith("List") && /By[A-Z]/.test(field),
  );
  const cappedCounts = capped.filter(
    (field) => !truncatedLists.includes(field) && !cappedDistributions.includes(field),
  );
  return {
    isCapped: capped.length > 0,
    cappedCounts,
    cappedDistributions,
    truncatedLists,
  };
}

export const adminDetailScanCaps = {
  relatedRecords: 500,
  memberships: 500,
  moves: 500,
  items: 1500,
  boxes: 1500,
  photos: 1500,
  jobs: 1000,
  keysAndLinks: 500,
} as const;

function uniqueById<T extends { _id: string }>(rows: T[]) {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row._id)) return false;
    seen.add(row._id);
    return true;
  });
}

async function exactDoc<TableName extends "households" | "moves">(
  ctx: MutationCtx,
  table: TableName,
  query: string,
): Promise<Doc<TableName>[]> {
  const id = ctx.db.normalizeId(table, query);
  if (!id) return [];
  const doc = await ctx.db.get(id);
  return doc ? [doc as Doc<TableName>] : [];
}

async function exactUserMatches(ctx: MutationCtx, query: string) {
  const [byId, byEmail] = await Promise.all([
    (async () => {
      const id = ctx.db.normalizeId("users", query);
      return id ? await ctx.db.get(id) : null;
    })(),
    query.includes("@")
      ? ctx.db
          .query("users")
          .withIndex("by_email", (q) => q.eq("email", query.toLowerCase()))
          .take(5)
      : Promise.resolve([] as Doc<"users">[]),
  ]);
  return [...(byId ? [byId] : []), ...byEmail];
}

async function recentAuditsByCategory(
  ctx: MutationCtx,
  category: Doc<"auditLogs">["category"],
  limit: number
) {
  return await ctx.db
    .query("auditLogs")
    .withIndex("by_shared_category_time", (q) => q.eq("category", category).eq("projectionOnly", undefined))
    .order("desc")
    .take(limit);
}

async function membershipsForUser(ctx: MutationCtx, userId: Id<"users">) {
  const statuses: Doc<"householdMemberships">["status"][] = [
    "active",
    "invited",
    "disabled",
  ];
  const membershipGroups = await Promise.all(
    statuses.map((status) =>
      takeBounded(
        ctx.db
          .query("householdMemberships")
          .withIndex("by_user_status", (q) =>
            q.eq("userId", userId).eq("status", status)
          ),
        adminDetailScanCaps.memberships,
      )
    )
  );

  return {
    rows: membershipGroups.flatMap((group) => group.rows),
    truncated: membershipGroups.some((group) => group.truncated),
  };
}
