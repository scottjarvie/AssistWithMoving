import { createHash } from "node:crypto";
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id, TableNames } from "../../convex/_generated/dataModel";
import type { QueryCtx } from "../../convex/_generated/server";
import * as boxes from "../../convex/boxes";
import * as estimates from "../../convex/estimates";
import * as spaces from "../../convex/moveSpaces";
import * as transport from "../../convex/transportResources";
import { resolveBoxWeight } from "../../convex/lib/boxWeight";
import { estimateItem, sumEstimateValues } from "../../convex/lib/estimateEngine";
import { requireMovePermission } from "../../convex/lib/permissions";
import schema from "../../convex/schema";

const modules = import.meta.glob("../../convex/**/*.ts");
const times = { createdAt: 1, updatedAt: 1 };
const subject = "synthetic-moving-perf";
type Scope = { householdId: Id<"households">; moveId: Id<"moves"> };

async function fixture({ boxCount = 5, photoCount = 0, resourceCount = 4 } = {}) {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ({ db }) => {
    const userId = await db.insert("users", {
      clerkUserId: subject, appRole: "member", status: "active", lastSeenAt: 1, ...times,
    });
    const viewerId = await db.insert("users", {
      clerkUserId: "synthetic-viewer", appRole: "member", status: "active", lastSeenAt: 1, ...times,
    });
    const owner = { createdByUserId: userId, ...times };
    const householdId = await db.insert("households", {
      name: "Synthetic household", ownerUserId: userId, ...owner,
    });
    await db.insert("householdMemberships", {
      householdId, userId, role: "owner", status: "active", apiAccessStatus: "enabled", ...owner,
    });
    const move = {
      householdId, title: "Synthetic move", type: "local" as const, status: "planning" as const,
      unitSystem: "imperial" as const, ...owner,
    };
    const moveId = await db.insert("moves", move);
    const otherMoveId = await db.insert("moves", move);
    const scope = { householdId, moveId };
    await db.insert("moveParticipants", {
      ...scope, userId: viewerId, role: "viewer", accessKind: "moveOnly",
      participantType: "helper", status: "active", agentAccessStatus: "disabled", ...times,
    });

    const room = {
      ...scope, kind: "originRoom" as const, name: "Kitchen", notes: "Private room note",
      aliases: ["galley"], status: "active" as const, sortOrder: 2, capacity: {}, ...owner,
    };
    const kitchen = await db.insert("moveSpaces", room);
    const garage = await db.insert("moveSpaces", {
      ...room, kind: "destinationRoom", name: "Garage", sortOrder: 1, photoCount: 0,
    });
    const shed = await db.insert("moveSpaces", {
      ...room, name: "Shed", status: "archived", archivedAt: 5,
    });
    const empty = await db.insert("moveSpaces", { ...room, name: "Office" });
    await db.insert("moveSpaces", { ...room, moveId: otherMoveId, name: "Other move" });
    const photo = {
      ...scope, documentationProfileTypes: [], originalStorageKey: "synthetic/legacy",
      originalBucket: "synthetic", derivativeRefs: {}, mimeType: "image/jpeg", sizeBytes: 1,
      photoType: "room" as const, privacyLevel: "normal" as const,
      visibilityScope: "moveCollaborators" as const, source: "manualUpload" as const,
      exifHandlingStatus: "notApplicable" as const, confidence: "none" as const,
      verificationStatus: "unreviewed" as const, aiProcessed: false, uploadedByUserId: userId, ...times,
    };
    await db.insert("itemPhotos", { ...photo, spaceId: kitchen });
    await db.insert("itemPhotos", { ...photo, spaceId: kitchen, archivedAt: 5 });
    await db.insert("itemPhotos", { ...photo, spaceId: kitchen, moveId: otherMoveId });
    await db.insert("itemPhotos", { ...photo, spaceId: shed });
    for (let i = 0; i < photoCount; i++) {
      await db.insert("itemPhotos", { ...photo, originalStorageKey: `synthetic/unassigned-${i}` });
    }

    const resource = {
      ...scope, type: "truck" as const, name: "Truck", capacity: { maxWeightLb: 200 },
      rules: [], sortOrder: 2, ...owner,
    };
    const resources = [];
    for (let i = 0; i < resourceCount; i++) {
      resources.push(await db.insert("transportResources", {
        ...resource, name: `Truck ${i}`, sortOrder: i % 4,
        archivedAt: i === resourceCount - 1 ? 5 : undefined,
      }));
    }
    const zone = {
      ...scope, name: "Front", resourceId: resources[0], capacity: {}, preferredTags: [],
      sortOrder: 3, ...owner,
    };
    await db.insert("transportZones", zone);
    await db.insert("transportZones", { ...zone, resourceId: resources[1] });
    await db.insert("transportZones", { ...zone, sortOrder: 1, name: "Rear" });
    await db.insert("transportZones", { ...zone, name: "Front upper" });
    await db.insert("transportZones", { ...zone, archivedAt: 5 });
    await db.insert("transportZones", { ...zone, resourceId: resources.at(-1)! });

    const item = {
      ...scope, name: "Plate", normalizedName: "plate", room: "Kitchen", quantity: 6,
      status: "active" as const, condition: "good" as const, disposition: "take" as const,
      estimatedWeightLb: 2, estimatedVolumeCuFt: 0.2, weightConfidence: "manual" as const,
      volumeConfidence: "manual" as const, fragility: "low" as const, stackable: false,
      hazardousFlag: false, highValue: false, requiresPersonalTransport: false,
      planningDefaultKeys: [], needsReview: false, reviewFlags: [], aiTags: [],
      createdVia: "manual" as const, updatedByUserId: userId, ...owner,
    };
    const itemIds = await Promise.all([
      db.insert("items", item),
      db.insert("items", { ...item, name: "Cup", normalizedName: "cup" }),
      db.insert("items", { ...item, name: "Broken cup", deletedAt: 5 }),
      db.insert("items", { ...item, name: "Old plate", status: "archived" }),
    ]);
    const missingItem = await db.insert("items", { ...item, name: "Missing" });
    await db.delete(missingItem);
    const box = { ...scope, code: "BX", status: "open" as const, ...owner };
    const activeBoxes = [];
    for (let i = 0; i < boxCount; i++) {
      const boxId = await db.insert("boxes", {
        ...box, code: `BX-${boxCount - i}`, updatedAt: i % 3,
        actualWeightLb: i === 1 ? 67 : undefined,
        dimensionsIn: i === 2 ? { lengthIn: 12, widthIn: 24, heightIn: 12 } : undefined,
        assignedResourceId: i === 2 ? resources[0] : undefined,
      });
      activeBoxes.push(boxId);
      if (i === 0) continue; // Empty box.
      for (const [index, itemId] of itemIds.entries()) {
        await db.insert("boxItems", { ...scope, boxId, itemId, quantity: index + 1, ...times });
      }
    }
    await db.insert("boxItems", { ...scope, boxId: activeBoxes[1], itemId: missingItem, quantity: 99, ...times });
    const archivedBox = await db.insert("boxes", { ...box, archivedAt: 5, code: "Archived" });
    // ConsolidateMove can move an archived box's memberships while retaining the box.
    await db.insert("boxItems", { ...scope, moveId: otherMoveId, boxId: archivedBox, itemId: itemIds[0], quantity: 2, ...times });
    await db.insert("boxes", { ...box, moveId: otherMoveId, code: "Other" });

    return { scope, otherMoveId, kitchen, garage, shed, empty, activeBoxes, archivedBox };
  });
  return {
    ...ids,
    t,
    owner: t.withIdentity({ subject }),
    viewer: t.withIdentity({ subject: "synthetic-viewer" }),
    outsider: t.withIdentity({ subject: "synthetic-outsider" }),
  };
}

async function legacyContents(ctx: QueryCtx, boxId: Id<"boxes">) {
  const memberships = await ctx.db.query("boxItems")
    .withIndex("by_box", (q) => q.eq("boxId", boxId)).collect();
  const contents = await Promise.all(memberships.map(async (membership) => {
    const item = await ctx.db.get(membership.itemId);
    return item && !item.deletedAt ? { membership, item } : null;
  }));
  return contents.filter((entry) => entry !== null);
}

async function legacyBoxes(ctx: QueryCtx, args: Scope & { includeArchived?: boolean }) {
  await requireMovePermission(ctx, args.householdId, args.moveId, "inventory:read");
  const rows = await ctx.db.query("boxes")
    .withIndex("by_move_updated", (q) => q.eq("moveId", args.moveId)).order("desc").collect();
  return Promise.all(rows.filter((box) => args.includeArchived || !box.archivedAt).map(async (box) => {
    const contents = await legacyContents(ctx, box._id);
    const itemCount = contents.reduce((sum, entry) => sum + entry.membership.quantity, 0);
    const contentsEstimatedWeightLb = sumEstimateValues(contents.map(({ membership, item }) =>
      estimateItem({ ...item, quantity: membership.quantity }).weight,
    ));
    const weightSummary = resolveBoxWeight({
      actualWeightLb: box.actualWeightLb, estimatedWeightLb: box.estimatedWeightLb,
      contentsEstimatedWeightLb,
    });
    return { box, contents, itemCount, contentsEstimatedWeightLb, weightSummary };
  }));
}

type SpaceScope = Scope & { kind?: Doc<"moveSpaces">["kind"]; includeArchived?: boolean };

async function legacySpaces(ctx: QueryCtx, args: SpaceScope) {
  const { visibility } = await requireMovePermission(ctx, args.householdId, args.moveId, "inventory:read");
  const rows = await ctx.db.query("moveSpaces")
    .withIndex("by_move_sort", (q) => q.eq("moveId", args.moveId)).collect();
  const photos = await ctx.db.query("itemPhotos")
    .withIndex("by_move_created", (q) => q.eq("moveId", args.moveId)).collect();
  return rows
    .filter((space) => space.householdId === args.householdId)
    .filter((space) => args.includeArchived || space.status !== "archived")
    .filter((space) => !args.kind || space.kind === args.kind)
    .map((space) => {
      const row = { ...space };
      delete row.sharedRoomHistoryOmitted;
      delete row.privateRoomHistoryOmitted;
      return {
        ...row,
        notes: visibility.privateNotes ? space.notes : undefined,
        photoCount: photos.filter((photo) => photo.spaceId === space._id && !photo.archivedAt).length,
      };
    });
}

async function legacyTransport(ctx: QueryCtx, args: Scope) {
  await requireMovePermission(ctx, args.householdId, args.moveId, "inventory:read");
  const resources = await ctx.db.query("transportResources")
    .withIndex("by_move_sort", (q) => q.eq("moveId", args.moveId)).collect();
  return Promise.all(resources.filter((resource) => !resource.archivedAt).map(async (resource) => ({
    resource,
    zones: (await ctx.db.query("transportZones")
      .withIndex("by_resource_sort", (q) => q.eq("resourceId", resource._id)).collect()
    ).filter((zone) => !zone.archivedAt),
  })));
}

// The report already collected these six inputs on main before the per-box reads.
async function legacyEstimateReads(ctx: QueryCtx, args: Scope) {
  await requireMovePermission(ctx, args.householdId, args.moveId, "inventory:read");
  const [, , moveBoxes] = await Promise.all([
    ctx.db.get(args.moveId),
    ctx.db.query("items").withIndex("by_move_updated", (q) => q.eq("moveId", args.moveId)).collect(),
    ctx.db.query("boxes").withIndex("by_move_updated", (q) => q.eq("moveId", args.moveId)).collect(),
    ctx.db.query("boxItems").withIndex("by_move", (q) => q.eq("moveId", args.moveId)).collect(),
    ctx.db.query("transportResources").withIndex("by_move_sort", (q) => q.eq("moveId", args.moveId)).collect(),
    ctx.db.query("transportZones").withIndex("by_move_sort", (q) => q.eq("moveId", args.moveId)).collect(),
  ]);
  await Promise.all(moveBoxes.filter((box) => !box.archivedAt).map((box) => legacyContents(ctx, box._id)));
}

type ReadStats = { queries: number; rows: number; photoQueries: number; photoRows: number };

function instrument(db: QueryCtx["db"], stats: ReadStats): QueryCtx["db"] {
  function wrapBuilder(builder: object, table: TableNames): object {
    return new Proxy(builder, {
      get(target, key) {
        const method = Reflect.get(target, key);
        if (["collect", "unique", "first", "take"].includes(String(key))) {
          return async (...args: unknown[]) => {
            stats.queries++;
            const result: unknown = await Reflect.apply(method, target, args);
            const rows = Array.isArray(result) ? result.length : result === null ? 0 : 1;
            stats.rows += rows;
            if (table === "itemPhotos") {
              stats.photoQueries++;
              stats.photoRows += rows;
            }
            return result;
          };
        }
        return typeof method === "function"
          ? (...args: unknown[]) => wrapBuilder(Reflect.apply(method, target, args), table)
          : method;
      },
    });
  }

  return new Proxy(db, {
    get(target, key) {
      if (key === "query") return (table: TableNames) => wrapBuilder(target.query(table), table);
      if (key === "get") {
        return async (...args: unknown[]) => {
          stats.queries++;
          const row = await Reflect.apply(target.get, target, args);
          if (row !== null) stats.rows++;
          if (args[0] === "itemPhotos" || (args.length === 1 && target.normalizeId("itemPhotos", String(args[0])))) {
            stats.photoQueries++;
            if (row !== null) stats.photoRows++;
          }
          return row;
        };
      }
      return Reflect.get(target, key);
    },
  });
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function measure(owner: Fixture["owner"], run: (ctx: QueryCtx) => Promise<unknown>) {
  const stats = { queries: 0, rows: 0, photoQueries: 0, photoRows: 0 };
  await owner.query(async (ctx) => {
    await run({ ...ctx, db: instrument(ctx.db, stats) });
    return null;
  });
  return stats;
}

// Convex registers this handler on the exported query. Wrap only its DB reader.
function handler(definition: unknown) {
  return (definition as { _handler: (ctx: QueryCtx, args: Scope) => Promise<unknown> })._handler;
}

async function backfill(f: Fixture, batch: number) {
  let cursor: string | undefined;
  let patched = 0;
  for (;;) {
    const page = await f.t.mutation(internal.moveSpaces.backfillPhotoCounts, { cursor, batch });
    patched += page.patched;
    if (page.isDone) return patched;
    expect(page.cursor).not.toEqual(cursor);
    cursor = page.cursor;
  }
}

it("preserves estimate reports, box contents, resource zones and the picker options", async () => {
  const f = await fixture();
  const { owner, scope } = f;
  const report = await owner.query(api.estimates.reportForMove, scope);
  const digest = createHash("sha256").update(JSON.stringify(report)).digest("hex");
  // Entire serialized report from origin/main ba4f6903 on this fixture.
  expect(digest).toEqual("9eab3d7d6bdadaa6222f7b5dde0c30712e9024e7da7b8babb971a936a3be24db");
  for (const includeArchived of [false, true]) {
    const args = { ...scope, includeArchived };
    expect(await owner.query(api.boxes.listForMove, args))
      .toEqual(await owner.query((ctx) => legacyBoxes(ctx, args)));
  }
  expect(await owner.query(api.transportResources.listForMoveWithZones, scope))
    .toEqual(await owner.query((ctx) => legacyTransport(ctx, scope)));

  const fullBoxes = await owner.query((ctx) => legacyBoxes(ctx, scope));
  expect(await owner.query(api.boxes.listPickerForMove, scope))
    .toEqual(fullBoxes.map(({ box: { _id, code } }) => ({ _id, code })));
  const fullSpaces = await owner.query((ctx) => legacySpaces(ctx, scope));
  expect(await owner.query(api.moveSpaces.listPickerForMove, scope))
    .toEqual(fullSpaces.map(({ _id, name, kind }) => ({ _id, name, kind })));

  for (const query of [api.boxes.listPickerForMove, api.moveSpaces.listPickerForMove]) {
    await expect(f.outsider.query(query, scope)).rejects.toThrow("Authentication required.");
    await expect(f.viewer.query(query, scope)).resolves.not.toHaveLength(0);
    await expect(f.viewer.query(query, { ...scope, moveId: f.otherMoveId })).rejects.toThrow(/access|permission/i);
  }
});

it("preserves space photo counts while the cursor backfill runs and after it finishes", async () => {
  const f = await fixture();
  const { owner, viewer, scope } = f;
  const compare = async () => {
    for (const who of [owner, viewer]) {
      for (const filters of [{}, { includeArchived: true }, { kind: "originRoom" as const }]) {
        const args = { ...scope, ...filters };
        expect(await who.query(api.moveSpaces.listForMove, args))
          .toEqual(await who.query((ctx) => legacySpaces(ctx, args)));
      }
    }
  };
  await compare();
  expect(await measure(owner, (ctx) => handler(spaces.listForMove)(ctx, scope)))
    .toMatchObject({ photoQueries: 2, photoRows: 3 });
  expect(await measure(owner, (ctx) => handler(spaces.listPickerForMove)(ctx, scope)))
    .toMatchObject({ photoQueries: 0, photoRows: 0 });
  expect(await owner.query(api.moveSpaces.listForMove, scope)).toMatchObject([
    { _id: f.garage, photoCount: 0 },
    { _id: f.kitchen, photoCount: 1 },
    { _id: f.empty, photoCount: 0 },
  ]);

  const first = await f.t.mutation(internal.moveSpaces.backfillPhotoCounts, { batch: 1 });
  expect(first).toMatchObject({ patched: 1, isDone: false });
  expect(await f.t.run((ctx) => ctx.db.get(f.kitchen))).toMatchObject({ photoCount: 1, updatedAt: 1 });
  expect(await f.t.run((ctx) => ctx.db.get(f.shed))).not.toHaveProperty("photoCount");
  await compare();

  expect(await backfill(f, 1)).toBe(3);
  expect(await backfill(f, 2)).toBe(0);
  await compare();
});

it("measures query executions and rows on the same Convex fixture before and after", async () => {
  const f = await fixture({ boxCount: 120, photoCount: 3000, resourceCount: 26 });
  const { owner, scope } = f;
  await backfill(f, 10);
  const table: Record<string, { before: ReadStats; after: ReadStats }> = {};
  async function compare(
    label: string,
    before: (ctx: QueryCtx) => Promise<unknown>,
    after: (ctx: QueryCtx) => Promise<unknown>,
  ) {
    table[label] = {
      before: await measure(owner, before),
      after: await measure(owner, after),
    };
    return table[label];
  }
  const bind = (definition: unknown) => (ctx: QueryCtx) => handler(definition)(ctx, scope);

  const estimate = await compare("Estimates", (ctx) => legacyEstimateReads(ctx, scope), bind(estimates.reportForMove));
  const box = await compare("Boxes", (ctx) => legacyBoxes(ctx, scope), bind(boxes.listForMove));
  const space = await compare("Spaces", (ctx) => legacySpaces(ctx, scope), bind(spaces.listForMove));
  const zones = await compare("Transport with zones", (ctx) => legacyTransport(ctx, scope), bind(transport.listForMoveWithZones));
  const picker = await compare(
    "CaptureBar (both pickers)",
    (ctx) => Promise.all([legacyBoxes(ctx, scope), legacySpaces(ctx, scope)]),
    (ctx) => Promise.all([bind(boxes.listPickerForMove)(ctx), bind(spaces.listPickerForMove)(ctx)]),
  );

  for (const run of [estimate, box, picker]) expect(run.before.queries / run.after.queries).toBeGreaterThanOrEqual(10);
  for (const run of [space, picker]) {
    expect(run.before.rows / run.after.rows).toBeGreaterThanOrEqual(10);
    expect(run.after).toMatchObject({ photoQueries: 0, photoRows: 0 });
  }
  expect(estimate.after.queries).toBe(10);
  expect(estimate.after.rows).toBeLessThan(estimate.before.rows);
  expect(box.after.queries).toBe(7);
  expect(box.after.rows).toBeLessThan(box.before.rows);
  expect(space.after.queries).toBe(5);
  expect(zones.after.queries).toBe(6);
  expect(picker.after.queries).toBe(10);
  console.log(JSON.stringify(table));
});
