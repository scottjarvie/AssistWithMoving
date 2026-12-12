import type { PaginationResult } from "convex/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { queueEntryOwnerUserId } from "./lib/queueAccess";
import {
  captureBadgeContribution,
  findMoveQueueBadgeCounter,
  queueItemBadgeContribution,
} from "./lib/queueBadgeCounters";

function requireCompletePage(page: PaginationResult<unknown>, batch: number) {
  if (page.pageStatus === "SplitRequired") {
    // The page may be incomplete. Leave the cursor and partial totals intact.
    throw new ConvexError(`Badge backfill page exceeded its byte budget. Retry with batch ${Math.max(1, Math.floor(batch / 2))}.`);
  }
}

// Repeat with the same pair until isDone. The checkpoint lives in Convex, so
// retries and interrupted callers cannot double-count a page or publish a partial sum.
export const backfill = internalMutation({
  args: { moveId: v.id("moves"), userId: v.id("users"), batch: v.optional(v.number()) },
  handler: async (ctx, { moveId, userId, batch }) => {
    const [move, user] = await Promise.all([ctx.db.get(moveId), ctx.db.get(userId)]);
    if (!move || user?.status !== "active") return { isDone: true, skipped: true };

    const row = await findMoveQueueBadgeCounter(ctx, { moveId, userId });
    if (row?.complete) return { isDone: true, skipped: false };

    const phase = row?.backfill?.phase ?? "queueItems";
    const options = {
      cursor: row?.backfill?.cursor ?? null,
      numItems: batch !== undefined && Number.isFinite(batch)
        ? Math.max(1, Math.min(100, Math.floor(batch)))
        : 100,
      maximumBytesRead: 2_000_000,
    };
    let suggestions = row?.backfill?.suggestions ?? 0;
    let needsYou = row?.backfill?.needsYou ?? 0;
    let next = row?.backfill;

    // Both indexes order by creation time. Metadata writes and stamping an
    // explicit capture owner equal to its creator cannot move rows across a cursor.
    if (phase === "queueItems") {
      const page = await ctx.db.query("queueItems")
        .withIndex("by_owner_created", (q) => q.eq("ownerUserId", userId))
        .paginate(options);
      requireCompletePage(page, options.numItems);
      for (const item of page.page) {
        if (item.moveId !== moveId) continue;
        const counts = queueItemBadgeContribution(item);
        suggestions += counts.suggestions;
        needsYou += counts.needsYou;
      }
      next = {
        phase: page.isDone ? "captures" : "queueItems",
        cursor: page.isDone ? null : page.continueCursor,
        suggestions,
        needsYou,
      };
    } else {
      const page = await ctx.db.query("ingestionQueueEntries")
        .withIndex("by_move_created", (q) => q.eq("moveId", moveId))
        .paginate(options);
      requireCompletePage(page, options.numItems);
      for (const entry of page.page) {
        if (queueEntryOwnerUserId(entry) === userId) needsYou += captureBadgeContribution(entry);
      }
      next = page.isDone ? undefined : {
        phase: "captures", cursor: page.continueCursor, suggestions, needsYou,
      };
    }

    const fields = {
      complete: next === undefined,
      suggestions: next ? 0 : suggestions,
      needsYou: next ? 0 : needsYou,
      backfill: next,
      updatedAt: Date.now(),
    };
    if (row) await ctx.db.patch(row._id, fields);
    else await ctx.db.insert("moveQueueBadgeCounters", { householdId: move.householdId, moveId, userId, ...fields });
    return { isDone: fields.complete, skipped: false };
  },
});

export const eraseForUser = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const rows = await ctx.db.query("moveQueueBadgeCounters")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(100);
    for (const row of rows) await ctx.db.delete(row._id);
    if (rows.length === 100) await ctx.scheduler.runAfter(0, internal.queueBadgeCounters.eraseForUser, { userId });
  },
});
