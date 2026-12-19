// @vitest-environment node
import { expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id, TableNames } from "../../convex/_generated/dataModel";
import type { QueryCtx } from "../../convex/_generated/server";
import { ACCOUNT_DELETION_CONFIRMATION } from "../../convex/lib/accountPrivacy";
import { requireMovePermission } from "../../convex/lib/permissions";
import { requirePersonConnectionManagement } from "../../convex/lib/personConnectionManagement";
import { captureNeedsInput, queueIsWork } from "../../convex/lib/queue";
import {
  deleteCaptureEntry,
  findMoveQueueBadgeCounter,
  insertCaptureEntry,
  patchCaptureEntry,
} from "../../convex/lib/queueBadgeCounters";
import {
  deleteQueueItem,
  insertQueueItem,
  patchQueueItem,
} from "../../convex/lib/queuePulseProjection";
import { badges } from "../../convex/queue";
import { accessFixture } from "../helpers/ai-access";
import { nativeWebsiteIdentity } from "../helpers/website-session";

type Scope = { householdId: Id<"households">; moveId: Id<"moves"> };
type BadgeCounts = { suggestions: number; needsYou: number };
const timestamps = { createdAt: 1, updatedAt: 1 };
const zeros = { suggestions: 0, needsYou: 0 };

async function fixture() {
  const f = await accessFixture("synthetic-moving-badge-owner");
  const scope = { householdId: f.householdId, moveId: f.moveId };
  const guestSubject = "synthetic-moving-badge-guest";
  const guestId = await f.t.run(async ({ db }) => {
    const userId = await db.insert("users", {
      clerkUserId: guestSubject, status: "active", appRole: "member", lastSeenAt: 1, ...timestamps,
    });
    await db.insert("moveParticipants", {
      ...scope, userId, role: "editor", accessKind: "moveOnly", participantType: "helper",
      status: "active", ...timestamps,
    });
    return userId;
  });
  return {
    ...f,
    scope,
    guestId,
    guest: f.t.withIdentity(nativeWebsiteIdentity(guestSubject)),
    counter: (userId = f.userId) => f.t.run((ctx) => findMoveQueueBadgeCounter(ctx, { moveId: f.moveId, userId })),
    page: (userId = f.userId, batch?: number) =>
      f.t.mutation(internal.queueBadgeCounters.backfill, { moveId: f.moveId, userId, batch }),
    queueItem: {
      ...scope, ownerUserId: f.userId, createdByUserId: f.userId, directive: "Synthetic Queue work",
      state: "waitingForAi", priority: "normal", contextKind: "move", domainKind: "general",
      attemptCount: 0, maxAttempts: 3, version: 1, ...timestamps,
    } satisfies Omit<Doc<"queueItems">, "_id" | "_creationTime">,
    capture: {
      ...scope, ownerUserId: f.userId, createdByUserId: f.userId, status: "processed",
      mediaPhotoIds: [], sortOrder: 1, ...timestamps,
    } satisfies Omit<Doc<"ingestionQueueEntries">, "_id" | "_creationTime">,
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
type Person = Fixture["person"];

async function finish(f: Fixture, userId = f.userId, batch?: number) {
  for (let page = 0; page < 100; page++) {
    if ((await f.page(userId, batch)).isDone) return;
  }
  throw new Error("Synthetic badge backfill did not finish");
}

// The nine sequential index scans from origin/main ab50ec41. Keep the
// original predicates independent of the new projection helpers.
async function legacyBadges(ctx: QueryCtx, { householdId, moveId }: Scope) {
  await requirePersonConnectionManagement(ctx);
  const { actor } = await requireMovePermission(ctx, householdId, moveId, "queue:read");
  if (actor.type !== "user") throw new Error("Expected a synthetic person");
  const { userId } = actor;
  await ctx.db
    .query("moveParticipants")
    .withIndex("by_move_user", (q) => q.eq("moveId", moveId).eq("userId", userId))
    .unique();

  let suggestions = 0,
    needsYou = 0;
  for await (const item of ctx.db
    .query("queueItems")
    .withIndex("by_move_owner_review", (q) =>
      q
        .eq("moveId", moveId)
        .eq("ownerUserId", userId)
        .eq("suggestionStatus", "open"),
    ))
    if (item.addedBy === "ai_suggestion" && item.archivedAt === undefined)
      suggestions++;
  for await (const item of ctx.db
    .query("queueItems")
    .withIndex("by_move_owner_input", (q) =>
      q
        .eq("moveId", moveId)
        .eq("ownerUserId", userId)
        .eq("needsInput", true),
    ))
    if (queueIsWork(item)) needsYou++;
  for await (const item of ctx.db
    .query("queueItems")
    .withIndex("by_move_owner_state_updated", (q) =>
      q
        .eq("moveId", moveId)
        .eq("ownerUserId", userId)
        .eq("state", "needsYou"),
    ))
    if (item.needsInput === undefined && queueIsWork(item)) needsYou++;
  for await (const entry of ctx.db
    .query("ingestionQueueEntries")
    .withIndex("by_move_owner_input", (q) =>
      q
        .eq("moveId", moveId)
        .eq("ownerUserId", userId)
        .eq("needsInput", true),
    ))
    if (entry.status !== "discarded") needsYou++;
  for (const status of ["needsInput", "processed"] as const)
    for await (const entry of ctx.db
      .query("ingestionQueueEntries")
      .withIndex("by_move_owner_input_status", (q) =>
        q
          .eq("moveId", moveId)
          .eq("ownerUserId", userId)
          .eq("needsInput", undefined)
          .eq("status", status),
      ))
      if (captureNeedsInput(entry)) needsYou++;
  for await (const entry of ctx.db
    .query("ingestionQueueEntries")
    .withIndex("by_move_creator_owner_input", (q) =>
      q
        .eq("moveId", moveId)
        .eq("createdByUserId", userId)
        .eq("ownerUserId", undefined)
        .eq("needsInput", true),
    ))
    if (entry.status !== "discarded") needsYou++;
  for (const status of ["needsInput", "processed"] as const)
    for await (const entry of ctx.db
      .query("ingestionQueueEntries")
      .withIndex("by_move_creator_owner_input_status", (q) =>
        q
          .eq("moveId", moveId)
          .eq("createdByUserId", userId)
          .eq("ownerUserId", undefined)
          .eq("needsInput", undefined)
          .eq("status", status),
      ))
      if (captureNeedsInput(entry)) needsYou++;
  return { suggestions, needsYou };
}

async function assertBadges(f: Fixture, expected: BadgeCounts, guestExpected = zeros) {
  for (const [person, totals] of [[f.person, expected], [f.guest, guestExpected]] as const) {
    expect(await person.query((ctx) => legacyBadges(ctx, f.scope))).toEqual(totals);
    expect(await person.query(api.queue.badges, f.scope)).toEqual(totals);
  }
}

type Reads = { queries: number; rows: number };
type ReadTrace = Partial<Record<TableNames | "get", Reads>>;

function instrument(db: QueryCtx["db"], trace: ReadTrace): QueryCtx["db"] {
  const record = (table: keyof ReadTrace) => trace[table] ??= { queries: 0, rows: 0 };
  function wrap(builder: object, table: TableNames): object {
    return new Proxy(builder, {
      get(target, key) {
        const value = Reflect.get(target, key);
        if (key === Symbol.asyncIterator) {
          return async function* () {
            const reads = record(table);
            reads.queries++;
            const iterator = Reflect.apply(value, target, []) as AsyncIterableIterator<unknown>;
            for (let next = await iterator.next(); !next.done; next = await iterator.next()) {
              reads.rows++;
              yield next.value;
            }
          };
        }
        if (key === "unique") {
          return async () => {
            const reads = record(table);
            reads.queries++;
            const row = await Reflect.apply(value, target, []);
            if (row !== null) reads.rows++;
            return row;
          };
        }
        return typeof value === "function"
          ? (...args: unknown[]) => wrap(Reflect.apply(value, target, args), table)
          : value;
      },
    });
  }
  return new Proxy(db, {
    get(target, key) {
      if (key === "query") return (table: TableNames) => wrap(target.query(table), table);
      if (key === "get") {
        return async (...args: unknown[]) => {
          const reads = record("get");
          reads.queries++;
          const row = await Reflect.apply(target.get, target, args);
          if (row !== null) reads.rows++;
          return row;
        };
      }
      return Reflect.get(target, key);
    },
  });
}

const badgeHandler = (badges as unknown as {
  _handler: (ctx: QueryCtx, args: Scope) => Promise<BadgeCounts>;
})._handler;

async function measure(f: Fixture, person: Person, handler: typeof badgeHandler) {
  const trace: ReadTrace = {};
  const result = await person.query((ctx) => handler({ ...ctx, db: instrument(ctx.db, trace) }, f.scope));
  return { result, trace };
}

it("reads one badge row and no source ranges on a move with 300 processed captures and 50 Queue items", async () => {
  const f = await fixture();
  await f.t.run(async ({ db }) => {
    for (let i = 0; i < 300; i++) {
      await db.insert("ingestionQueueEntries", { ...f.capture, ownerUserId: i % 2 ? undefined : f.userId });
    }
    for (let i = 0; i < 50; i++) {
      await db.insert("queueItems", i % 2 ? { ...f.queueItem, needsInput: true } : {
        ...f.queueItem, addedBy: "ai_suggestion", suggestionStatus: "open",
      });
    }
  });
  const expected = { suggestions: 25, needsYou: 325 };
  const before = await measure(f, f.person, legacyBadges);
  const fallback = await measure(f, f.person, badgeHandler);
  await finish(f);
  const after = await measure(f, f.person, badgeHandler);
  expect([before.result, fallback.result, after.result]).toEqual([expected, expected, expected]);
  expect(before.trace).toEqual({
    users: { queries: 1, rows: 1 },
    get: { queries: 1, rows: 1 },
    householdMemberships: { queries: 1, rows: 1 },
    moveParticipants: { queries: 2, rows: 0 },
    queueItems: { queries: 3, rows: 50 },
    ingestionQueueEntries: { queries: 6, rows: 300 },
  });
  expect(fallback.trace).toEqual({
    ...before.trace,
    moveParticipants: { queries: 1, rows: 0 },
    moveQueueBadgeCounters: { queries: 1, rows: 0 },
  });
  expect(after.trace).toEqual({
    users: { queries: 1, rows: 1 },
    get: { queries: 1, rows: 1 },
    householdMemberships: { queries: 1, rows: 1 },
    moveParticipants: { queries: 1, rows: 0 },
    moveQueueBadgeCounters: { queries: 1, rows: 1 },
  });
  console.log(JSON.stringify({ before: before.trace, fallback: fallback.trace, after: after.trace }));
});

it("preserves legacy precedence, excludes archived and discarded rows, and counts each record once", async () => {
  const f = await fixture();
  await f.t.run(async ({ db }) => {
    for (const values of [
      { state: "needsYou", needsInput: true },
      { state: "needsYou" },
      { state: "needsYou", needsInput: false },
      { state: "done", needsInput: true },
      { state: "needsYou", archivedAt: 0 },
      { addedBy: "ai_suggestion", suggestionStatus: "open", needsInput: true },
      { addedBy: "ai_suggestion", suggestionStatus: "accepted", needsInput: true },
      { addedBy: "ai_suggestion", suggestionStatus: "dismissed", needsInput: true },
      { addedBy: "ai_suggestion", suggestionStatus: "withdrawn", needsInput: true },
      { addedBy: "ai_suggestion", suggestionStatus: "open", archivedAt: 0 },
      { addedBy: "person", suggestionStatus: "open", needsInput: true },
      { ownerUserId: f.guestId, needsInput: true },
    ] satisfies Partial<Doc<"queueItems">>[]) {
      await db.insert("queueItems", { ...f.queueItem, ...values });
    }
    for (const values of [
      {},
      { needsInput: false },
      { ownerUserId: undefined },
      { ownerUserId: undefined, status: "needsInput" },
      { ownerUserId: undefined, status: "discarded", needsInput: true },
      { ownerUserId: undefined, status: "queued", needsInput: true },
      { ownerUserId: f.guestId, status: "resolved", needsInput: true },
      { ownerUserId: f.guestId, status: "needsInput" },
    ] satisfies Partial<Doc<"ingestionQueueEntries">>[]) {
      await db.insert("ingestionQueueEntries", { ...f.capture, ...values });
    }
  });
  const expected = { suggestions: 1, needsYou: 9 };
  const guestExpected = { suggestions: 0, needsYou: 3 };
  await assertBadges(f, expected, guestExpected);
  await finish(f);
  await finish(f, f.guestId);
  await assertBadges(f, expected, guestExpected);
  await expect(f.t.withIdentity(nativeWebsiteIdentity("synthetic-outsider")).query(api.queue.badges, f.scope))
    .rejects.toThrow(/Authentication required/);
  const otherHousehold = await f.t.run(({ db }) => db.insert("households", {
    name: "Another household", ownerUserId: f.guestId, createdByUserId: f.guestId, ...timestamps,
  }));
  await expect(f.guest.query(api.queue.badges, { ...f.scope, householdId: otherHousehold }))
    .rejects.toThrow(/Move not found in this household/);
});

it("resumes an interrupted backfill and restarts after a contribution changes between pages", async () => {
  const f = await fixture();
  const { itemId, captureId, legacyId } = await f.t.run(async ({ db }) => ({
    itemId: await db.insert("queueItems", { ...f.queueItem, needsInput: true }),
    captureId: await db.insert("ingestionQueueEntries", f.capture),
    legacyId: await db.insert("ingestionQueueEntries", { ...f.capture, ownerUserId: undefined }),
  }));
  await expect(f.page(f.userId, 1)).resolves.toMatchObject({ isDone: false });
  await expect(f.counter()).resolves.toMatchObject({ complete: false, needsYou: 0 });
  await assertBadges(f, { suggestions: 0, needsYou: 3 });
  // Advance into capture pages, then normalize a legacy owner's storage
  // representation. The effective owner and ordered scan do not change.
  while ((await f.counter())?.backfill?.phase !== "captures") await f.page(f.userId, 1);
  await f.page(f.userId, 1);
  const checkpoint = (await f.counter())!.backfill;
  await f.t.run((ctx) => patchCaptureEntry(ctx, legacyId, { ownerUserId: f.userId, updatedAt: 25 }));
  expect((await f.counter())?.backfill).toEqual(checkpoint);
  await f.t.run(async (ctx) => {
    await patchCaptureEntry(ctx, captureId, { needsInput: false });
    await patchQueueItem(ctx, itemId, { needsInput: false });
  });
  expect((await f.counter())?.backfill).toBeUndefined();
  await assertBadges(f, { suggestions: 0, needsYou: 1 });
  await finish(f, f.userId, 1);
  await assertBadges(f, { suggestions: 0, needsYou: 1 });
  const complete = await f.counter();
  await expect(f.page()).resolves.toEqual({ isDone: true, skipped: false });
  expect(await f.counter()).toEqual(complete);
});

it("keeps both owners in parity through capture and Queue writes", async () => {
  const f = await fixture();
  const { person, scope } = f;
  await finish(f);
  await finish(f, f.guestId);

  const entryId = await person.mutation(api.ingestionQueue.createEntry, {
    ...scope, instructions: "Synthetic capture",
  });
  await assertBadges(f, zeros);
  const initialCounter = await f.counter();
  const claimed = await person.mutation(api.ingestionQueue.claimNext, scope);
  expect(claimed).toMatchObject([{ _id: entryId, status: "claimed" }]);
  await assertBadges(f, zeros);
  expect(await f.counter()).toEqual(initialCounter);

  await person.mutation(api.ingestionQueue.submitResult, {
    ...scope, entryId, needsInputQuestion: "Which room is this?",
  });
  await assertBadges(f, { suggestions: 0, needsYou: 1 });
  await person.mutation(api.ingestionQueue.updateEntry, {
    ...scope, entryId, instructions: "Synthetic room reply",
  });
  await assertBadges(f, zeros);
  await person.mutation(api.ingestionQueue.claimNext, scope);
  await person.mutation(api.ingestionQueue.submitResult, {
    ...scope, entryId, agentSummary: "Synthetic result",
  });
  await assertBadges(f, zeros);
  await person.mutation(api.ingestionQueue.submitResult, {
    ...scope, entryId, needsInputQuestion: "Keep the result?",
  });
  await assertBadges(f, { suggestions: 0, needsYou: 1 });
  await person.mutation(api.ingestionQueue.setEntryStatus, {
    ...scope, entryId, status: "discarded",
  });
  await assertBadges(f, zeros);

  // The generic capture patch is also the write path for owner changes.
  const legacyId = await f.t.run((ctx) => insertCaptureEntry(ctx, { ...f.capture, ownerUserId: undefined }));
  await assertBadges(f, { suggestions: 0, needsYou: 1 });
  await f.t.run((ctx) => patchCaptureEntry(ctx, legacyId, { ownerUserId: f.guestId }));
  await assertBadges(f, zeros, { suggestions: 0, needsYou: 1 });
  await f.t.run((ctx) => patchCaptureEntry(ctx, legacyId, { ownerUserId: f.userId }));
  await assertBadges(f, { suggestions: 0, needsYou: 1 });
  await f.t.run((ctx) => deleteCaptureEntry(ctx, legacyId));
  await assertBadges(f, zeros);

  const { queueItemId } = await person.mutation(api.queue.createDirective, {
    ...scope, directive: "Synthetic directive",
  });
  await assertBadges(f, zeros);
  await f.t.run((ctx) => patchQueueItem(ctx, queueItemId, { needsInput: true }));
  await assertBadges(f, { suggestions: 0, needsYou: 1 });
  await f.t.run((ctx) => patchQueueItem(ctx, queueItemId, { ownerUserId: f.guestId }));
  await assertBadges(f, zeros, { suggestions: 0, needsYou: 1 });
  await f.t.run((ctx) => deleteQueueItem(ctx, queueItemId));
  await assertBadges(f, zeros);

  const openSuggestion = () => f.t.run((ctx) => insertQueueItem(ctx, {
    ...f.queueItem, addedBy: "ai_suggestion", suggestionStatus: "open", needsInput: true,
  }));
  const review = (queueItemId: Id<"queueItems">, action: "accept" | "dismiss" | "archive" | "restore", version: number) =>
    person.mutation(api.queue.reviewSuggestion, {
      ...scope, queueItemId, action, expectedVersion: version, operationId: action,
    });
  const accepted = await openSuggestion();
  const dismissed = await openSuggestion();
  await assertBadges(f, { suggestions: 2, needsYou: 0 });
  await review(accepted, "accept", 1);
  await assertBadges(f, { suggestions: 1, needsYou: 1 });
  await review(dismissed, "dismiss", 1);
  await assertBadges(f, { suggestions: 0, needsYou: 1 });
  await review(accepted, "archive", 2);
  await assertBadges(f, zeros);
  await review(accepted, "restore", 3);
  await assertBadges(f, { suggestions: 0, needsYou: 1 });
});

it("keeps its checkpoint when a backfill page exceeds the byte budget", async () => {
  const f = await fixture();
  const instructions = "x".repeat(450_000);
  await f.t.run(async ({ db }) => {
    for (let i = 0; i < 5; i++) await db.insert("ingestionQueueEntries", { ...f.capture, instructions });
  });
  await f.page();
  const checkpoint = await f.counter();
  expect(checkpoint?.backfill?.phase).toEqual("captures");
  await expect(f.page()).rejects.toThrow(/exceeded its byte budget/);
  expect(await f.counter()).toEqual(checkpoint);
  await finish(f, f.userId, 2);
  await assertBadges(f, { suggestions: 0, needsYou: 5 });
});

it("erases counters for a deleted account and a purged move", async () => {
  vi.useFakeTimers();
  try {
    const f = await fixture();
    await finish(f);
    await finish(f, f.guestId);
    const guestCapture = await f.t.run((ctx) => insertCaptureEntry(ctx, { ...f.capture, ownerUserId: f.guestId }));
    const ownerItem = await f.t.run((ctx) => insertQueueItem(ctx, { ...f.queueItem, needsInput: true }));
    await assertBadges(f, { suggestions: 0, needsYou: 1 }, { suggestions: 0, needsYou: 1 });
    const requestId = await f.guest.mutation(api.accountPrivacy.requestAccountDeletion, {});
    await f.guest.mutation(api.accountPrivacy.completeAccountDeletion, {
      requestId, confirmation: ACCOUNT_DELETION_CONFIRMATION,
    });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    await expect(f.guest.query(api.queue.badges, f.scope)).rejects.toThrow(/Authentication required/);
    expect(await f.counter(f.guestId)).toBeNull();
    await expect(f.page(f.guestId)).resolves.toEqual({ isDone: true, skipped: true });
    await expect(f.person.query(api.queue.badges, f.scope)).resolves.toEqual({ suggestions: 0, needsYou: 1 });
    expect(await f.t.run((ctx) => ctx.db.get(guestCapture))).not.toBeNull();

    await f.person.mutation(api.moves.purge, { ...f.scope, confirmTitle: "Private move" });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    await expect(f.person.query(api.queue.badges, f.scope)).rejects.toThrow(/Move not found/);
    expect(await f.counter()).toBeNull();
    expect(await f.t.run((ctx) => ctx.db.get(ownerItem))).toBeNull();
    expect(await f.t.run((ctx) => ctx.db.get(guestCapture))).toBeNull();
    await expect(f.page()).resolves.toEqual({ isDone: true, skipped: true });
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
  }
});

it("finds and claims owned and legacy captures beyond 200 other rows", async () => {
  const f = await fixture();
  const ids = await f.t.run(async ({ db }) => {
    const base = { ...f.capture, status: "queued" as const };
    for (let i = 0; i < 205; i++) {
      await db.insert("ingestionQueueEntries", {
        ...base, ownerUserId: f.guestId, sortOrder: i, createdAt: 100 + i,
      });
    }
    return [
      await db.insert("ingestionQueueEntries", { ...base, ownerUserId: undefined, sortOrder: 210, createdAt: 10 }),
      await db.insert("ingestionQueueEntries", { ...base, sortOrder: 211, createdAt: 11 }),
    ];
  });
  const mine = { ...f.scope, ownerScope: "mine" as const };
  const rows = await f.person.query(api.ingestionQueue.listForMove, mine);
  expect(rows.map(row => row._id)).toEqual([...ids].reverse());
  const ordered = await f.person.query(api.ingestionQueue.listForMove, { ...mine, status: "queued" });
  expect(ordered.map(row => row._id)).toEqual(ids);
  const claimed = await f.person.mutation(api.ingestionQueue.claimNext, { ...f.scope, batchSize: 2 });
  expect(claimed.map(row => row?._id)).toEqual(ids);
  const first = await f.person.query(api.ingestionQueue.capturePage, {
    ...f.scope, ownerScope: "all", paginationOpts: { cursor: null, numItems: 200 },
  });
  expect(first.isDone).toBe(false);
  const next = await f.person.query(api.ingestionQueue.capturePage, {
    ...f.scope, ownerScope: "all", paginationOpts: { cursor: first.continueCursor, numItems: 200 },
  });
  expect(next.page).toHaveLength(7);
  expect(next.page.slice(-2).map(row => row._id)).toEqual([...ids].reverse());
  await expect(f.guest.query(api.ingestionQueue.capturePage, {
    ...f.scope, ownerScope: f.userId, paginationOpts: { cursor: null, numItems: 200 },
  })).resolves.toMatchObject({ page: [] });
});

it("skips pending uploads and reaches expired legacy claims after busy rows", async () => {
  const f = await fixture();
  const expired = await f.t.run(async ({ db }) => {
    for (let i = 0; i < 201; i++) {
      await db.insert("ingestionQueueEntries", {
        ...f.capture, status: "queued", mediaUploadState: "uploading", sortOrder: i,
      });
    }
    return db.insert("ingestionQueueEntries", {
      ...f.capture, status: "claimed", ownerUserId: undefined, claimExpiresAt: 1,
    });
  });
  const claimed = await f.person.mutation(api.ingestionQueue.claimNext, f.scope);
  expect(claimed).toMatchObject([{ _id: expired, status: "claimed" }]);
});
