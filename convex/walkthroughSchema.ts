import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Talk While You Walk v2 staging (shared kit: convex/lib/walkthroughV2).
 *
 * A walkthrough is a short narrated video turned, on the device, into numbered
 * stills, optional native-pixel detail crops, contact sheets and a 16 kHz WAV.
 * The original clip is never stored unless the person opts in. Everything here
 * is private staging in Convex file storage for seven days: the person (or a
 * connected AI) keeps the frames worth keeping onto a move, room, box or item,
 * which copies them into ordinary move photos, and the daily sweep releases
 * every frame still `staged` after its expiry. `kept` rows never expire.
 *
 * Every table is additive. Storage ids never leave the server: readers get
 * short-lived first-party relay URLs from `convex/lib/walkthroughStageToken.ts`.
 */
const stagingStatus = v.union(v.literal("staged"), v.literal("kept"), v.literal("dismissed"));

export const walkthroughAssetKind = v.union(
  v.literal("frame"),
  v.literal("sheet"),
  v.literal("audio"),
  v.literal("clip"),
);

export const walkthroughKeepTargetKind = v.union(
  v.literal("move"),
  v.literal("space"),
  v.literal("box"),
  v.literal("item"),
);

export const walkthroughTables = {
  walkthroughs: defineTable({
    householdId: v.id("households"),
    moveId: v.id("moves"),
    createdByUserId: v.id("users"),
    source: v.union(v.literal("live"), v.literal("import")),
    /** uploading → ready; expired once nothing is staged and the transcript is scrubbed. */
    state: v.union(v.literal("uploading"), v.literal("ready"), v.literal("expired")),
    plan: v.union(v.literal("free"), v.literal("pro")),
    /** The allowance resolved on the server when the capture began. */
    maxSecondsAtCapture: v.number(),
    durationSec: v.number(),
    /** The device's measurement of the source media, used to bound the audio track. */
    measuredDurationSec: v.optional(v.number()),
    chapterMarksSec: v.array(v.number()),
    /** Optional room names, one per chapter (index 0 is chapter 1). */
    chapterLabels: v.array(v.string()),
    voicePauseMarksSec: v.array(v.number()),
    transcript: v.array(v.object({ startSec: v.number(), endSec: v.number(), text: v.string() })),
    audioUnavailableReason: v.optional(v.string()),
    retainVideoClip: v.boolean(),
    expectedFrames: v.number(),
    expectedSheets: v.number(),
    expiresAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_move_created", ["moveId", "createdAt"])
    .index("by_creator", ["createdByUserId"])
    .index("by_household", ["householdId"])
    .index("by_state_expires", ["state", "expiresAt"]),

  walkthroughAssets: defineTable({
    walkthroughId: v.id("walkthroughs"),
    householdId: v.id("households"),
    moveId: v.id("moves"),
    createdByUserId: v.id("users"),
    kind: walkthroughAssetKind,
    /** Frame number, sheet number, or 1 for the audio track and clip. */
    number: v.number(),
    storageId: v.id("_storage"),
    mimeType: v.string(),
    sizeBytes: v.number(),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    cropStorageId: v.optional(v.id("_storage")),
    cropSizeBytes: v.optional(v.number()),
    cropBox: v.optional(v.object({ x: v.number(), y: v.number(), width: v.number(), height: v.number() })),
    timestampSec: v.optional(v.number()),
    sharpnessScore: v.optional(v.number()),
    isManualSnap: v.optional(v.boolean()),
    chapterNumber: v.optional(v.number()),
    durationSec: v.optional(v.number()),
    tiles: v.optional(v.array(v.object({
      frameNumber: v.number(), x: v.number(), y: v.number(), width: v.number(), height: v.number(), label: v.string(),
    }))),
    status: stagingStatus,
    /** null once kept or dismissed; the sweep reads only `staged` rows. */
    expiresAt: v.union(v.number(), v.null()),
    dismissReason: v.optional(v.union(v.literal("person"), v.literal("ai"), v.literal("expired"), v.literal("erased"))),
    keptRecordId: v.optional(v.string()),
    keptRecordKind: v.optional(walkthroughKeepTargetKind),
    keptPhotoIds: v.optional(v.array(v.id("itemPhotos"))),
    keptBy: v.optional(v.union(v.literal("person"), v.literal("ai"))),
    keptAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_walkthrough_kind_number", ["walkthroughId", "kind", "number"])
    .index("by_status_expires", ["status", "expiresAt"])
    .index("by_creator", ["createdByUserId"])
    .index("by_storage", ["storageId"])
    .index("by_crop_storage", ["cropStorageId"]),

  /** Retryable blob releases written in the same transaction as the state change. */
  walkthroughBlobDeletions: defineTable({
    storageId: v.id("_storage"),
    attempts: v.number(),
    createdAt: v.number(),
  }).index("by_created", ["createdAt"]),
};
