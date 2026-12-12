import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { patchItemPhoto } from "./spacePhotoCount";
import {
  WALKTHROUGH_MAX_CANDIDATES, alignTranscriptToCandidates,
  type StagedWalkthroughCandidate, type WalkthroughCandidate, type WalkthroughPromotionRequest,
} from "./walkthroughV2/walkthroughV2Core";
import { applyKeeperPromotions, type KeeperPromotionPlan } from "./walkthroughV2/walkthroughV2Lifecycle";

type Ctx = QueryCtx | MutationCtx;
export type WalkthroughAsset = Doc<"walkthroughAssets">;
export type KeepTarget =
  | { kind: "move"; recordId: string }
  | { kind: "space"; recordId: string; spaceId: Id<"moveSpaces">; room: string }
  | { kind: "box"; recordId: string; boxId: Id<"boxes">; label: string }
  | { kind: "item"; recordId: string; itemId: Id<"items">; label: string };

/** Every asset row of one walkthrough, at most a few dozen. */
export async function assetsOf(ctx: Ctx, walkthroughId: Id<"walkthroughs">, kind?: WalkthroughAsset["kind"]) {
  const rows = await ctx.db.query("walkthroughAssets")
    .withIndex("by_walkthrough_kind_number", (q) => kind ? q.eq("walkthroughId", walkthroughId).eq("kind", kind) : q.eq("walkthroughId", walkthroughId))
    .take(WALKTHROUGH_MAX_CANDIDATES + 8);
  return rows;
}

export function isLiveStaged(asset: Pick<WalkthroughAsset, "status" | "expiresAt">, now: number) {
  return asset.status === "staged" && asset.expiresAt !== null && asset.expiresAt > now;
}

export function candidateOf(frame: WalkthroughAsset): WalkthroughCandidate {
  return {
    frameNumber: frame.number,
    timestampSec: frame.timestampSec ?? 0,
    sharpnessScore: frame.sharpnessScore ?? 0,
    isManualSnap: frame.isManualSnap === true,
    chapterNumber: frame.chapterNumber ?? 1,
    hasDetailCrop: Boolean(frame.cropStorageId),
  };
}

/** The kit's staging view of a frame row. Storage keys stay server-side. */
export function stagedCandidateOf(frame: WalkthroughAsset): StagedWalkthroughCandidate {
  const base = { ...candidateOf(frame), id: frame._id, walkthroughId: frame.walkthroughId, storageKeys: blobsOf(frame) };
  if (frame.status === "kept") return { ...base, status: "kept", expiresAt: null, recordId: frame.keptRecordId ?? "" };
  if (frame.status === "dismissed") return { ...base, status: "dismissed", expiresAt: null };
  return { ...base, status: "staged", expiresAt: frame.expiresAt ?? 0 };
}

export function blobsOf(asset: Pick<WalkthroughAsset, "storageId" | "cropStorageId">): Id<"_storage">[] {
  return asset.cropStorageId ? [asset.storageId, asset.cropStorageId] : [asset.storageId];
}

export async function enqueueBlobRelease(ctx: MutationCtx, blobs: readonly Id<"_storage">[], now: number) {
  for (const storageId of blobs) {
    await ctx.db.insert("walkthroughBlobDeletions", { storageId, attempts: 0, createdAt: now });
  }
}

/** Dismiss one staged row and queue its blobs, in the caller's transaction. */
export async function releaseAsset(ctx: MutationCtx, asset: WalkthroughAsset, reason: NonNullable<WalkthroughAsset["dismissReason"]>, now: number) {
  if (asset.status !== "staged") return false;
  await ctx.db.patch(asset._id, { status: "dismissed", expiresAt: null, dismissReason: reason, updatedAt: now });
  await enqueueBlobRelease(ctx, blobsOf(asset), now);
  return true;
}

export function chapterLabel(walkthrough: Pick<Doc<"walkthroughs">, "chapterLabels">, chapterNumber: number) {
  const label = walkthrough.chapterLabels[chapterNumber - 1]?.trim();
  return label || `Room ${chapterNumber}`;
}

function clock(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function frameCaption(walkthrough: Doc<"walkthroughs">, frame: WalkthroughAsset, crop = false) {
  const number = `#${String(frame.number).padStart(2, "0")}`;
  const where = chapterLabel(walkthrough, frame.chapterNumber ?? 1);
  return `${crop ? "Label detail from walkthrough" : "Walkthrough"} ${number} · ${clock(frame.timestampSec ?? 0)} · ${where}`;
}

/**
 * A keeper's record id names the move itself, one of its rooms, boxes or
 * items. Anything else, archived, or from another move is refused with the same
 * message so the reply never confirms that a foreign record exists.
 */
export async function resolveKeepTarget(ctx: Ctx, move: Doc<"moves">, recordId: string): Promise<KeepTarget> {
  if (recordId === move._id) return { kind: "move", recordId };
  const spaceId = ctx.db.normalizeId("moveSpaces", recordId);
  const space = spaceId && await ctx.db.get(spaceId);
  if (space && space.moveId === move._id && !space.archivedAt) return { kind: "space", recordId, spaceId: space._id, room: space.name };
  const boxId = ctx.db.normalizeId("boxes", recordId);
  const box = boxId && await ctx.db.get(boxId);
  if (box && box.moveId === move._id && !box.archivedAt) return { kind: "box", recordId, boxId: box._id, label: box.label ?? box.code };
  const itemId = ctx.db.normalizeId("items", recordId);
  const item = itemId && await ctx.db.get(itemId);
  if (item && item.moveId === move._id && !item.deletedAt && item.status !== "archived") return { kind: "item", recordId, itemId: item._id, label: item.name };
  throw new ConvexError({ code: "TARGET_UNAVAILABLE", message: "Keep a frame on this move, or one of its rooms, boxes or items." });
}

export function photoLinkFor(target: KeepTarget): Partial<Pick<Doc<"itemPhotos">, "itemId" | "boxId" | "spaceId" | "room">> {
  if (target.kind === "item") return { itemId: target.itemId };
  if (target.kind === "box") return { boxId: target.boxId };
  if (target.kind === "space") return { spaceId: target.spaceId, room: target.room };
  return {};
}

export function photoTypesFor(target: KeepTarget) {
  if (target.kind === "item") return { still: "item", crop: "serialNumber" } as const;
  if (target.kind === "box") return { still: "boxContents", crop: "boxLabel" } as const;
  return { still: "room", crop: "other" } as const;
}

export type KeptPhotos = { frameNumber: number; photoIds: Id<"itemPhotos">[] };

/**
 * Check and commit in one transaction (kit step 3). Each promoted frame's new
 * move photos are linked to the chosen record, the frame becomes `kept` with no
 * expiry, and its staging blobs are queued for release because the kept copies
 * now live in ordinary move storage. Dismissed frames are released the same way.
 */
export async function commitKeeperPromotion(ctx: MutationCtx, args: {
  walkthrough: Doc<"walkthroughs">;
  move: Doc<"moves">;
  actorUserId: Id<"users">;
  keptBy: "person" | "ai";
  request: WalkthroughPromotionRequest;
  photos: readonly KeptPhotos[];
  now: number;
}) {
  const frames = await assetsOf(ctx, args.walkthrough._id, "frame");
  const byNumber = new Map(frames.map((frame) => [frame.number, frame]));
  const photoMap = new Map(args.photos.map((entry) => [entry.frameNumber, entry.photoIds]));
  const targets = new Map<string, KeepTarget>();
  for (const keeper of args.request.keepers) {
    if (!targets.has(keeper.recordId)) targets.set(keeper.recordId, await resolveKeepTarget(ctx, args.move, keeper.recordId));
  }
  try {
    return await applyKeeperPromotions(frames.map(stagedCandidateOf), args.request, args.now, async (plan: KeeperPromotionPlan) => {
      for (const { asset, recordId } of plan.promote) {
        const frame = byNumber.get(asset.frameNumber)!;
        const target = targets.get(recordId)!;
        const photoIds = photoMap.get(asset.frameNumber) ?? [];
        if (!photoIds.length) throw new ConvexError({ code: "KEEP_INCOMPLETE", message: `Frame #${asset.frameNumber} was not copied yet. Retry the same request.` });
        const types = photoTypesFor(target);
        for (const [index, photoId] of photoIds.entries()) {
          const photo = await ctx.db.get(photoId);
          if (!photo || photo.moveId !== args.move._id || photo.uploadedByUserId !== args.actorUserId || photo.archivedAt) {
            throw new ConvexError({ code: "KEEP_INCOMPLETE", message: `Frame #${asset.frameNumber} was not copied yet. Retry the same request.` });
          }
          const isCrop = index > 0;
          await patchItemPhoto(ctx, photo, {
            ...photoLinkFor(target),
            // AI copies arrive without a caption; never overwrite one a person wrote.
            ...(photo.caption ? {} : { caption: frameCaption(args.walkthrough, frame, isCrop), photoType: isCrop ? types.crop : types.still }),
            updatedAt: args.now,
          });
        }
        await ctx.db.patch(frame._id, {
          status: "kept", expiresAt: null, keptRecordId: recordId, keptRecordKind: target.kind,
          keptPhotoIds: photoIds, keptBy: args.keptBy, keptAt: args.now, updatedAt: args.now,
        });
        await enqueueBlobRelease(ctx, blobsOf(frame), args.now);
      }
      for (const asset of plan.dismiss) {
        const frame = byNumber.get(asset.frameNumber);
        if (frame) await releaseAsset(ctx, frame, args.keptBy === "ai" ? "ai" : "person", args.now);
      }
    });
  } catch (error) {
    if (error instanceof ConvexError) throw error;
    throw new ConvexError({ code: "KEEP_REFUSED", message: error instanceof Error ? error.message : "Those frames cannot be kept." });
  }
}

/** Plan a promotion without writing, so an action can copy the stills first. */
export async function planPromotionCopies(ctx: Ctx, args: {
  walkthrough: Doc<"walkthroughs">; move: Doc<"moves">; request: WalkthroughPromotionRequest; now: number;
}) {
  const frames = await assetsOf(ctx, args.walkthrough._id, "frame");
  const byNumber = new Map(frames.map((frame) => [frame.number, frame]));
  const { planKeeperPromotions } = await import("./walkthroughV2/walkthroughV2Core");
  let plan;
  try {
    plan = planKeeperPromotions(frames.map(stagedCandidateOf), args.request, args.now);
  } catch (error) {
    throw new ConvexError({ code: "KEEP_REFUSED", message: error instanceof Error ? error.message : "Those frames cannot be kept." });
  }
  const copies = [];
  for (const { asset, recordId } of plan.promote) {
    const frame = byNumber.get(asset.frameNumber)!;
    const target = await resolveKeepTarget(ctx, args.move, recordId);
    const types = photoTypesFor(target);
    copies.push({
      assetId: frame._id,
      frameNumber: frame.number,
      recordId,
      target,
      still: { storageId: frame.storageId, sizeBytes: frame.sizeBytes, width: frame.width ?? 0, height: frame.height ?? 0, caption: frameCaption(args.walkthrough, frame), photoType: types.still },
      crop: frame.cropStorageId && frame.cropBox ? {
        storageId: frame.cropStorageId, sizeBytes: frame.cropSizeBytes ?? 0, width: frame.cropBox.width, height: frame.cropBox.height,
        caption: frameCaption(args.walkthrough, frame, true), photoType: types.crop,
      } : null,
      capturedAt: args.walkthrough.createdAt + Math.round((frame.timestampSec ?? 0) * 1000),
    });
  }
  return { copies, alreadyKept: plan.alreadyKept, dismissCount: plan.dismiss.length };
}

/** Transcript segment indexes for every frame, aligned within each chapter. */
export function alignedFrames(walkthrough: Doc<"walkthroughs">, frames: readonly WalkthroughAsset[]) {
  const ordered = [...frames].sort((a, b) => a.number - b.number);
  const aligned = alignTranscriptToCandidates(ordered.map(candidateOf), walkthrough.transcript, walkthrough.chapterMarksSec);
  return ordered.map((frame, index) => ({ frame, candidate: aligned[index] }));
}
