import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { captureNeedsInput, queueIsWork, queueNeedsInput } from "./queue";
import { queueEntryOwnerUserId } from "./queueAccess";

type QueueItem = Doc<"queueItems">;
type Capture = Doc<"ingestionQueueEntries">;
type CaptureFields = Omit<Capture, "_id" | "_creationTime">;
type BadgeCounts = { suggestions: number; needsYou: number };
type BadgeScope = { moveId: Id<"moves">; userId: Id<"users"> };
type Contribution = BadgeScope & BadgeCounts;

export function queueItemBadgeContribution(
  item: Pick<QueueItem, "addedBy" | "suggestionStatus" | "archivedAt" | "needsInput" | "state">,
): BadgeCounts {
  return {
    suggestions: Number(
      item.addedBy === "ai_suggestion" &&
      item.suggestionStatus === "open" &&
      item.archivedAt === undefined,
    ),
    needsYou: Number(queueIsWork(item) && queueNeedsInput(item)),
  };
}

export function captureBadgeContribution(
  entry: Pick<Capture, "status" | "needsInput">,
): number {
  return Number(entry.status !== "discarded" && captureNeedsInput(entry));
}

export function findMoveQueueBadgeCounter(
  ctx: Pick<QueryCtx, "db">,
  { moveId, userId }: BadgeScope,
) {
  return ctx.db.query("moveQueueBadgeCounters")
    .withIndex("by_move_user", (q) => q.eq("moveId", moveId).eq("userId", userId))
    .unique();
}

async function applyDelta(
  ctx: MutationCtx,
  scope: BadgeScope,
  suggestionsDelta: number,
  needsYouDelta: number,
) {
  if (suggestionsDelta === 0 && needsYouDelta === 0) return;
  const row = await findMoveQueueBadgeCounter(ctx, scope);
  if (!row) return;

  const updatedAt = Date.now();
  if (!row.complete) {
    // A contributing row changed while the cursor was parked. The next page
    // starts from scratch, so a partial sum can never be published after drift.
    if (row.backfill) await ctx.db.patch(row._id, { backfill: undefined, updatedAt });
    return;
  }

  const suggestions = row.suggestions + suggestionsDelta;
  const needsYou = row.needsYou + needsYouDelta;
  if (!Number.isSafeInteger(suggestions) || suggestions < 0 ||
      !Number.isSafeInteger(needsYou) || needsYou < 0) {
    // Fall back to the source rows until the next backfill repairs the counter.
    await ctx.db.patch(row._id, { complete: false, backfill: undefined, updatedAt });
    return;
  }
  await ctx.db.patch(row._id, { suggestions, needsYou, updatedAt });
}

async function applyTransition(
  ctx: MutationCtx,
  before: Contribution | null,
  after: Contribution | null,
) {
  if (before && after && before.moveId === after.moveId && before.userId === after.userId) {
    await applyDelta(ctx, after, after.suggestions - before.suggestions, after.needsYou - before.needsYou);
    return;
  }
  if (before) await applyDelta(ctx, before, -before.suggestions, -before.needsYou);
  if (after) await applyDelta(ctx, after, after.suggestions, after.needsYou);
}

export function applyQueueItemBadgeTransition(
  ctx: MutationCtx,
  before: QueueItem | null,
  after: QueueItem | null,
) {
  const contribution = (item: QueueItem | null): Contribution | null => item && ({
    moveId: item.moveId,
    userId: item.ownerUserId,
    ...queueItemBadgeContribution(item),
  });
  return applyTransition(ctx, contribution(before), contribution(after));
}

function applyCaptureBadgeTransition(
  ctx: MutationCtx,
  before: CaptureFields | null,
  after: CaptureFields | null,
) {
  const contribution = (entry: CaptureFields | null): Contribution | null => entry && ({
    moveId: entry.moveId,
    userId: queueEntryOwnerUserId(entry),
    suggestions: 0,
    needsYou: captureBadgeContribution(entry),
  });
  return applyTransition(ctx, contribution(before), contribution(after));
}

// Write captures through these helpers so the source and counter commit together.
export async function insertCaptureEntry(ctx: MutationCtx, entry: CaptureFields) {
  const id = await ctx.db.insert("ingestionQueueEntries", entry);
  await applyCaptureBadgeTransition(ctx, null, entry);
  return id;
}

export async function patchCaptureEntry(
  ctx: MutationCtx,
  id: Id<"ingestionQueueEntries">,
  patch: Partial<CaptureFields>,
) {
  const affectsBadge = (["status", "needsInput", "ownerUserId", "createdByUserId", "moveId"] as const)
    .some((field) => Object.hasOwn(patch, field));
  const before = affectsBadge ? await ctx.db.get(id) : null;
  await ctx.db.patch(id, patch);
  if (before) await applyCaptureBadgeTransition(ctx, before, { ...before, ...patch });
}

export async function deleteCaptureEntry(ctx: MutationCtx, id: Id<"ingestionQueueEntries">) {
  const before = await ctx.db.get(id);
  if (!before) return;
  await ctx.db.delete(id);
  await applyCaptureBadgeTransition(ctx, before, null);
}
