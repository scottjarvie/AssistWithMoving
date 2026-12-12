/**
 * Queue 2.0 pulse projection for Moving's canonical `queueItems`.
 *
 * Every write to a Queue item goes through `insertQueueItem`, `patchQueueItem`
 * or `deleteQueueItem`, which fold the item's transaction-local before and
 * after images into the owner's `queuePulseCounters` row in the same Convex
 * transaction (`applyQueuePulseTransition`). An integrity failure (a counter
 * underflow or an unsafe integer) never fails the person's write: the row is
 * marked not ready, its revision advances, and when a watch is active one
 * bounded backfill step is scheduled to recount.
 */
import { makeFunctionReference } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { QueuePulse } from "./queue2Kit/contract";
import {
  computeQueueItemContribution,
  EMPTY_QUEUE_PULSE,
  foldQueueTransitions,
  type QueueWatchItem,
} from "./queue2Kit/projection";
import { queueNeedsInput } from "./queue";
import { applyQueueItemBadgeTransition } from "./queueBadgeCounters";

type QueueItem = Doc<"queueItems">;
type Counter = Doc<"queuePulseCounters">;
type Reader = Pick<QueryCtx, "db">;

const backfillStepRef = makeFunctionReference<"mutation", { ownerUserId: Id<"users"> }>(
  "queuePulse:backfillStep",
);

/** A scheduled backfill that has not run for this long is presumed lost and may be rescheduled. */
export const BACKFILL_SCHEDULE_STALE_MS = 5 * 60_000;

/**
 * Map one Queue row to the shared watch lane. Archived rows and dismissed or
 * withdrawn suggestions leave the lane; open suggestions never contribute;
 * cancelled and expired handoffs contribute nothing.
 */
export function queueWatchItem(item: QueueItem | null): QueueWatchItem | null {
  if (!item || item.archivedAt !== undefined) return null;
  if (item.addedBy === "ai_suggestion" && item.suggestionStatus !== "accepted") {
    return item.suggestionStatus === "open"
      ? { status: "waiting", kind: "open_suggestion", needsInput: false, watchRevision: "" }
      : null;
  }
  let status: QueueWatchItem["status"];
  if (item.state === "done") {
    status = item.terminalReason === "canceled" || item.terminalReason === "expired" ? "cancelled" : "answered";
  } else if (item.state === "working") {
    status = "working";
  } else if (item.state === "needsYou") {
    // Persisted legacy rows: present them by their history, with the flag set.
    status = item.resultSummary ? "answered" : item.claimedAt !== undefined ? "working" : "waiting";
  } else {
    status = "waiting";
  }
  return {
    status,
    kind: "request",
    needsInput: queueNeedsInput(item),
    // Only content a watcher would act on. Versions, timestamps, claim leases,
    // attempt counters and audit-only fields are deliberately absent so
    // retries and bookkeeping never advance the revision.
    watchRevision: JSON.stringify([
      item.directive, item.summary ?? null, item.priority, item.nextStep ?? null,
      item.requiredAction ?? null, item.latestHumanResponse ?? null, item.resultSummary ?? null,
      item.resultRefs ?? null, item.terminalReason ?? null, item.failureCode ?? null,
      item.contextKind, item.contextRefId ?? null, item.contextLabel ?? null,
      item.fromRecord ?? null, item.attachmentPhotoIds ?? null,
    ]),
  };
}

export function ownerPulseCounter(ctx: Reader, ownerUserId: Id<"users">) {
  return ctx.db.query("queuePulseCounters").withIndex("by_owner", (q) => q.eq("ownerUserId", ownerUserId)).unique();
}

export function counterPulse(row: Counter): QueuePulse {
  return { v: 2, seq: row.seq, p: row.p, n: row.n, t: row.changedAtSec };
}

export function watchIsActive(row: Counter | null, nowMs: number) {
  return row?.watch?.status === "active" && row.watch.expiresAtMs > nowMs;
}

function sameWatchItem(a: QueueWatchItem | null, b: QueueWatchItem | null) {
  if (!a || !b) return a === b;
  return a.kind === b.kind && a.status === b.status && a.needsInput === b.needsInput && a.watchRevision === b.watchRevision;
}

/**
 * Fold one item transition into its owner's projection, in the caller's
 * transaction. Never throws for a projection integrity problem.
 */
export async function applyQueuePulseTransition(
  ctx: MutationCtx,
  before: QueueItem | null,
  after: QueueItem | null,
): Promise<void> {
  const ownerUserId = (after ?? before)?.ownerUserId;
  if (!ownerUserId) return;
  if (before && after && before.ownerUserId !== after.ownerUserId) {
    // Queue ownership never changes today. If it ever does, treat it as a
    // removal from one Queue and an addition to the other.
    await applyQueuePulseTransition(ctx, before, null);
    await applyQueuePulseTransition(ctx, null, after);
    return;
  }
  const transition = { before: queueWatchItem(before), after: queueWatchItem(after) };
  if (sameWatchItem(transition.before, transition.after)) return;

  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  // A neutral fold seeded with only this item's prior contribution detects a
  // consequential change without trusting (or underflowing) stored totals.
  const neutral: QueuePulse = { ...EMPTY_QUEUE_PULSE, ...computeQueueItemContribution(transition.before) };
  let consequential: boolean;
  try {
    consequential = foldQueueTransitions(neutral, [transition], nowSec) !== neutral;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    consequential = true;
  }
  if (!consequential) return;

  const row = await ownerPulseCounter(ctx, ownerUserId);
  if (!row) {
    // The first consequential write creates the revision so a later backfill
    // can detect drift. Counts publish only after a complete recount.
    await ctx.db.insert("queuePulseCounters", {
      ownerUserId, seq: 1, p: 0, n: 0, changedAtSec: nowSec, ready: false,
    });
    return;
  }
  try {
    if (row.ready) {
      const updated = foldQueueTransitions(counterPulse(row), [transition], nowSec);
      if (updated.seq === row.seq) return;
      await ctx.db.patch(row._id, { seq: updated.seq, p: updated.p, n: updated.n, changedAtSec: updated.t });
    } else {
      // While rebuilding, stored totals are not authoritative. Advance only the
      // revision so an in-flight backfill restarts on drift.
      const updated = foldQueueTransitions({ ...neutral, seq: row.seq, t: row.changedAtSec }, [transition], nowSec);
      await ctx.db.patch(row._id, { seq: updated.seq, changedAtSec: updated.t });
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    await invalidateQueuePulse(ctx, row, nowMs);
  }
}

/**
 * Mark the projection for recount without failing the caller's write: not
 * ready, revision advanced, and a single bounded backfill step scheduled when
 * someone is actively watching.
 */
export async function invalidateQueuePulse(ctx: MutationCtx, row: Counter, nowMs = Date.now()) {
  const seq = Number.isSafeInteger(row.seq + 1) ? row.seq + 1 : 1;
  const changedAtSec = Math.max(row.changedAtSec, Math.floor(nowMs / 1000));
  const schedule = watchIsActive(row, nowMs) &&
    (row.backfillScheduledAt === undefined || nowMs - row.backfillScheduledAt > BACKFILL_SCHEDULE_STALE_MS);
  await ctx.db.patch(row._id, {
    ready: false, backfill: undefined, seq, changedAtSec,
    ...(schedule ? { backfillScheduledAt: nowMs } : {}),
  });
  if (schedule) await ctx.scheduler.runAfter(0, backfillStepRef, { ownerUserId: row.ownerUserId });
}

/** Insert a Queue item and fold it into the pulse in the same transaction. */
export async function insertQueueItem(
  ctx: MutationCtx,
  doc: Omit<QueueItem, "_id" | "_creationTime">,
): Promise<Id<"queueItems">> {
  const id = await ctx.db.insert("queueItems", doc);
  const after = await ctx.db.get(id);
  await applyQueuePulseTransition(ctx, null, after);
  await applyQueueItemBadgeTransition(ctx, null, after);
  return id;
}

/**
 * Patch a Queue item using its actual transaction-local before image, so a
 * second write in the same mutation never folds a stale preimage.
 */
export async function patchQueueItem(
  ctx: MutationCtx,
  id: Id<"queueItems">,
  patch: Partial<Omit<QueueItem, "_id" | "_creationTime">>,
): Promise<void> {
  const before = await ctx.db.get(id);
  await ctx.db.patch(id, patch);
  const after = await ctx.db.get(id);
  await applyQueuePulseTransition(ctx, before, after);
  await applyQueueItemBadgeTransition(ctx, before, after);
}

/** Delete a Queue item (move purge, test reset) and fold the removal. */
export async function deleteQueueItem(ctx: MutationCtx, id: Id<"queueItems">): Promise<void> {
  const before = await ctx.db.get(id);
  if (!before) return;
  await ctx.db.delete(id);
  await applyQueuePulseTransition(ctx, before, null);
  await applyQueueItemBadgeTransition(ctx, before, null);
}

/**
 * Stop the owner's Queue watch only when it is bound to this exact connection.
 * Called in the same transaction as every pause, revoke, narrowing, limit
 * change, forget or AI reduction of that connection; other connections'
 * watches are untouched. Read paths also refuse any lease whose bound
 * authority revision changed, so a missed call still fails closed.
 */
export async function stopQueueWatchForConnection(
  ctx: MutationCtx,
  ownerUserId: Id<"users">,
  connectionId: Id<"aiAccessConnections">,
): Promise<boolean> {
  const row = await ownerPulseCounter(ctx, ownerUserId);
  const watch = row?.watch;
  if (!row || !watch || row.watchConnectionId !== connectionId) return false;
  if (watch.status !== "pending" && watch.status !== "active") return false;
  await ctx.db.patch(row._id, { watch: { ...watch, status: "stopped" } });
  return true;
}
