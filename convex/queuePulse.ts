/**
 * Queue 2.0 pulse and Watch My Queue for Assist With Moving.
 *
 * Reads (`read` for the website session, `readForMcp` for the canonical MCP
 * door) are queries: zero writes, zero scheduler calls. A watch lease is bound
 * to exactly one active, recorded, client-bound OAuth grant that holds Queue
 * work and covers every move (the whole watched lane). The website session is
 * never a grant, and a first-contact connection that has not been finalized is
 * never eligible.
 */
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { requireCurrentUser } from "./lib/auth";
import { accessState, connectionAccess, oauthIdentity, oauthScopes, readAccess } from "./lib/carriedAccess";
import { UNIDENTIFIED_LEGACY_CLIENT } from "./lib/mcpLegacyGrantGate";
import { requirePersonConnectionManagement } from "./lib/personConnectionManagement";
import { isAccountDeleted } from "./lib/proPassAccess";
import { serializeQueuePulse, type QueuePulseError } from "./lib/queue2Kit/contract";
import { canPublishBackfill, computeQueueItemContribution } from "./lib/queue2Kit/projection";
import {
  activateQueueWatch, expireQueueWatch, IDLE_QUEUE_WATCH, openQueueWatch, queueWatchReadError, stopQueueWatch,
  type QueueWatch,
} from "./lib/queue2Kit/watch";
import {
  counterPulse, ownerPulseCounter, queueWatchItem, watchIsActive,
} from "./lib/queuePulseProjection";

type Ctx = QueryCtx | MutationCtx;
type Counter = Doc<"queuePulseCounters">;
export type QueuePulseReply = { ok: true; body: string } | { ok: false; error: QueuePulseError };

/** The Queue power a watch needs. Every Queue tool uses it, list_queue_work included. */
export const QUEUE_WATCH_SCOPE = "moving.queue.work";
const WATCH_KEY = /^[A-Za-z0-9_-]{16,100}$/;
const BACKFILL_PAGE_SIZE = 100;
const MAX_CONNECTIONS = 50;

const ok = (row: Counter): QueuePulseReply => ({ ok: true, body: serializeQueuePulse(counterPulse(row)) });
const fail = (error: QueuePulseError): QueuePulseReply => ({ ok: false, error });

function storedWatch(row: Counter | null): QueueWatch {
  return row?.watch ?? IDLE_QUEUE_WATCH;
}

async function activeUser(ctx: Ctx, user: Doc<"users"> | null) {
  return Boolean(user && user.status === "active" && !(await isAccountDeleted(ctx, user._id)));
}

export type WatchGrant = {
  connection: Doc<"aiAccessConnections">;
  grant: Doc<"aiGrants">;
  /** The grant's client history key, as stored on the aiGrants row. */
  clientId: string;
  revision: number;
};

/**
 * Whether this connection may carry a Queue watch now. Fails closed for API
 * keys, forgotten or superseded registrations, unrecorded or unfinalized
 * (first-contact) connections, unbound or legacy-unidentified clients, any
 * non-active state, a removed Queue power, or a move-limited lane.
 */
export async function eligibleWatchGrant(
  ctx: Ctx, user: Doc<"users">, connection: Doc<"aiAccessConnections"> | null, nowMs: number,
): Promise<WatchGrant | null> {
  if (!connection || connection.ownerUserId !== user._id || connection.kind !== "oauth") return null;
  if (!connection.isCurrent || connection.forgottenAt !== undefined) return null;
  if (!connection.grantId || !connection.policy || connection.pendingFloor) return null;
  if (!connection.verifiedClientId.startsWith("oauth:")) return null;
  const grant = await ctx.db.get(connection.grantId);
  const clientId = grant?.clientId;
  if (!grant || grant.ownerUserId !== user._id || !clientId || clientId === "website" ||
    clientId === UNIDENTIFIED_LEGACY_CLIENT || clientId.startsWith("legacy:")) return null;
  let identity: string;
  try { identity = oauthIdentity(clientId); } catch { return null; }
  if (identity !== connection.verifiedClientId) return null;
  const root = await readAccess(ctx, user._id);
  if (!root || root.ownerUserId !== user._id) return null;
  const access = connectionAccess(root, connection);
  if (accessState(access, connection, nowMs) !== "active") return null;
  if (!oauthScopes(access).includes(QUEUE_WATCH_SCOPE) || access.moveIds !== undefined) return null;
  return { connection, grant, clientId, revision: access.revision };
}

async function eligibleWatchGrants(ctx: Ctx, user: Doc<"users">, nowMs: number) {
  const connections = await ctx.db.query("aiAccessConnections")
    .withIndex("by_owner_current", (q) => q.eq("ownerUserId", user._id).eq("isCurrent", true))
    .take(MAX_CONNECTIONS + 1);
  if (connections.length > MAX_CONNECTIONS) {
    throw new ConvexError("You have too many AI connections to choose from here. Forget unused ones in Settings → AI first.");
  }
  const eligible: WatchGrant[] = [];
  for (const connection of connections) {
    const grant = await eligibleWatchGrant(ctx, user, connection, nowMs);
    if (grant) eligible.push(grant);
  }
  return eligible;
}

/** The bound grant is still the same live authority the person chose. */
async function liveBinding(ctx: Ctx, user: Doc<"users">, row: Counter, nowMs: number) {
  if (!row.watchConnectionId || !row.watchGrantId || !row.watchClientId || row.watchRevision === undefined) return null;
  const binding = await eligibleWatchGrant(ctx, user, await ctx.db.get(row.watchConnectionId), nowMs);
  if (!binding || binding.grant._id !== row.watchGrantId || binding.clientId !== row.watchClientId ||
    binding.revision !== row.watchRevision) return null;
  return binding;
}

async function pulseFor(ctx: Ctx, user: Doc<"users">, row: Counter | null, handle: string | undefined, nowMs: number) {
  if (!row?.watch) return fail(row?.ready === false ? "not_ready" : "stopped");
  if (!(await liveBinding(ctx, user, row, nowMs))) return fail("stopped");
  const error = queueWatchReadError(row.watch, handle ?? row.watch.handle, nowMs, true, true);
  if (error) return fail(error);
  return row.ready ? ok(row) : fail("not_ready");
}

/** Website-session pulse. The route supplies trusted server time; the Convex clock is a floor. */
export const read = query({
  args: { handle: v.optional(v.string()), now: v.optional(v.number()) },
  handler: async (ctx, { handle, now }): Promise<QueuePulseReply> => {
    let user: Doc<"users">;
    try {
      await requirePersonConnectionManagement(ctx);
      user = await requireCurrentUser(ctx);
    } catch {
      return fail("unauthorized");
    }
    if (!(await activeUser(ctx, user))) return fail("unauthorized");
    if (handle !== undefined && !WATCH_KEY.test(handle)) return fail("stopped");
    const nowMs = Math.max(Date.now(), Number.isSafeInteger(now) ? now! : 0);
    return pulseFor(ctx, user, await ownerPulseCounter(ctx, user._id), handle, nowMs);
  },
});

/**
 * Canonical MCP pulse. The HTTP action passes the verified subject, the
 * caller's client history key and its current grant id. Fails closed unless
 * the lease is bound to exactly that grant and client.
 */
export const readForMcp = internalQuery({
  args: {
    subject: v.string(), clientId: v.string(), grantId: v.string(),
    handle: v.optional(v.string()), now: v.number(),
  },
  handler: async (ctx, args): Promise<QueuePulseReply> => {
    const user = await ctx.db.query("users").withIndex("by_clerk_user_id", (q) => q.eq("clerkUserId", args.subject)).unique();
    if (!user || !(await activeUser(ctx, user))) return fail("unauthorized");
    if (args.handle !== undefined && !WATCH_KEY.test(args.handle)) return fail("stopped");
    const row = await ownerPulseCounter(ctx, user._id);
    if (!row || row.watchGrantId !== args.grantId || row.watchClientId !== args.clientId) return fail("stopped");
    return pulseFor(ctx, user, row, args.handle, args.now);
  },
});

/** One bounded recount page over a stable index. Drift restarts from the new revision. */
async function advanceBackfill(ctx: MutationCtx, ownerUserId: Id<"users">) {
  const row = await ownerPulseCounter(ctx, ownerUserId);
  if (row?.ready) return { ready: true, row };
  const seq = row?.seq ?? 0;
  const build = row?.backfill && canPublishBackfill(row.backfill.seq, seq) ? row.backfill : undefined;
  const page = await ctx.db.query("queueItems")
    .withIndex("by_owner_created", (q) => q.eq("ownerUserId", ownerUserId))
    .paginate({ cursor: build?.cursor ?? null, numItems: BACKFILL_PAGE_SIZE });
  let p = build?.p ?? 0;
  let n = build?.n ?? 0;
  for (const item of page.page) {
    const contribution = computeQueueItemContribution(queueWatchItem(item));
    p += contribution.p;
    n += contribution.n;
  }
  // Reading the counter and publishing are one OCC transaction: any Queue
  // write after the read retries this page against the changed revision.
  const next = page.isDone
    ? { ready: true, p, n, backfill: undefined }
    : { ready: false, backfill: { seq, cursor: page.continueCursor, p, n } };
  if (row) await ctx.db.patch(row._id, next);
  else await ctx.db.insert("queuePulseCounters", { ownerUserId, seq: 0, p: 0, n: 0, changedAtSec: 0, ...next });
  return { ready: next.ready, row: await ownerPulseCounter(ctx, ownerUserId) };
}

/** Scheduled only by an integrity invalidation while a watch is active; continues one page at a time. */
export const backfillStep = internalMutation({
  args: { ownerUserId: v.id("users") },
  handler: async (ctx, { ownerUserId }) => {
    const { ready, row } = await advanceBackfill(ctx, ownerUserId);
    if (!row) return { ready };
    const nowMs = Date.now();
    if (!ready && watchIsActive(row, nowMs)) {
      await ctx.db.patch(row._id, { backfillScheduledAt: nowMs });
      await ctx.scheduler.runAfter(0, internal.queuePulse.backfillStep, { ownerUserId });
    } else if (row.backfillScheduledAt !== undefined) {
      await ctx.db.patch(row._id, { backfillScheduledAt: undefined });
    }
    return { ready };
  },
});

async function personUser(ctx: Ctx) {
  await requirePersonConnectionManagement(ctx);
  const user = await requireCurrentUser(ctx);
  if (!(await activeUser(ctx, user))) throw new ConvexError("An active Assist With Moving profile is required.");
  return user;
}

/** Website: run one bounded page of the recount. The client repeats while not ready. */
export const prepare = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await personUser(ctx);
    return { ready: (await advanceBackfill(ctx, user._id)).ready };
  },
});

/** Website: current watch and the connections that may carry one. */
export const watchOptions = query({
  args: {},
  handler: async (ctx) => {
    const user = await personUser(ctx);
    const nowMs = Date.now();
    const row = await ownerPulseCounter(ctx, user._id);
    const watch = expireQueueWatch(storedWatch(row), nowMs);
    const bound = row && watch.status === "active" ? await liveBinding(ctx, user, row, nowMs) : null;
    const eligible = await eligibleWatchGrants(ctx, user, nowMs);
    return {
      ready: row?.ready === true,
      generation: watch.generation,
      active: bound && watch.status === "active" ? {
        handle: watch.handle, minutes: watch.minutes, expiresAtMs: watch.expiresAtMs,
        grantId: bound.grant._id, label: bound.grant.label,
      } : null,
      connections: eligible.map(({ grant }) => ({ grantId: grant._id, label: grant.label })),
    };
  },
});

type StartResult =
  | { status: "active"; handle: string; minutes: 15 | 30; expiresAtMs: number; grantId: Id<"aiGrants">; label: string }
  | { status: "refused"; reason: "no_connection" | "choose_connection" | "connection_unavailable" | "not_ready" | "changed" };

/**
 * Website: start or explicitly renew a 15- or 30-minute watch on one chosen
 * connection. One eligible connection binds automatically; more than one
 * requires an explicit `grantId`; none refuses.
 */
export const startWatch = mutation({
  args: {
    minutes: v.union(v.literal(15), v.literal(30)),
    opKey: v.string(),
    expectedGeneration: v.number(),
    grantId: v.optional(v.id("aiGrants")),
    renewHandle: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<StartResult> => {
    const user = await personUser(ctx);
    if (!WATCH_KEY.test(args.opKey) || !Number.isSafeInteger(args.expectedGeneration) || args.expectedGeneration < 0 ||
      (args.renewHandle !== undefined && !WATCH_KEY.test(args.renewHandle))) {
      throw new ConvexError("That watch request is invalid. Open Watch my queue again.");
    }
    const nowMs = Date.now();
    const eligible = await eligibleWatchGrants(ctx, user, nowMs);
    let chosen: WatchGrant | undefined;
    if (args.grantId !== undefined) {
      chosen = eligible.find(({ grant }) => grant._id === args.grantId);
      if (!chosen) return { status: "refused", reason: "connection_unavailable" };
    } else if (eligible.length === 1) {
      chosen = eligible[0];
    } else {
      return { status: "refused", reason: eligible.length === 0 ? "no_connection" : "choose_connection" };
    }
    const row = await ownerPulseCounter(ctx, user._id);
    if (!row?.ready) return { status: "refused", reason: "not_ready" };
    const previous = expireQueueWatch(storedWatch(row), nowMs);
    const sameBinding = row.watchConnectionId === chosen.connection._id && row.watchGrantId === chosen.grant._id &&
      row.watchClientId === chosen.clientId && row.watchRevision === chosen.revision;
    // Idempotent retry of the same operation returns the lease it created.
    if (previous.status !== "idle" && previous.opKey === args.opKey) {
      if (previous.status === "active" && sameBinding && previous.minutes === args.minutes &&
        previous.generation === args.expectedGeneration + 1) {
        return { status: "active", handle: previous.handle, minutes: previous.minutes, expiresAtMs: previous.expiresAtMs, grantId: chosen.grant._id, label: chosen.grant.label };
      }
      return { status: "refused", reason: "changed" };
    }
    // A lease whose bound authority is no longer live is treated as ended.
    const current = previous.status === "active" && !(await liveBinding(ctx, user, row, nowMs))
      ? { ...previous, status: "stopped" as const } : previous;
    const opened = openQueueWatch(current, {
      opKey: args.opKey, expectedGeneration: args.expectedGeneration, handle: crypto.randomUUID(), minutes: args.minutes,
      renewHandle: current.status === "active" || current.status === "pending" ? args.renewHandle : undefined,
    }, nowMs, true);
    if (opened.status !== "pending" || opened === current) return { status: "refused", reason: "changed" };
    const active = activateQueueWatch(opened, opened.handle, nowMs, true);
    if (active.status !== "active") return { status: "refused", reason: "changed" };
    await ctx.db.patch(row._id, {
      watch: {
        status: "active", generation: active.generation, opKey: active.opKey, handle: active.handle,
        minutes: active.minutes, expiresAtMs: active.expiresAtMs,
      },
      watchGrantId: chosen.grant._id,
      watchClientId: chosen.clientId,
      watchConnectionId: chosen.connection._id,
      watchRevision: chosen.revision,
    });
    return { status: "active", handle: active.handle, minutes: active.minutes, expiresAtMs: active.expiresAtMs, grantId: chosen.grant._id, label: chosen.grant.label };
  },
});

/**
 * Website: stop this handle, or with no handle stop whatever watch is running
 * (sign-out calls it that way). Never throws for a missing session, so the
 * sign-out path can always continue.
 */
export const stopWatch = mutation({
  args: { handle: v.optional(v.string()) },
  handler: async (ctx, { handle }) => {
    let user: Doc<"users">;
    try {
      await requirePersonConnectionManagement(ctx);
      user = await requireCurrentUser(ctx);
    } catch {
      return { stopped: false };
    }
    const row = await ownerPulseCounter(ctx, user._id);
    const watch = row?.watch;
    if (!row || !watch || (handle !== undefined && watch.handle !== handle)) return { stopped: false };
    const next = stopQueueWatch(watch, watch.handle, Date.now());
    if (next.status === "idle" || next === watch) return { stopped: false };
    await ctx.db.patch(row._id, { watch: { ...watch, status: next.status } });
    return { stopped: next.status === "stopped" };
  },
});

