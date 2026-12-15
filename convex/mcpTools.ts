import { summaryFor, uploadPolicy } from "./usageLimits";
// Convex functions exposed to the user's AI agent through the OAuth MCP gateway
// (convex/mcp.ts registers them; convex/http.ts mounts the gateway). Each takes
// the gateway-injected `caller` and resolves the user from `caller.subject` via
// the identity bridge — NEVER ctx.auth, which is null across the component
// boundary. Phase 1 ships a read-only core; write tools follow the same shape.
import { ConvexError, v } from "convex/values";
import { oauthClientIdFromClaims } from "./lib/mcpClientIdentity";
import { activeGrantsForUser } from "./aiGrants";
import { mcpCallerValidator } from "convex-mcp-gateway";

import { internalAction, internalQuery, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mainThumbUrls } from "./mcpToolsImages";
import type { Infer } from "convex/values";
import {
  requireHouseholdForSubject,
  requireMoveForSubject,
  requireUserBySubject,
} from "./lib/mcpIdentity";

// Call FIRST: confirms who the agent is acting as and which households/moves it
// can reach, so later calls can pass a real householdId / moveId.
export const getAgentContext = internalQuery({
  args: { caller: mcpCallerValidator },
  handler: async (ctx, args) => {
    const user = await requireUserBySubject(ctx, args.caller.subject);
    let client: string | undefined;
    try { client = oauthClientIdFromClaims(args.caller.claims); }
    catch { throw new ConvexError("Reconnect with an unambiguous OAuth client identity."); }
    // The shared resolver includes normalized URL history for this verified claim.
    const connection = typeof client === "string" ? (await activeGrantsForUser(ctx, user._id, `legacy:${client}`, Date.now()))[0] : undefined;


    const memberships = await ctx.db
      .query("householdMemberships")
      .withIndex("by_user_status", (q) =>
        q.eq("userId", user._id).eq("status", "active"),
      )
      .collect();

    const households = (
      await Promise.all(
        memberships.map(async (membership) => {
          const household = await ctx.db.get(membership.householdId);
          if (!household || household.archivedAt !== undefined) {
            return null;
          }
          return {
            uploadLimits: connection?.householdId === household._id ? await uploadPolicy(ctx, household._id) : undefined,
            storage: connection?.householdId === household._id ? await summaryFor(ctx, household._id) : undefined,
            householdId: household._id,
            name: household.name,
            role: membership.role,
          };
        }),
      )
    ).filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    // Move-only participations (outsiders walled to a single move have no
    // household membership, so they'd otherwise be unable to discover their
    // move). Surface those moves directly so their agent can act on them.
    const moveOnlyParticipations = (
      await Promise.all(
        (
          await ctx.db
            .query("moveParticipants")
            .withIndex("by_user_status", (q) =>
              q.eq("userId", user._id).eq("status", "active"),
            )
            .collect()
        )
          .filter((p) => p.accessKind === "moveOnly")
          .map(async (p) => {
            const move = await ctx.db.get(p.moveId);
            if (!move || move.archivedAt !== undefined) return null;
            return {
              householdId: p.householdId,
              moveId: p.moveId,
              moveTitle: move.title,
              role: p.role,
            };
          }),
      )
    ).filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    return {
      connectionVersion: connection?.version ?? null,
      connectionPolicy: "New OAuth connections start with full entitled current/future access and no end date unless restricted, unreleased OAuth AIs set a narrower floor. Keys keep their own person-chosen limits. reduce_connection can reduce only this calling connection; only the person in https://movingmanifest.com/settings/ai can widen or restore access.",
      clerkUserId: user.clerkUserId,
      households,
      moveOnlyMoves: moveOnlyParticipations,
      hint:
        households.length === 0 && moveOnlyParticipations.length === 0
          ? "No households or moves yet — ask the move owner to add you, or create a household in the app."
          : "Use a householdId (and moveId) from these lists when calling other tools.",
    };
  },
});

const READ_LIMIT = 200;

// List the active (non-archived) moves in a household the caller can read.
export const listMovesForHousehold = internalQuery({
  args: {
    caller: mcpCallerValidator,
    householdId: v.id("households"),
  },
  handler: async (ctx, args) => {
    await requireHouseholdForSubject(
      ctx,
      args.caller.subject,
      args.householdId,
      "household:read",
    );

    const moves = await ctx.db
      .query("moves")
      .withIndex("by_household_status", (q) =>
        q.eq("householdId", args.householdId),
      )
      .take(READ_LIMIT);

    return moves
      .filter((move) => move.status !== "archived")
      .map((move) => ({
        moveId: move._id,
        title: move.title,
        type: move.type,
        status: move.status,
        origin: move.origin ?? null,
        destination: move.destination ?? null,
      }));
  },
});

// Basic facts about one move the caller can read.
export const getMoveSummary = internalQuery({
  args: {
    caller: mcpCallerValidator,
    householdId: v.id("households"),
    moveId: v.id("moves"),
  },
  handler: async (ctx, args) => {
    await requireMoveForSubject(
      ctx,
      args.caller.subject,
      args.householdId,
      args.moveId,
      "household:read",
    );

    const move = await ctx.db.get(args.moveId);
    if (!move || move.householdId !== args.householdId) {
      throw new ConvexError("Move not found in this household.");
    }

    return {
      moveId: move._id,
      title: move.title,
      type: move.type,
      status: move.status,
      origin: move.origin ?? null,
      destination: move.destination ?? null,
      unitSystem: move.unitSystem,
      documentationProfileTypes: move.documentationProfileTypes ?? [],
    };
  },
});

export const photoRecordListArgs = {
  caller: mcpCallerValidator,
  householdId: v.id("households"),
  moveId: v.id("moves"),
  cursor: v.optional(v.string()),
  limit: v.optional(v.number()),
};
type PhotoRecordListArgs = { [K in keyof typeof photoRecordListArgs]: Infer<(typeof photoRecordListArgs)[K]> };

async function listThumbs<T extends object>(ctx: ActionCtx, args: Pick<PhotoRecordListArgs, "caller" | "moveId">,
  rows: T[], kind: "item" | "box" | "space", id: (row: T) => Id<"items"> | Id<"boxes"> | Id<"moveSpaces">) {
  const clientId = oauthClientIdFromClaims(args.caller.claims);
  const issuer = process.env.CLERK_JWT_ISSUER_DOMAIN ?? process.env.CLERK_FRONTEND_API_URL;
  const thumbs = clientId && issuer
    ? await mainThumbUrls(ctx, { subject: args.caller.subject, issuer, clientId }, args.moveId, rows.map(row => ({ kind, id: id(row) })))
    : new Map<string, string>();
  return rows.map(row => ({ ...row, mainThumbUrl: thumbs.get(id(row)) ?? null }));
}

// Rooms / spaces in a move. Read-only; non-sensitive fields only.
export const listMoveSpaces = internalQuery({
  args: photoRecordListArgs,
  handler: async (ctx, args) => {
    await requireMoveForSubject(
      ctx,
      args.caller.subject,
      args.householdId,
      args.moveId,
      "household:read",
    );
    const source = () => ctx.db.query("moveSpaces")
      .withIndex("by_move_sort", q => q.eq("moveId", args.moveId))
      .filter(q => q.eq(q.field("archivedAt"), undefined));
    const page = await source().paginate({ cursor: args.cursor ?? null, numItems: Math.min(READ_LIMIT, Math.max(1, Math.trunc(args.limit ?? READ_LIMIT))) });
    let totalCount = 0;
    for await (const row of source()) {
      if (row) totalCount++;
    }
    return {
      truncated: !page.isDone,
      nextCursor: page.isDone ? null : page.continueCursor,
      totalCount,
      spaces: page.page.map((space) => ({
        spaceId: space._id,
        name: space.name,
        kind: space.kind,
        status: space.status,
        floorLevel: space.floorLevel ?? null,
      })),
    };
  },
});

// Inventory items in a move. Read-only; sensitive fields (value, serial,
// private notes) are intentionally omitted regardless of role.
export const listItems = internalQuery({
  args: photoRecordListArgs,
  handler: async (ctx, args) => {
    await requireMoveForSubject(
      ctx,
      args.caller.subject,
      args.householdId,
      args.moveId,
      "inventory:read",
    );
    const source = () => ctx.db.query("items")
      .withIndex("by_move_updated", q => q.eq("moveId", args.moveId)).order("desc")
      .filter(q => q.eq(q.field("deletedAt"), undefined));
    const page = await source().paginate({ cursor: args.cursor ?? null, numItems: Math.min(READ_LIMIT, Math.max(1, Math.trunc(args.limit ?? READ_LIMIT))) });
    let totalCount = 0;
    for await (const row of source()) {
      if (row) totalCount++;
    }
    return {
      truncated: !page.isDone,
      nextCursor: page.isDone ? null : page.continueCursor,
      totalCount,
      items: page.page.map((item) => ({
        itemId: item._id,
        name: item.name,
        room: item.room ?? null,
        category: item.category ?? null,
        quantity: item.quantity,
        disposition: item.disposition,
        status: item.status,
        needsReview: item.needsReview,
      })),
    };
  },
});

// Boxes / containers in a move. Read-only.
export const listBoxes = internalQuery({
  args: photoRecordListArgs,
  handler: async (ctx, args) => {
    await requireMoveForSubject(
      ctx,
      args.caller.subject,
      args.householdId,
      args.moveId,
      "inventory:read",
    );
    const source = () => ctx.db.query("boxes")
      .withIndex("by_move_updated", q => q.eq("moveId", args.moveId)).order("desc")
      .filter(q => q.eq(q.field("archivedAt"), undefined));
    const page = await source().paginate({ cursor: args.cursor ?? null, numItems: Math.min(READ_LIMIT, Math.max(1, Math.trunc(args.limit ?? READ_LIMIT))) });
    let totalCount = 0;
    for await (const row of source()) {
      if (row) totalCount++;
    }
    return {
      truncated: !page.isDone,
      nextCursor: page.isDone ? null : page.continueCursor,
      totalCount,
      boxes: page.page.map((box) => ({
        boxId: box._id,
        code: box.code,
        label: box.label ?? null,
        room: box.room ?? null,
        destinationRoom: box.destinationRoom ?? null,
        status: box.status,
      })),
    };
  },
});


export const listMoveSpacesWithThumbs = internalAction({
  args: photoRecordListArgs,
  handler: async (ctx, args): Promise<unknown> => {
    const result = await ctx.runQuery(internal.mcpTools.listMoveSpaces, args);
    return { ...result, spaces: await listThumbs(ctx, args, result.spaces, "space", row => row.spaceId) };
  },
});

export const listItemsWithThumbs = internalAction({
  args: photoRecordListArgs,
  handler: async (ctx, args): Promise<unknown> => {
    const result = await ctx.runQuery(internal.mcpTools.listItems, args);
    return { ...result, items: await listThumbs(ctx, args, result.items, "item", row => row.itemId) };
  },
});

export const listBoxesWithThumbs = internalAction({
  args: photoRecordListArgs,
  handler: async (ctx, args): Promise<unknown> => {
    const result = await ctx.runQuery(internal.mcpTools.listBoxes, args);
    return { ...result, boxes: await listThumbs(ctx, args, result.boxes, "box", row => row.boxId) };
  },
});
