import { adminProofArgs } from "./lib/adminProof";
import { ConvexError, v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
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
import {
  cappedFields,
  createReadBudget,
  estimateDocumentBytes,
  takeBounded,
  type ReadBudget,
} from "./lib/boundedRead";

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

/** Server-side page gate for /admin: true only for an active admin account.
 * It returns a bare boolean so non-admins learn nothing; every admin read and
 * write still enforces its own guard. */
export const viewerIsAdmin = query({
  args: { ...adminProofArgs },
  handler: async (ctx, args): Promise<boolean> => {
    try {
      await requireAppAdmin(ctx, args.adminProof);
      return true;
    } catch {
      return false;
    }
  },
});

export const overview = mutation({
  args: { ...adminProofArgs },
  handler: async (ctx, args) => {
    const admin = await requireAppAdmin(ctx, args.adminProof);
    // One read budget shared by every scan below.
    const budget = createReadBudget();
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
      takeBounded(ctx.db.query("users").order("desc"), caps.users, budget),
      takeBounded(ctx.db.query("households").order("desc"), caps.households, budget),
      takeBounded(ctx.db.query("moves").order("desc"), caps.moves, budget),
      takeBounded(ctx.db.query("items").order("desc"), caps.items, budget),
      takeBounded(ctx.db.query("boxes").order("desc"), caps.boxes, budget),
      takeBounded(ctx.db.query("itemPhotos").order("desc"), caps.itemPhotos, budget),
      takeBounded(
        ctx.db.query("photoUploadSessions").order("desc"),
        caps.photoUploadSessions, budget,
      ),
      takeBounded(ctx.db.query("exportJobs").order("desc"), caps.exportJobs, budget),
      takeBounded(ctx.db.query("aiJobs").order("desc"), caps.aiJobs, budget),
      takeBounded(ctx.db.query("apiKeys").order("desc"), caps.apiKeys, budget),
      takeBounded(ctx.db.query("shareLinks").order("desc"), caps.shareLinks, budget),
      recentAuditsByCategory(ctx, "admin", 10, budget),
      recentAuditsByCategory(ctx, "apiKey", 8, budget),
      recentAuditsByCategory(ctx, "export", 8, budget),
      recentAuditsByCategory(ctx, "ai", 8, budget),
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

    const recentAuditPartial = [adminAudits, apiAudits, exportAudits, aiAudits].some(
      (scan) => scan.partial,
    );
    const recentAudit = [
      ...adminAudits.rows,
      ...apiAudits.rows,
      ...exportAudits.rows,
      ...aiAudits.rows,
    ]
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
      // True when the read budget ran out before the full recent audit list.
      recentAuditPartial,
    };
  },
});

// Admin search scans each table newest first. A page stops at `limit` matches,
// the per-page scan cap or the read budget, and returns `continueCursor` so
// the dashboard can load older matches page by page: a title that only exists
// on an old record is always reachable.
export const search = mutation({
  args: { ...adminProofArgs,
    query: v.string(),
    limit: v.optional(v.number()),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const admin = await requireAppAdmin(ctx, args.adminProof);
    const query = args.query.trim();
    const limit = clampLimit(args.limit, 8, 20);

    if (query.length < 2) {
      return {
        query,
        users: [],
        households: [],
        moves: [],
        truncated: false,
        continueCursor: null,
      };
    }

    const position = decodeAdminSearchCursor(args.cursor);
    const budget = createReadBudget();
    const firstPage = args.cursor === undefined;
    // Exact id / email hits are point reads, returned on the first page.
    // They take their page slots first, so the scan only gathers as many
    // matches as still fit: the cursor never moves past a scanned match that
    // was not returned.
    const [exactUsers, exactHouseholds, exactMoves] = firstPage
      ? await Promise.all([
          exactUserMatches(ctx, query),
          exactDoc(ctx, "households", query),
          exactDoc(ctx, "moves", query),
        ])
      : [[] as Doc<"users">[], [] as Doc<"households">[], [] as Doc<"moves">[]];
    const slots = (exact: unknown[]) => Math.max(0, limit - exact.length);
    const [usersPage, householdsPage, movesPage] = await Promise.all([
      searchTablePage(ctx, "users", position.users, slots(exactUsers), budget, (user) =>
        matchesAdminSearch(query, [user._id, user.email, user.name])
      ),
      searchTablePage(ctx, "households", position.households, slots(exactHouseholds), budget, (household) =>
        matchesAdminSearch(query, [
          household._id,
          household.name,
          household.slug,
          household.ownerUserId,
        ])
      ),
      searchTablePage(ctx, "moves", position.moves, slots(exactMoves), budget, (move) =>
        matchesAdminSearch(query, [
          move._id,
          move.householdId,
          move.title,
          move.type,
          move.status,
          move.origin,
          move.destination,
        ])
      ),
    ]);

    // Every scanned match is returned; exact hits beyond `limit` (only when an
    // email has more accounts than the page holds) are still found by the scan.
    // Exact hits returned on the first page ride in the cursor so the scan
    // never returns them a second time on a later page.
    const returned = position.returned ?? {};
    const notReturned = <T extends { _id: string }>(table: AdminSearchTable, docs: T[]) => {
      const seen = new Set(returned[table] ?? []);
      return docs.filter((doc) => !seen.has(doc._id));
    };
    const usersShown = uniqueById([...exactUsers.slice(0, limit), ...notReturned("users", usersPage.matches)]);
    const householdsShown = uniqueById([
      ...exactHouseholds.slice(0, limit),
      ...notReturned("households", householdsPage.matches),
    ]);
    const movesShown = uniqueById([...exactMoves.slice(0, limit), ...notReturned("moves", movesPage.matches)]);
    const matchingUsers = usersShown.map(safeUserSummary);
    const matchingHouseholds = householdsShown.map(safeHouseholdSummary);
    const matchingMoves = movesShown.map(safeMoveSummary);
    const carry = (table: AdminSearchTable, exact: { _id: string }[]) => [
      ...(returned[table] ?? []),
      ...exact.slice(0, limit).map((doc) => doc._id),
    ];
    const continueCursor = encodeAdminSearchCursor({
      users: usersPage.nextBefore,
      households: householdsPage.nextBefore,
      moves: movesPage.nextBefore,
      returned: {
        users: carry("users", exactUsers),
        households: carry("households", exactHouseholds),
        moves: carry("moves", exactMoves),
      },
    });

    await recordAdminAccess(ctx, admin, "admin.search_performed", {
      queryLength: query.length,
      continued: !firstPage,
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
      // True when older records were not searched yet: pass continueCursor
      // back as `cursor` to search them.
      truncated: continueCursor !== null,
      continueCursor,
    };
  },
});

/**
 * Where one table's search continues: rows at or below `t` (_creationTime),
 * excluding `ids` already scanned at exactly `t`. The id set makes the cursor
 * safe when several rows share a creation time (e.g. imported data): a page
 * boundary inside a tie never skips or repeats a row. null = table exhausted.
 */
export type AdminSearchTablePosition = { t: number; ids: string[] } | null;
type AdminSearchTable = "users" | "households" | "moves";
type AdminSearchPosition = Record<AdminSearchTable, AdminSearchTablePosition> & {
  /** Exact id/email hits already returned on the first page: never repeated. */
  returned?: Partial<Record<AdminSearchTable, string[]>>;
};

/** Start of a search: every table continues from the newest row. */
const adminSearchStart = (): AdminSearchTablePosition => ({ t: Number.MAX_SAFE_INTEGER, ids: [] });

export function decodeAdminSearchCursor(cursor: string | undefined): AdminSearchPosition {
  if (cursor === undefined) {
    return { users: adminSearchStart(), households: adminSearchStart(), moves: adminSearchStart() };
  }
  try {
    const parsed = JSON.parse(cursor) as Partial<Record<AdminSearchTable, unknown>>;
    const read = (value: unknown): AdminSearchTablePosition => {
      if (!value || typeof value !== "object") return null;
      const { t, ids } = value as { t?: unknown; ids?: unknown };
      if (typeof t !== "number" || !Number.isFinite(t)) return null;
      return {
        t,
        ids: Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [],
      };
    };
    const returnedRaw = (parsed as { returned?: unknown }).returned;
    const returned: Partial<Record<AdminSearchTable, string[]>> = {};
    if (returnedRaw && typeof returnedRaw === "object") {
      for (const table of ["users", "households", "moves"] as const) {
        const ids = (returnedRaw as Record<string, unknown>)[table];
        if (Array.isArray(ids)) {
          returned[table] = ids.filter((id): id is string => typeof id === "string");
        }
      }
    }
    return {
      users: read(parsed.users),
      households: read(parsed.households),
      moves: read(parsed.moves),
      returned,
    };
  } catch {
    throw new ConvexError("Invalid admin search cursor.");
  }
}

/** null when every table is exhausted. */
export function encodeAdminSearchCursor(position: AdminSearchPosition) {
  if (position.users === null && position.households === null && position.moves === null) {
    return null;
  }
  const returned = Object.fromEntries(
    Object.entries(position.returned ?? {}).filter(([, ids]) => ids && ids.length > 0),
  );
  return JSON.stringify(
    Object.keys(returned).length > 0
      ? { users: position.users, households: position.households, moves: position.moves, returned }
      : { users: position.users, households: position.households, moves: position.moves },
  );
}

/**
 * One page of one table, newest first, continuing from `position`. Returns
 * the position after the last scanned row (null once the table is exhausted).
 */
export const adminSearchTieRefusal =
  "Too many records share one creation time to continue this search. Narrow the search text.";

export async function searchTablePage<TableName extends "users" | "households" | "moves">(
  ctx: MutationCtx,
  table: TableName,
  position: AdminSearchTablePosition,
  limit: number,
  budget: ReadBudget,
  matches: (doc: Doc<TableName>) => boolean,
): Promise<{ matches: Doc<TableName>[]; nextBefore: AdminSearchTablePosition }> {
  if (position === null) {
    return { matches: [], nextBefore: null };
  }
  const found: Doc<TableName>[] = [];
  if (limit <= 0 || budget.remainingBytes <= 0) {
    // No room on this page: continue from the same position next time.
    return { matches: found, nextBefore: position };
  }
  const skip = new Set(position.ids);
  let scanned = 0;
  // Ids scanned so far at the current (oldest) creation time.
  let tieTime = position.t;
  let tieIds = [...position.ids];
  const rows = ctx.db
    .query(table)
    // `t` is a _creationTime; the generic table union needs the cast.
    .withIndex("by_creation_time", (q) => q.lte("_creationTime", position.t as never))
    .order("desc");
  for await (const row of rows) {
    const doc = row as Doc<TableName>;
    // Charge every row the database returned, including rows skipped below.
    scanned += 1;
    budget.remainingBytes -= estimateDocumentBytes(doc);
    if (doc._creationTime === position.t && skip.has(doc._id)) {
      // Already returned tie rows are skipped, but never read past the
      // budget: stop now with a controlled refusal rather than read on toward
      // Convex's transaction limit or return a page that cannot advance.
      if (budget.remainingBytes <= 0 || scanned >= adminSearchScanCap) {
        throw new ConvexError(adminSearchTieRefusal);
      }
      continue;
    }
    if (doc._creationTime !== tieTime) {
      tieTime = doc._creationTime;
      tieIds = [];
    }
    tieIds.push(doc._id);
    if (tieIds.length > adminSearchScanCap) {
      // Only possible if thousands of rows share one creation time; refuse
      // rather than grow the cursor and re-read cost without bound.
      throw new ConvexError(adminSearchTieRefusal);
    }
    if (matches(doc)) found.push(doc);
    if (
      found.length >= limit ||
      scanned >= adminSearchScanCap ||
      budget.remainingBytes <= 0
    ) {
      return { matches: found, nextBefore: { t: tieTime, ids: tieIds } };
    }
  }
  return { matches: found, nextBefore: null };
}

export const getUser = mutation({
  args: { ...adminProofArgs,
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const admin = await requireAppAdmin(ctx, args.adminProof);
    // One read budget shared by every scan below.
    const budget = createReadBudget();
    const user = await ctx.db.get(args.userId);
    if (!user) {
      return null;
    }

    const [membershipsScan, ownedHouseholdsScan, createdMovesScan, recentAudit] =
      await Promise.all([
        membershipsForUser(ctx, args.userId, budget),
        takeBounded(
          ctx.db
            .query("households")
            .withIndex("by_owner", (q) => q.eq("ownerUserId", args.userId)),
          adminDetailScanCaps.relatedRecords, budget,
        ),
        takeBounded(
          ctx.db
            .query("moves")
            .withIndex("by_created_by", (q) => q.eq("createdByUserId", args.userId)),
          adminDetailScanCaps.relatedRecords, budget,
        ),
        recentAuditRows(
          ctx.db
            .query("auditLogs")
            .withIndex("by_shared_actor_time", (q) =>
              q.eq("actorUserId", args.userId).eq("projectionOnly", undefined)
            )
            .order("desc"),
          20, budget,
        ),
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
      recentAudit: recentAudit.rows.map(safeAuditSummary),
      // True when the read budget ran out before the full recent list.
      recentAuditPartial: recentAudit.partial,
    };
  },
});

export const getHousehold = mutation({
  args: { ...adminProofArgs,
    householdId: v.id("households"),
  },
  handler: async (ctx, args) => {
    const admin = await requireAppAdmin(ctx, args.adminProof);
    // One read budget shared by every scan below.
    const budget = createReadBudget();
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
        caps.memberships, budget,
      ),
      takeBounded(
        ctx.db
        .query("moves")
        .withIndex("by_household_status", (q) =>
          q.eq("householdId", args.householdId)
        )
        ,
        caps.moves, budget,
      ),
      takeBounded(
        ctx.db
        .query("items")
        .withIndex("by_household", (q) => q.eq("householdId", args.householdId))
        ,
        caps.items, budget,
      ),
      takeBounded(
        ctx.db
        .query("boxes")
        .withIndex("by_household", (q) => q.eq("householdId", args.householdId))
        ,
        caps.boxes, budget,
      ),
      takeBounded(
        ctx.db
        .query("itemPhotos")
        .withIndex("by_household", (q) => q.eq("householdId", args.householdId))
        ,
        caps.photos, budget,
      ),
      takeBounded(
        ctx.db
        .query("exportJobs")
        .withIndex("by_household_created", (q) =>
          q.eq("householdId", args.householdId)
        )
        ,
        caps.jobs, budget,
      ),
      takeBounded(
        ctx.db
        .query("aiJobs")
        .withIndex("by_household_created", (q) =>
          q.eq("householdId", args.householdId)
        )
        ,
        caps.jobs, budget,
      ),
      takeBounded(
        ctx.db
        .query("apiKeys")
        .withIndex("by_household_status", (q) =>
          q.eq("householdId", args.householdId)
        )
        ,
        caps.keysAndLinks, budget,
      ),
      takeBounded(
        ctx.db
        .query("shareLinks")
        .withIndex("by_household_status", (q) =>
          q.eq("householdId", args.householdId)
        )
        ,
        caps.keysAndLinks, budget,
      ),
      recentAuditRows(
        ctx.db
          .query("auditLogs")
          .withIndex("by_shared_household_time", (q) =>
            q.eq("householdId", args.householdId).eq("projectionOnly", undefined)
          )
          .order("desc"),
        25, budget,
      ),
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
      recentAudit: recentAudit.rows.map(safeAuditSummary),
      // True when the read budget ran out before the full recent list.
      recentAuditPartial: recentAudit.partial,
    };
  },
});

export const getMove = mutation({
  args: { ...adminProofArgs,
    moveId: v.id("moves"),
  },
  handler: async (ctx, args) => {
    const admin = await requireAppAdmin(ctx, args.adminProof);
    // One read budget shared by every scan below.
    const budget = createReadBudget();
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
        caps.items, budget,
      ),
      takeBounded(
        ctx.db
        .query("boxes")
        .withIndex("by_move_status", (q) => q.eq("moveId", args.moveId))
        ,
        caps.boxes, budget,
      ),
      takeBounded(
        ctx.db
        .query("boxItems")
        .withIndex("by_move", (q) => q.eq("moveId", args.moveId))
        ,
        caps.items, budget,
      ),
      takeBounded(
        ctx.db
        .query("itemPhotos")
        .withIndex("by_move_created", (q) => q.eq("moveId", args.moveId))
        ,
        caps.photos, budget,
      ),
      takeBounded(
        ctx.db
        .query("photoUploadSessions")
        .withIndex("by_move_status", (q) => q.eq("moveId", args.moveId))
        ,
        caps.jobs, budget,
      ),
      takeBounded(
        ctx.db
        .query("exportJobs")
        .withIndex("by_move_created", (q) => q.eq("moveId", args.moveId))
        ,
        caps.jobs, budget,
      ),
      takeBounded(
        ctx.db
        .query("aiJobs")
        .withIndex("by_move_created", (q) => q.eq("moveId", args.moveId))
        ,
        caps.jobs, budget,
      ),
      takeBounded(
        ctx.db
        .query("apiKeys")
        .withIndex("by_move_status", (q) => q.eq("moveId", args.moveId))
        ,
        caps.keysAndLinks, budget,
      ),
      takeBounded(
        ctx.db
        .query("shareLinks")
        .withIndex("by_move_status", (q) => q.eq("moveId", args.moveId))
        ,
        caps.keysAndLinks, budget,
      ),
      recentAuditRows(
        ctx.db
          .query("auditLogs")
          .withIndex("by_shared_move_time", (q) => q.eq("moveId", args.moveId).eq("projectionOnly", undefined))
          .order("desc"),
        25, budget,
      ),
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
      recentAudit: recentAudit.rows.map(safeAuditSummary),
      // True when the read budget ran out before the full recent list.
      recentAuditPartial: recentAudit.partial,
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
  limit: number,
  budget: ReadBudget,
) {
  return await recentAuditRows(
    ctx.db
      .query("auditLogs")
      .withIndex("by_shared_category_time", (q) => q.eq("category", category).eq("projectionOnly", undefined))
      .order("desc"),
    limit,
    budget,
  );
}

/**
 * A "most recent N" audit list read inside the shared read budget. `partial`
 * is true only when the budget ran out before N rows were read (reaching N
 * is the normal case, not a cap).
 */
export async function recentAuditRows(
  source: Parameters<typeof takeBounded<Doc<"auditLogs">>>[0],
  limit: number,
  budget: ReadBudget,
) {
  const scan = await takeBounded(source, limit, budget);
  return { rows: scan.rows, partial: scan.truncated && scan.rows.length < limit };
}

async function membershipsForUser(
  ctx: MutationCtx,
  userId: Id<"users">,
  budget: ReadBudget,
) {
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
        adminDetailScanCaps.memberships, budget,
      )
    )
  );

  return {
    rows: membershipGroups.flatMap((group) => group.rows),
    truncated: membershipGroups.some((group) => group.truncated),
  };
}
