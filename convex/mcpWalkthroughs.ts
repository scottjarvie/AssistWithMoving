/**
 * Talk While You Walk v2 — the four canonical MCP tools.
 *
 * Every call re-reads the person's grant, the move, and the walkthrough, and a
 * walkthrough is only ever visible to a connection signed in as the person who
 * walked it. Media goes out as short-lived first-party relay URLs that name an
 * asset, never a storage location; the relay re-checks all of this again at
 * fetch time (`convex/walkthroughRelay.ts`).
 */
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { ingestAiUploadBytes } from "./aiUploads";
import { recordAuditEvent } from "./lib/audit";
import { aiMediaUrl, assertAiMediaReply } from "./lib/aiMediaCapability";
import { mcpError, mcpPrincipalValidator, requireMcpMove, type McpPrincipal } from "./lib/mcpGrantAccess";
import type { MovingScope } from "./lib/aiGrants";
import {
  validateWalkthroughDismissStaging, validateWalkthroughGetFrames, validateWalkthroughGetTriage, validateWalkthroughPromoteKeepers,
} from "./lib/walkthroughV2/walkthroughV2Lifecycle";
import { alignedFrames, assetsOf, chapterLabel, commitKeeperPromotion, isLiveStaged, planPromotionCopies, type KeptPhotos } from "./lib/walkthroughStaging";
import { matchesStagedMagic } from "./lib/walkthroughPolicy";
import { MCP_STAGE_URL_TTL_MS, signWalkthroughStageToken, walkthroughStagePath, type WalkthroughStageVariant } from "./lib/walkthroughStageToken";
import { dismissStaged } from "./walkthroughs";

type Ctx = QueryCtx | MutationCtx;
const READ = { action: "inventory:read", scope: "moving.evidence.read" } as const;
const WRITE = { action: "inventory:edit", scope: "moving.work.write" } as const;

function invalidArguments(error: unknown): never {
  mcpError("INVALID_ARGUMENTS", error instanceof Error ? error.message : "Those arguments are not valid.", "Check the tool's input schema and send each frame number once.");
}

function validated<T>(validate: (args: unknown) => T, args: unknown): T {
  try { return validate(args); } catch (error) { invalidArguments(error); }
}

/** The walkthrough, but only for the person who walked it, on a move this grant reaches. */
export async function requireMcpWalkthrough(
  ctx: Ctx, principal: McpPrincipal, walkthroughId: string,
  access: { action: "inventory:read" | "inventory:edit"; scope: MovingScope },
) {
  const normalized = ctx.db.normalizeId("walkthroughs", walkthroughId);
  const walkthrough = normalized ? await ctx.db.get(normalized) : null;
  const notFound = (): never => mcpError("NOT_FOUND", "That walkthrough is not available.", "Call get_move_brief with the moveId and use one of its walkthroughs.");
  if (!walkthrough) return notFound();
  const { move, policy } = await requireMcpMove(ctx, principal, walkthrough.moveId, access.action, access.scope);
  if (policy.user._id !== walkthrough.createdByUserId) return notFound();
  if (walkthrough.state === "uploading") mcpError("NOT_READY", "That walkthrough is still uploading.", "Try again in a minute.");
  if (walkthrough.state === "expired") mcpError("EXPIRED", "That walkthrough's seven days of staging have ended.", "Kept frames are ordinary move photos; use get_evidence_media for them.");
  return { walkthrough, move, userId: policy.user._id };
}

async function mcpUrl(principal: McpPrincipal, assetId: Id<"walkthroughAssets">, variant: WalkthroughStageVariant, now: number) {
  const token = await signWalkthroughStageToken({
    p: "mcp", a: assetId, v: variant, s: principal.subject, i: principal.issuer, c: principal.clientId, e: now + MCP_STAGE_URL_TTL_MS,
  });
  return aiMediaUrl(walkthroughStagePath(token)).href;
}

async function cursorKey(parts: readonly (string | number)[]) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(parts.join("|")));
  return [...new Uint8Array(digest)].slice(0, 9).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Opaque, bound to the walkthrough (and frame list) it was issued for. */
async function readCursor(cursor: string | undefined, bound: readonly (string | number)[]) {
  if (!cursor) return 0;
  const [offset, key] = cursor.split(".");
  const value = Number(offset);
  if (!Number.isSafeInteger(value) || value < 0 || key !== await cursorKey(bound)) {
    mcpError("INVALID_CURSOR", "That cursor belongs to a different request.", "Repeat the first call without a cursor.");
  }
  return value;
}

async function nextCursor(offset: number, total: number, bound: readonly (string | number)[]) {
  return offset < total ? `${offset}.${await cursorKey(bound)}` : null;
}

export const triage = internalQuery({
  args: { principal: mcpPrincipalValidator, args: v.any() },
  handler: async (ctx, { principal, args }) => {
    const input = validated(validateWalkthroughGetTriage, args);
    const { walkthrough } = await requireMcpWalkthrough(ctx, principal, input.walkthroughId, READ);
    const now = Date.now();
    const assets = await assetsOf(ctx, walkthrough._id);
    const frames = alignedFrames(walkthrough, assets.filter((asset) => asset.kind === "frame"));
    const bound = ["triage", walkthrough._id];
    const offset = await readCursor(input.cursor, bound);
    const page = frames.slice(offset, offset + input.limit);
    const sheets = assets.filter((asset) => asset.kind === "sheet" && isLiveStaged(asset, now)).sort((a, b) => a.number - b.number);
    const audio = assets.find((asset) => asset.kind === "audio" && isLiveStaged(asset, now));
    const payload = {
      walkthroughId: walkthrough._id,
      moveId: walkthrough.moveId,
      source: walkthrough.source,
      createdAt: walkthrough.createdAt,
      expiresAt: walkthrough.expiresAt,
      durationSec: walkthrough.durationSec,
      transcript: walkthrough.transcript,
      chapterMarksSec: walkthrough.chapterMarksSec,
      chapters: [0, ...walkthrough.chapterMarksSec].map((startSec, index) => ({ chapterNumber: index + 1, startSec, label: chapterLabel(walkthrough, index + 1) })),
      audioUnavailableReason: walkthrough.audioUnavailableReason ?? null,
      audioUrl: audio ? await mcpUrl(principal, audio._id, "audio", now) : null,
      contactSheets: await Promise.all(sheets.map(async (sheet) => ({
        sheetNumber: sheet.number, width: sheet.width ?? 0, height: sheet.height ?? 0, tiles: sheet.tiles ?? [],
        url: await mcpUrl(principal, sheet._id, "sheet", now),
      }))),
      candidates: {
        items: page.map(({ frame, candidate }) => {
          const live = isLiveStaged(frame, now);
          return {
            ...candidate,
            hasDetailCrop: Boolean(frame.cropStorageId),
            status: live ? "staged" as const : frame.status === "kept" ? "kept" as const : "dismissed" as const,
            expiresAt: live ? frame.expiresAt : null,
            ...(frame.status === "kept" ? { keptRecordId: frame.keptRecordId ?? null, keptRecordKind: frame.keptRecordKind ?? null } : {}),
          };
        }),
        nextCursor: await nextCursor(offset + page.length, frames.length, bound),
        totalCount: frames.length,
      },
      urlsExpireAt: now + MCP_STAGE_URL_TTL_MS,
      next: "Look at the contact sheets, then call walkthrough_get_frames for the numbers worth a closer look. Keep with walkthrough_promote_keepers using a moveId, spaceId, boxId or itemId from get_move_records.",
    };
    assertAiMediaReply(payload);
    return payload;
  },
});

export const frames = internalQuery({
  args: { principal: mcpPrincipalValidator, args: v.any() },
  handler: async (ctx, { principal, args }) => {
    const input = validated(validateWalkthroughGetFrames, args);
    const { walkthrough } = await requireMcpWalkthrough(ctx, principal, input.walkthroughId, READ);
    const now = Date.now();
    const frameAssets = await assetsOf(ctx, walkthrough._id, "frame");
    const byNumber = new Map(alignedFrames(walkthrough, frameAssets).map((entry) => [entry.frame.number, entry]));
    const requested = [...input.frameNumbers].sort((a, b) => a - b);
    const available = requested.filter((number) => { const entry = byNumber.get(number); return entry && isLiveStaged(entry.frame, now); });
    const bound = ["frames", walkthrough._id, ...requested];
    const offset = await readCursor(input.cursor, bound);
    const page = available.slice(offset, offset + input.limit);
    const payload = {
      items: await Promise.all(page.map(async (number) => {
        const { frame, candidate } = byNumber.get(number)!;
        return {
          frameNumber: candidate.frameNumber,
          timestampSec: candidate.timestampSec,
          sharpnessScore: candidate.sharpnessScore,
          isManualSnap: candidate.isManualSnap,
          chapterNumber: candidate.chapterNumber,
          chapterLabel: chapterLabel(walkthrough, candidate.chapterNumber ?? 1),
          width: frame.width ?? null,
          height: frame.height ?? null,
          url: await mcpUrl(principal, frame._id, "still", now),
          ...(frame.cropStorageId ? { detailCropUrl: await mcpUrl(principal, frame._id, "crop", now) } : {}),
        };
      })),
      nextCursor: await nextCursor(offset + page.length, available.length, bound),
      totalCount: available.length,
      unavailableFrameNumbers: requested.filter((number) => !available.includes(number)),
      urlsExpireAt: now + MCP_STAGE_URL_TTL_MS,
    };
    assertAiMediaReply(payload);
    return payload;
  },
});

export const planPromotion = internalQuery({
  args: { principal: mcpPrincipalValidator, args: v.any() },
  handler: async (ctx, { principal, args }) => {
    const request = validated(validateWalkthroughPromoteKeepers, args);
    const { walkthrough, move } = await requireMcpWalkthrough(ctx, principal, request.walkthroughId, WRITE);
    const plan = await planPromotionCopies(ctx, { walkthrough, move, request, now: Date.now() });
    return { request, moveId: walkthrough.moveId, copies: plan.copies };
  },
});

export const commitPromotion = internalMutation({
  args: {
    principal: mcpPrincipalValidator, args: v.any(),
    photos: v.array(v.object({ frameNumber: v.number(), photoIds: v.array(v.id("itemPhotos")) })),
  },
  handler: async (ctx, { principal, args, photos }) => {
    const request = validated(validateWalkthroughPromoteKeepers, args);
    const { walkthrough, move, userId } = await requireMcpWalkthrough(ctx, principal, request.walkthroughId, WRITE);
    const now = Date.now();
    const result = await commitKeeperPromotion(ctx, { walkthrough, move, actorUserId: userId, keptBy: "ai", request, photos, now });
    // Kept frames release their staging copies too; drain them now, not in seven days.
    if (result.promoted.length || result.dismissed.length) await ctx.scheduler.runAfter(0, internal.walkthroughs.drainBlobReleases, {});
    await recordAuditEvent(ctx, {
      householdId: walkthrough.householdId, moveId: walkthrough.moveId, actorType: "agent", actorUserId: userId,
      category: "photo", action: "walkthrough.kept", objectTable: "walkthroughs", objectId: walkthrough._id,
      metadata: { promoted: result.promoted.length, alreadyKept: result.alreadyKept.length, dismissed: result.dismissed.length, clientId: principal.clientId },
    });
    return result;
  },
});

/**
 * Copy each kept still (and its detail crop) through the ordinary AI upload
 * path, so allowance, signature and SHA-256 checks are the same as any upload,
 * then link the copies and mark the frames kept in one transaction. Copies use
 * deterministic operation ids, so a retry reuses photos it already made.
 */
export const promote = internalAction({
  args: { principal: mcpPrincipalValidator, args: v.any() },
  handler: async (ctx, { principal, args }): Promise<{ walkthroughId: string; promoted: number[]; alreadyKept: number[]; dismissed: number[] }> => {
    const plan = await ctx.runQuery(internal.mcpWalkthroughs.planPromotion, { principal, args });
    const photos: KeptPhotos[] = [];
    for (const copy of plan.copies) {
      const photoIds: Id<"itemPhotos">[] = [];
      for (const part of ["still", "crop"] as const) {
        const source = copy[part];
        if (!source) continue;
        const blob = await ctx.storage.get(source.storageId);
        if (!blob) throw new ConvexError({ code: "NOT_FOUND", message: `Frame #${copy.frameNumber} is no longer in staging.` });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (!matchesStagedMagic("image/jpeg", bytes)) {
          throw new ConvexError({ code: "INVALID_MEDIA", message: `Frame #${copy.frameNumber} is not a valid JPEG image.` });
        }
        const digest = await crypto.subtle.digest("SHA-256", bytes);
        const sha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
        const finished = await ingestAiUploadBytes(ctx, principal, plan.moveId, {
          operationId: `walkthrough:${copy.assetId}:${copy.recordId}:${part}`,
          sizeBytes: bytes.byteLength, mimeType: "image/jpeg", sha256,
          ...(source.width > 0 && source.height > 0 ? { width: source.width, height: source.height } : {}),
        }, bytes);
        photoIds.push(finished.photoId);
      }
      photos.push({ frameNumber: copy.frameNumber, photoIds });
    }
    const result = await ctx.runMutation(internal.mcpWalkthroughs.commitPromotion, { principal, args: plan.request, photos });
    return { walkthroughId: plan.request.walkthroughId, ...result };
  },
});

export const dismiss = internalMutation({
  args: { principal: mcpPrincipalValidator, args: v.any() },
  handler: async (ctx, { principal, args }) => {
    const input = validated(validateWalkthroughDismissStaging, args);
    const { walkthrough, userId } = await requireMcpWalkthrough(ctx, principal, input.walkthroughId, WRITE);
    const dismissed = await dismissStaged(ctx, walkthrough, input.frameNumbers, "ai");
    await recordAuditEvent(ctx, {
      householdId: walkthrough.householdId, moveId: walkthrough.moveId, actorType: "agent", actorUserId: userId,
      category: "photo", action: "walkthrough.dismissed", objectTable: "walkthroughs", objectId: walkthrough._id,
      metadata: { frames: dismissed.length, all: input.frameNumbers === undefined, clientId: principal.clientId },
    });
    return { walkthroughId: walkthrough._id, dismissed };
  },
});

/** Compact list for get_move_brief: the caller's own walkthroughs still in staging. */
export async function walkthroughSummaries(ctx: Ctx, moveId: Id<"moves">, userId: Id<"users">) {
  const now = Date.now();
  const rows: Doc<"walkthroughs">[] = (await ctx.db.query("walkthroughs").withIndex("by_move_created", (q) => q.eq("moveId", moveId)).order("desc").take(40))
    .filter((row) => row.createdByUserId === userId && row.state === "ready" && row.expiresAt > now)
    .slice(0, 5);
  return Promise.all(rows.map(async (row) => {
    const frames = await assetsOf(ctx, row._id, "frame");
    return {
      walkthroughId: row._id, createdAt: row.createdAt, expiresAt: row.expiresAt, durationSec: row.durationSec,
      stagedFrames: frames.filter((frame) => isLiveStaged(frame, now)).length,
      keptFrames: frames.filter((frame) => frame.status === "kept").length,
    };
  }));
}
