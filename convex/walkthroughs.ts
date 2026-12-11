/**
 * Talk While You Walk v2 — the person's side.
 *
 * Capture runs entirely on the device (lib/walkthroughV2). This module accepts
 * the results into 7-day private staging, serves the Rescue Gallery, keeps the
 * frames a person picks onto a move, room, box or item, and releases the rest.
 * The canonical MCP tools live in `convex/mcpWalkthroughs.ts`; both paths share
 * `convex/lib/walkthroughStaging.ts` so a keep means the same thing either way.
 */
import { ConvexError, v } from "convex/values";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action, internalMutation, internalQuery, mutation, query,
  type ActionCtx, type MutationCtx, type QueryCtx,
} from "./_generated/server";
import { requireMovePermission, requireSignedInUserActor } from "./lib/permissions";
import { requirePersonConnectionManagement } from "./lib/personConnectionManagement";
import { recordAuditEvent } from "./lib/audit";
import { siteDefaults } from "./lib/mediaStorage";
import {
  WALKTHROUGH_MAX_CANDIDATES, walkthroughStagingExpiry,
} from "./lib/walkthroughV2/walkthroughV2Core";
import {
  WALKTHROUGH_MAX_SWEEP_BATCH, selectExpiredStagingBatch,
} from "./lib/walkthroughV2/walkthroughV2Lifecycle";
import {
  WALKTHROUGH_DURATION_TOLERANCE_SEC, WALKTHROUGH_MAX_CHAPTERS, WALKTHROUGH_MAX_IMAGE_BYTES,
  WALKTHROUGH_MAX_OPEN_PER_PERSON, WALKTHROUGH_MAX_SEGMENT_CHARS, WALKTHROUGH_MAX_SHEET_BYTES,
  WALKTHROUGH_MAX_TRANSCRIPT_SEGMENTS, matchesStagedMagic, maxWavBytes, parseWavHeader, sha256Hex, walkthroughAllowanceFor, wavDurationCeiling,
} from "./lib/walkthroughPolicy";
import {
  alignedFrames, assetsOf, blobsOf, chapterLabel, commitKeeperPromotion, enqueueBlobRelease,
  isLiveStaged, planPromotionCopies, releaseAsset, type KeptPhotos,
} from "./lib/walkthroughStaging";
import {
  WEB_STAGE_URL_TTL_MS, signWalkthroughStageToken, walkthroughStagePath, type WalkthroughStageVariant,
} from "./lib/walkthroughStageToken";

type Ctx = QueryCtx | MutationCtx;
const MAX_SHEETS = 3;
const UPLOAD_URLS_PER_CALL = 12;
const KEEP_PER_CALL = 12;
const GALLERY_WALKTHROUGHS = 12;

/** Walkthroughs are a signed-in person's tool; API keys use the REST surface. */
function personOf(policy: { actor: Parameters<typeof requireSignedInUserActor>[0] }) {
  return requireSignedInUserActor(policy.actor).userId;
}

function refuse(message: string): never {
  throw new ConvexError(message);
}

function finite(value: number, name: string, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isFinite(value) || value < min || value > max) refuse(`${name} is out of range.`);
  return value;
}

async function requireWalkthrough(ctx: Ctx, walkthroughId: Id<"walkthroughs">, permission: "inventory:read" | "inventory:edit") {
  // Staging is the person's own website surface; AI connections use the MCP tools.
  await requirePersonConnectionManagement(ctx);
  const walkthrough = await ctx.db.get(walkthroughId);
  if (!walkthrough) refuse("Walkthrough not found.");
  const policy = await requireMovePermission(ctx, walkthrough.householdId, walkthrough.moveId, permission);
  // Staging stays private to the person who walked it until a frame is kept.
  if (personOf(policy) !== walkthrough.createdByUserId) refuse("Walkthrough not found.");
  const [move, user] = await Promise.all([ctx.db.get(walkthrough.moveId), ctx.db.get(personOf(policy))]);
  if (!move || move.archivedAt !== undefined || user?.status !== "active") refuse("Walkthrough not found.");
  return { walkthrough, move, userId: personOf(policy) };
}

async function requireUploading(ctx: MutationCtx, walkthroughId: Id<"walkthroughs">) {
  await requirePersonConnectionManagement(ctx);
  const access = await requireWalkthrough(ctx, walkthroughId, "inventory:edit");
  if (access.walkthrough.state !== "uploading") refuse("This walkthrough has already been saved.");
  if (access.walkthrough.expiresAt <= Date.now()) refuse("This walkthrough expired before it finished uploading.");
  return access;
}

type Declared = { sizeBytes: number; sha256?: string };
const ORPHAN_UPLOAD_AGE_MS = 24 * 60 * 60_000;
const CLIP_CHECKSUM_REQUIRED_BYTES = 64 * 1024 * 1024;
const ERASE_ASSET_PAGE = 100;
const ERASE_WALKTHROUGH_PAGE = 10;

function requireHexDigest(value: string | undefined, label: string) {
  if (value !== undefined && !/^[0-9a-f]{64}$/i.test(value)) refuse(`${label} checksum must be a hex SHA-256.`);
}

async function verifyDeclaredBlob(ctx: Ctx, storageId: Id<"_storage">, declared: Declared) {
  const blob = await ctx.db.system.get(storageId);
  if (!blob) refuse("That upload did not arrive. Try again.");
  if (!Number.isInteger(declared.sizeBytes) || declared.sizeBytes !== blob.size) refuse("That upload does not match its declared size.");
  if (declared.sha256 !== undefined && sha256Hex(blob.sha256) !== declared.sha256.toLowerCase()) refuse("That upload does not match its checksum.");
  return blob;
}

/** Every content type a walkthrough upload slot may carry. The orphan sweep keys on these. */
export const WALKTHROUGH_UPLOAD_TYPES = ["image/jpeg", "audio/wav", "audio/x-wav", "audio/wave", "video/mp4", "video/quicktime", "video/webm"] as const;
const WAV_TYPES = ["audio/wav", "audio/x-wav", "audio/wave"];

/**
 * A blob is accepted once: never another asset's, never older than the
 * walkthrough, of an allowed type and size, and exactly what the client said it
 * sent. Refusals never delete anything; unclaimed uploads are swept later by
 * the server alone (see sweepOrphanUploads).
 */
async function admitBlob(ctx: Ctx, walkthrough: Doc<"walkthroughs">, storageId: Id<"_storage">, rule: { types: readonly string[]; maxBytes: number }, declared?: Declared) {
  const blob = await ctx.db.system.get(storageId);
  if (!blob) refuse("That upload did not arrive. Try again.");
  if (await isAttached(ctx, storageId)) refuse("That upload is already attached.");
  if (blob._creationTime < walkthrough._creationTime) refuse("That upload is older than this walkthrough.");
  const type = blob.contentType?.split(";")[0].trim().toLowerCase() ?? "";
  if (!rule.types.includes(type)) refuse("That upload has the wrong file type.");
  if (blob.size <= 0 || blob.size > rule.maxBytes) refuse("That upload is too large.");
  if (declared) {
    if (!Number.isInteger(declared.sizeBytes) || declared.sizeBytes !== blob.size) refuse("That upload does not match its declared size.");
    if (declared.sha256 !== undefined && sha256Hex(blob.sha256) !== declared.sha256.toLowerCase()) refuse("That upload does not match its checksum.");
  }
  return { size: blob.size, type };
}

async function isAttached(ctx: Ctx, storageId: Id<"_storage">) {
  const [asset, crop] = await Promise.all([
    ctx.db.query("walkthroughAssets").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
    ctx.db.query("walkthroughAssets").withIndex("by_crop_storage", (q) => q.eq("cropStorageId", storageId)).first(),
  ]);
  return Boolean(asset || crop);
}

async function existingAsset(ctx: Ctx, walkthroughId: Id<"walkthroughs">, kind: Doc<"walkthroughAssets">["kind"], number: number) {
  return ctx.db.query("walkthroughAssets")
    .withIndex("by_walkthrough_kind_number", (q) => q.eq("walkthroughId", walkthroughId).eq("kind", kind).eq("number", number))
    .first();
}

function assetBase(walkthrough: Doc<"walkthroughs">, now: number) {
  return {
    walkthroughId: walkthrough._id,
    householdId: walkthrough.householdId,
    moveId: walkthrough.moveId,
    createdByUserId: walkthrough.createdByUserId,
    status: "staged" as const,
    expiresAt: walkthrough.expiresAt,
    createdAt: now,
    updatedAt: now,
  };
}

// ─── Capture policy and staging uploads ────────────────────────────────────

export const capturePolicy = query({
  args: { householdId: v.id("households"), moveId: v.id("moves") },
  handler: async (ctx, args) => {
    await requirePersonConnectionManagement(ctx);
    const policy = await requireMovePermission(ctx, args.householdId, args.moveId, "inventory:edit");
    const allowance = await walkthroughAllowanceFor(ctx, args.householdId);
    const open = await openWalkthroughCount(ctx, personOf(policy), Date.now());
    return {
      ...allowance,
      openWalkthroughs: open,
      maxOpenWalkthroughs: WALKTHROUGH_MAX_OPEN_PER_PERSON,
      retainVideoClipDefault: false,
      stagingDays: 7,
    };
  },
});

async function openWalkthroughCount(ctx: Ctx, userId: Id<"users">, now: number) {
  const rows = await ctx.db.query("walkthroughs").withIndex("by_creator", (q) => q.eq("createdByUserId", userId)).order("desc").take(60);
  return rows.filter((row) => row.state !== "expired" && row.expiresAt > now).length;
}

const transcriptSegment = v.object({ startSec: v.number(), endSec: v.number(), text: v.string() });

export const beginStaging = mutation({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    source: v.union(v.literal("live"), v.literal("import")),
    durationSec: v.number(),
    measuredDurationSec: v.optional(v.number()),
    chapterMarksSec: v.array(v.number()),
    chapterLabels: v.array(v.string()),
    voicePauseMarksSec: v.array(v.number()),
    transcript: v.array(transcriptSegment),
    audioUnavailableReason: v.optional(v.string()),
    retainVideoClip: v.boolean(),
    expectedFrames: v.number(),
    expectedSheets: v.number(),
  },
  handler: async (ctx, args) => {
    await requirePersonConnectionManagement(ctx);
    const policy = await requireMovePermission(ctx, args.householdId, args.moveId, "inventory:edit");
    const move = await ctx.db.get(args.moveId);
    if (!move || move.householdId !== args.householdId || move.archivedAt !== undefined) refuse("That move is not available.");
    const now = Date.now();
    const allowance = await walkthroughAllowanceFor(ctx, args.householdId);
    const ceiling = allowance.maxSeconds + WALKTHROUGH_DURATION_TOLERANCE_SEC;
    finite(args.durationSec, "Duration", 0.1, ceiling);
    if (args.measuredDurationSec !== undefined) finite(args.measuredDurationSec, "Measured duration", 0, ceiling);
    finite(args.expectedFrames, "Frame count", 0, WALKTHROUGH_MAX_CANDIDATES);
    finite(args.expectedSheets, "Sheet count", 0, MAX_SHEETS);
    if (!Number.isInteger(args.expectedFrames) || !Number.isInteger(args.expectedSheets)) refuse("Counts must be whole numbers.");
    if (args.chapterMarksSec.length > WALKTHROUGH_MAX_CHAPTERS || args.voicePauseMarksSec.length > 600) refuse("Too many markers.");
    if (args.chapterLabels.length > WALKTHROUGH_MAX_CHAPTERS + 1) refuse("Too many room names.");
    if (args.transcript.length > WALKTHROUGH_MAX_TRANSCRIPT_SEGMENTS) refuse("The transcript is too long.");
    for (const mark of [...args.chapterMarksSec, ...args.voicePauseMarksSec]) finite(mark, "Marker", 0, ceiling);
    const transcript = args.transcript.map((segment) => ({
      startSec: finite(segment.startSec, "Transcript time", 0, ceiling),
      endSec: finite(segment.endSec, "Transcript time", 0, ceiling),
      text: segment.text.trim().slice(0, WALKTHROUGH_MAX_SEGMENT_CHARS),
    })).filter((segment) => segment.text && segment.endSec >= segment.startSec);
    if (await openWalkthroughCount(ctx, personOf(policy), now) >= WALKTHROUGH_MAX_OPEN_PER_PERSON) {
      refuse(`You have ${WALKTHROUGH_MAX_OPEN_PER_PERSON} walkthroughs waiting. Keep or clean up a few in the Rescue Gallery first.`);
    }
    const walkthroughId = await ctx.db.insert("walkthroughs", {
      householdId: args.householdId,
      moveId: args.moveId,
      createdByUserId: personOf(policy),
      source: args.source,
      state: "uploading",
      plan: allowance.plan,
      maxSecondsAtCapture: allowance.maxSeconds,
      durationSec: args.durationSec,
      measuredDurationSec: args.measuredDurationSec,
      chapterMarksSec: [...args.chapterMarksSec].sort((a, b) => a - b),
      chapterLabels: args.chapterLabels.map((label) => label.trim().slice(0, 80)),
      voicePauseMarksSec: [...args.voicePauseMarksSec].sort((a, b) => a - b),
      transcript,
      audioUnavailableReason: args.audioUnavailableReason?.slice(0, 300),
      retainVideoClip: args.retainVideoClip === true,
      expectedFrames: args.expectedFrames,
      expectedSheets: args.expectedSheets,
      expiresAt: walkthroughStagingExpiry(now),
      createdAt: now,
      updatedAt: now,
    });
    return { walkthroughId, expiresAt: walkthroughStagingExpiry(now), maxSeconds: allowance.maxSeconds };
  },
});

export const generateUploadUrls = mutation({
  args: { walkthroughId: v.id("walkthroughs"), count: v.number() },
  handler: async (ctx, args) => {
    await requireUploading(ctx, args.walkthroughId);
    if (!Number.isInteger(args.count) || args.count < 1 || args.count > UPLOAD_URLS_PER_CALL) refuse("Request between 1 and 12 upload slots.");
    const urls: string[] = [];
    for (let i = 0; i < args.count; i += 1) urls.push(await ctx.storage.generateUploadUrl());
    return urls;
  },
});

const cropBox = v.object({ x: v.number(), y: v.number(), width: v.number(), height: v.number() });

export const stageFrame = mutation({
  args: {
    walkthroughId: v.id("walkthroughs"),
    frameNumber: v.number(),
    timestampSec: v.number(),
    sharpnessScore: v.number(),
    isManualSnap: v.boolean(),
    chapterNumber: v.number(),
    width: v.number(),
    height: v.number(),
    storageId: v.id("_storage"),
    sizeBytes: v.number(),
    sha256: v.string(),
    cropStorageId: v.optional(v.id("_storage")),
    cropSizeBytes: v.optional(v.number()),
    cropSha256: v.optional(v.string()),
    cropBox: v.optional(cropBox),
  },
  handler: async (ctx, args) => {
    const { walkthrough } = await requireUploading(ctx, args.walkthroughId);
    if (args.cropStorageId !== undefined && args.cropStorageId === args.storageId) refuse("A detail crop must be its own upload.");
    requireHexDigest(args.sha256, "Frame");
    requireHexDigest(args.cropSha256, "Crop");
    if (!Number.isInteger(args.frameNumber) || args.frameNumber < 1 || args.frameNumber > Math.max(walkthrough.expectedFrames, 1)) refuse("Frame number is out of range.");
    const previous = await existingAsset(ctx, walkthrough._id, "frame", args.frameNumber);
    if (previous) {
      if (previous.storageId === args.storageId && previous.cropStorageId === args.cropStorageId) {
        await verifyDeclaredBlob(ctx, args.storageId, { sizeBytes: args.sizeBytes, sha256: args.sha256 });
        if (args.cropStorageId) {
          if (args.cropSizeBytes === undefined || args.cropSha256 === undefined) refuse("A detail crop needs its size and checksum.");
          await verifyDeclaredBlob(ctx, args.cropStorageId, { sizeBytes: args.cropSizeBytes, sha256: args.cropSha256 });
        }
        return previous._id;
      }
      refuse(`Frame #${args.frameNumber} is already saved.`);
    }
    finite(args.timestampSec, "Frame time", 0, walkthrough.durationSec + WALKTHROUGH_DURATION_TOLERANCE_SEC);
    finite(args.sharpnessScore, "Sharpness");
    finite(args.chapterNumber, "Room number", 1, WALKTHROUGH_MAX_CHAPTERS + 1);
    finite(args.width, "Width", 1, 8_192);
    finite(args.height, "Height", 1, 8_192);
    if (Boolean(args.cropStorageId) !== Boolean(args.cropBox)) refuse("A detail crop needs its crop box.");
    if (args.cropStorageId && (args.cropSizeBytes === undefined || args.cropSha256 === undefined)) refuse("A detail crop needs its size and checksum.");
    const jpegRule = { types: ["image/jpeg"], maxBytes: WALKTHROUGH_MAX_IMAGE_BYTES };
    const still = await admitBlob(ctx, walkthrough, args.storageId, jpegRule, { sizeBytes: args.sizeBytes, sha256: args.sha256 });
    const crop = args.cropStorageId ? await admitBlob(ctx, walkthrough, args.cropStorageId, jpegRule, { sizeBytes: args.cropSizeBytes!, sha256: args.cropSha256 }) : null;
    if (args.cropBox) for (const value of Object.values(args.cropBox)) finite(value, "Crop box", 0, 16_384);
    const now = Date.now();
    return ctx.db.insert("walkthroughAssets", {
      ...assetBase(walkthrough, now),
      kind: "frame",
      number: args.frameNumber,
      storageId: args.storageId,
      mimeType: still.type,
      sizeBytes: still.size,
      width: Math.round(args.width),
      height: Math.round(args.height),
      ...(crop && args.cropStorageId && args.cropBox ? { cropStorageId: args.cropStorageId, cropSizeBytes: crop.size, cropBox: args.cropBox } : {}),
      timestampSec: args.timestampSec,
      sharpnessScore: args.sharpnessScore,
      isManualSnap: args.isManualSnap,
      chapterNumber: Math.round(args.chapterNumber),
    });
  },
});

const tile = v.object({ frameNumber: v.number(), x: v.number(), y: v.number(), width: v.number(), height: v.number(), label: v.string() });

export const stageSheet = mutation({
  args: {
    walkthroughId: v.id("walkthroughs"), sheetNumber: v.number(), width: v.number(), height: v.number(), tiles: v.array(tile),
    storageId: v.id("_storage"), sizeBytes: v.number(), sha256: v.string(),
  },
  handler: async (ctx, args) => {
    const { walkthrough } = await requireUploading(ctx, args.walkthroughId);
    requireHexDigest(args.sha256, "Sheet");
    if (!Number.isInteger(args.sheetNumber) || args.sheetNumber < 1 || args.sheetNumber > Math.max(walkthrough.expectedSheets, 1)) refuse("Sheet number is out of range.");
    const previous = await existingAsset(ctx, walkthrough._id, "sheet", args.sheetNumber);
    if (previous) {
      if (previous.storageId === args.storageId) {
        await verifyDeclaredBlob(ctx, args.storageId, { sizeBytes: args.sizeBytes, sha256: args.sha256 });
        return previous._id;
      }
      refuse(`Sheet ${args.sheetNumber} is already saved.`);
    }
    if (args.tiles.length > 20) refuse("A contact sheet holds up to 20 frames.");
    const blob = await admitBlob(ctx, walkthrough, args.storageId, { types: ["image/jpeg"], maxBytes: WALKTHROUGH_MAX_SHEET_BYTES }, { sizeBytes: args.sizeBytes, sha256: args.sha256 });
    const now = Date.now();
    return ctx.db.insert("walkthroughAssets", {
      ...assetBase(walkthrough, now),
      kind: "sheet",
      number: args.sheetNumber,
      storageId: args.storageId,
      mimeType: blob.type,
      sizeBytes: blob.size,
      width: finite(args.width, "Width", 1, 8_192),
      height: finite(args.height, "Height", 1, 8_192),
      tiles: args.tiles.map((entry) => ({ ...entry, label: entry.label.slice(0, 80) })),
    });
  },
});

const audioUpload = { walkthroughId: v.id("walkthroughs"), storageId: v.id("_storage"), sizeBytes: v.number(), sha256: v.string() };

export const audioContext = internalQuery({
  args: audioUpload,
  handler: async (ctx, args) => {
    await requirePersonConnectionManagement(ctx);
    const { walkthrough } = await requireWalkthrough(ctx, args.walkthroughId, "inventory:edit");
    if (walkthrough.state !== "uploading") refuse("This walkthrough has already been saved.");
    // A retry of this walkthrough's own audio gets the asset it already made, once verified.
    const previous = await existingAsset(ctx, walkthrough._id, "audio", 1);
    if (previous?.storageId === args.storageId) {
      await verifyDeclaredBlob(ctx, args.storageId, args);
      return { alreadyStaged: previous._id };
    }
    await admitBlob(ctx, walkthrough, args.storageId, { types: WAV_TYPES, maxBytes: maxWavBytes(walkthrough.maxSecondsAtCapture) }, args);
    return {
      alreadyStaged: null,
      maxSecondsAtCapture: walkthrough.maxSecondsAtCapture,
      durationSec: walkthrough.durationSec,
      measuredDurationSec: walkthrough.measuredDurationSec,
      retainVideoClip: walkthrough.retainVideoClip,
    };
  },
});

export const recordAudio = internalMutation({
  args: { ...audioUpload, durationSec: v.number() },
  handler: async (ctx, { durationSec, ...args }) => {
    const { walkthrough } = await requireUploading(ctx, args.walkthroughId);
    const previous = await existingAsset(ctx, walkthrough._id, "audio", 1);
    if (previous) {
      if (previous.storageId === args.storageId) {
        await verifyDeclaredBlob(ctx, args.storageId, args);
        return previous._id;
      }
      refuse("The audio track is already saved.");
    }
    const blob = await admitBlob(ctx, walkthrough, args.storageId, { types: WAV_TYPES, maxBytes: maxWavBytes(walkthrough.maxSecondsAtCapture) }, args);
    const now = Date.now();
    return ctx.db.insert("walkthroughAssets", {
      ...assetBase(walkthrough, now),
      kind: "audio", number: 1, storageId: args.storageId, mimeType: "audio/wav", sizeBytes: blob.size, durationSec,
    });
  },
});

/**
 * The 16 kHz WAV is checked against the capture allowance before it is staged.
 * A refused track is never deleted here; the orphan sweep clears it later.
 */
export const stageAudio = action({
  args: audioUpload,
  handler: async (ctx, args): Promise<Id<"walkthroughAssets">> => {
    requireHexDigest(args.sha256, "Audio");
    const context = await ctx.runQuery(internal.walkthroughs.audioContext, args);
    if (context.alreadyStaged) return context.alreadyStaged;
    const blob = await ctx.storage.get(args.storageId);
    if (!blob) refuse("That upload did not arrive. Try again.");
    const header = parseWavHeader(new Uint8Array(await blob.slice(0, 4_096).arrayBuffer()));
    // The RIFF chunk must fit the file, and the samples must fit the RIFF chunk.
    if (!header || header.riffEnd > blob.size || header.dataOffset + header.dataBytes > header.riffEnd) {
      refuse("The audio track is not a PCM WAV file.");
    }
    const ceiling = wavDurationCeiling({
      maxSecondsAtCapture: context.maxSecondsAtCapture!,
      declaredDurationSec: context.durationSec!,
      measuredDurationSec: context.measuredDurationSec,
      retainVideoClip: context.retainVideoClip!,
    });
    if (header.durationSec > ceiling) refuse("The audio runs longer than this walkthrough allows.");
    return ctx.runMutation(internal.walkthroughs.recordAudio, { ...args, durationSec: header.durationSec });
  },
});

/** Only when the person opted in. Otherwise the original never leaves the device. */
export const stageClip = mutation({
  // The clip is never served or promoted; SHA-256 is required up to 64 MiB and
  // verified whenever sent above that so 4K phone originals avoid OOM hashing.
  args: { walkthroughId: v.id("walkthroughs"), storageId: v.id("_storage"), sizeBytes: v.number(), sha256: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { walkthrough } = await requireUploading(ctx, args.walkthroughId);
    requireHexDigest(args.sha256, "Clip");
    if (!walkthrough.retainVideoClip) refuse("This walkthrough does not keep its original clip.");
    if (!Number.isInteger(args.sizeBytes) || args.sizeBytes <= 0) refuse("That upload does not match its declared size.");
    if (args.sizeBytes <= CLIP_CHECKSUM_REQUIRED_BYTES && args.sha256 === undefined) {
      refuse("Clip checksum is required for uploads up to 64 MiB.");
    }
    const previous = await existingAsset(ctx, walkthrough._id, "clip", 1);
    if (previous) {
      if (previous.storageId === args.storageId) {
        await verifyDeclaredBlob(ctx, args.storageId, { sizeBytes: args.sizeBytes, sha256: args.sha256 });
        return previous._id;
      }
      refuse("The original clip is already saved.");
    }
    const { limitsFor } = await import("./usageLimits");
    const info = await limitsFor(ctx, walkthrough.householdId);
    const cap = info.override?.maxFileBytes?.video ?? info.site?.maxFileBytes?.video ?? siteDefaults.video;
    const blob = await admitBlob(ctx, walkthrough, args.storageId, { types: ["video/mp4", "video/quicktime", "video/webm"], maxBytes: cap }, { sizeBytes: args.sizeBytes, sha256: args.sha256 });
    const now = Date.now();
    return ctx.db.insert("walkthroughAssets", {
      ...assetBase(walkthrough, now),
      kind: "clip", number: 1, storageId: args.storageId, mimeType: blob.type, sizeBytes: blob.size, durationSec: walkthrough.measuredDurationSec ?? walkthrough.durationSec,
    });
  },
});

export const finishStaging = mutation({
  args: { walkthroughId: v.id("walkthroughs") },
  handler: async (ctx, args) => {
    const { walkthrough, userId } = await requireUploading(ctx, args.walkthroughId);
    const assets = await assetsOf(ctx, walkthrough._id);
    const frames = assets.filter((asset) => asset.kind === "frame").length;
    const sheets = assets.filter((asset) => asset.kind === "sheet").length;
    const now = Date.now();
    await ctx.db.patch(walkthrough._id, { state: "ready", updatedAt: now });
    await recordAuditEvent(ctx, {
      householdId: walkthrough.householdId, moveId: walkthrough.moveId, actorType: "user", actorUserId: userId,
      category: "photo", action: "walkthrough.staged", objectTable: "walkthroughs", objectId: walkthrough._id,
      metadata: { frames, sheets, source: walkthrough.source, durationSec: walkthrough.durationSec, retainVideoClip: walkthrough.retainVideoClip },
    });
    return { walkthroughId: walkthrough._id, frames, sheets, expiresAt: walkthrough.expiresAt, complete: frames === walkthrough.expectedFrames && sheets === walkthrough.expectedSheets };
  },
});

/** A failed or cancelled upload releases whatever arrived, straight away. */
export const abandonStaging = mutation({
  args: { walkthroughId: v.id("walkthroughs") },
  handler: async (ctx, args) => {
    const { walkthrough } = await requireUploading(ctx, args.walkthroughId);
    await dismissStaged(ctx, walkthrough, undefined, "person");
    await ctx.db.patch(walkthrough._id, { state: "expired", transcript: [], chapterLabels: [], updatedAt: Date.now() });
    return null;
  },
});

// ─── Rescue Gallery ────────────────────────────────────────────────────────

async function webUrl(assetId: Id<"walkthroughAssets">, variant: WalkthroughStageVariant, userId: Id<"users">, now: number) {
  const token = await signWalkthroughStageToken({ p: "web", a: assetId, v: variant, u: userId, e: now + WEB_STAGE_URL_TTL_MS });
  return walkthroughStagePath(token);
}

/**
 * `urlEpoch` is the client's ten-minute clock bucket. Passing it re-runs the
 * query often enough that the 30-minute relay URLs never go stale on screen.
 */
export const gallery = query({
  args: { householdId: v.id("households"), moveId: v.id("moves"), urlEpoch: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requirePersonConnectionManagement(ctx);
    const policy = await requireMovePermission(ctx, args.householdId, args.moveId, "inventory:read");
    const userId = personOf(policy);
    const now = Date.now();
    const walkthroughs = (await ctx.db.query("walkthroughs").withIndex("by_move_created", (q) => q.eq("moveId", args.moveId)).order("desc").take(80))
      .filter((row) => row.createdByUserId === userId && row.householdId === args.householdId)
      .slice(0, GALLERY_WALKTHROUGHS);
    const result = [];
    for (const walkthrough of walkthroughs) {
      const assets = await assetsOf(ctx, walkthrough._id);
      const frames = alignedFrames(walkthrough, assets.filter((asset) => asset.kind === "frame"));
      const sheets = assets.filter((asset) => asset.kind === "sheet" && isLiveStaged(asset, now)).sort((a, b) => a.number - b.number);
      const audio = assets.find((asset) => asset.kind === "audio" && isLiveStaged(asset, now));
      const clip = assets.find((asset) => asset.kind === "clip" && isLiveStaged(asset, now));
      const stagedCount = frames.filter(({ frame }) => isLiveStaged(frame, now)).length;
      if (walkthrough.state === "expired" && !frames.some(({ frame }) => frame.status === "kept")) continue;
      result.push({
        walkthroughId: walkthrough._id,
        source: walkthrough.source,
        state: walkthrough.state,
        createdAt: walkthrough.createdAt,
        expiresAt: walkthrough.expiresAt,
        durationSec: walkthrough.durationSec,
        maxSecondsAtCapture: walkthrough.maxSecondsAtCapture,
        retainVideoClip: walkthrough.retainVideoClip,
        audioUnavailableReason: walkthrough.audioUnavailableReason ?? null,
        transcript: walkthrough.transcript,
        chapters: [0, ...walkthrough.chapterMarksSec].map((startSec, index) => ({ number: index + 1, startSec, label: chapterLabel(walkthrough, index + 1) })),
        stagedCount,
        keptCount: frames.filter(({ frame }) => frame.status === "kept").length,
        expectedFrames: walkthrough.expectedFrames,
        sheets: await Promise.all(sheets.map(async (sheet) => ({
          sheetNumber: sheet.number, width: sheet.width ?? 1800, height: sheet.height ?? 1080, tiles: sheet.tiles ?? [],
          url: await webUrl(sheet._id, "sheet", userId, now),
        }))),
        audioUrl: audio ? await webUrl(audio._id, "audio", userId, now) : null,
        hasClip: Boolean(clip),
        frames: await Promise.all(frames.map(async ({ frame, candidate }) => {
          const live = isLiveStaged(frame, now);
          return {
            frameNumber: frame.number,
            timestampSec: frame.timestampSec ?? 0,
            chapterNumber: candidate.chapterNumber,
            isManualSnap: frame.isManualSnap === true,
            hasDetailCrop: Boolean(frame.cropStorageId),
            width: frame.width ?? null,
            height: frame.height ?? null,
            status: live ? "staged" as const : frame.status === "kept" ? "kept" as const : "dismissed" as const,
            segmentIndexes: candidate.segmentIndexes,
            stillUrl: live ? await webUrl(frame._id, "still", userId, now) : null,
            cropUrl: live && frame.cropStorageId ? await webUrl(frame._id, "crop", userId, now) : null,
            kept: frame.status === "kept" ? { recordId: frame.keptRecordId ?? null, kind: frame.keptRecordKind ?? null, photoId: frame.keptPhotoIds?.[0] ?? null, by: frame.keptBy ?? null } : null,
          };
        })),
      });
    }
    return { walkthroughs: result, serverNow: now };
  },
});

/** Compact choices for the Keep sheet: this move, its rooms, boxes and items. */
export const keepTargets = query({
  args: { householdId: v.id("households"), moveId: v.id("moves") },
  handler: async (ctx, args) => {
    await requirePersonConnectionManagement(ctx);
    await requireMovePermission(ctx, args.householdId, args.moveId, "inventory:edit");
    const move = await ctx.db.get(args.moveId);
    if (!move || move.householdId !== args.householdId) refuse("That move is not available.");
    const [spaces, boxes, items] = await Promise.all([
      ctx.db.query("moveSpaces").withIndex("by_move_sort", (q) => q.eq("moveId", args.moveId)).take(300),
      ctx.db.query("boxes").withIndex("by_move_updated", (q) => q.eq("moveId", args.moveId)).order("desc").take(400),
      ctx.db.query("items").withIndex("by_move_status", (q) => q.eq("moveId", args.moveId)).take(800),
    ]);
    return {
      move: { id: move._id, label: move.title },
      spaces: spaces.filter((space) => !space.archivedAt).map((space) => ({ id: space._id, label: space.name })),
      boxes: boxes.filter((box) => !box.archivedAt).map((box) => ({ id: box._id, label: box.label ? `${box.code} · ${box.label}` : box.code, room: box.room ?? null })),
      items: items.filter((item) => !item.deletedAt && item.status !== "archived")
        .map((item) => ({ id: item._id, label: item.name, room: item.room ?? null }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    };
  },
});

// ─── Keep, drop and clean up ───────────────────────────────────────────────

const keeper = v.object({ frameNumber: v.number(), recordId: v.string() });

export const planPersonKeep = internalQuery({
  args: { walkthroughId: v.id("walkthroughs"), keepers: v.array(keeper), dismissRemaining: v.boolean() },
  handler: async (ctx, args) => {
    await requirePersonConnectionManagement(ctx);
    const { walkthrough, move, userId } = await requireWalkthrough(ctx, args.walkthroughId, "inventory:edit");
    const plan = await planPromotionCopies(ctx, {
      walkthrough, move, now: Date.now(),
      request: { walkthroughId: walkthrough._id, keepers: args.keepers, dismissRemaining: args.dismissRemaining },
    });
    return { ...plan, householdId: walkthrough.householdId, moveId: walkthrough.moveId, userId };
  },
});

export const commitPersonKeep = internalMutation({
  args: {
    walkthroughId: v.id("walkthroughs"), keepers: v.array(keeper), dismissRemaining: v.boolean(),
    photos: v.array(v.object({ frameNumber: v.number(), photoIds: v.array(v.id("itemPhotos")) })),
  },
  handler: async (ctx, args) => {
    await requirePersonConnectionManagement(ctx);
    const { walkthrough, move, userId } = await requireWalkthrough(ctx, args.walkthroughId, "inventory:edit");
    const now = Date.now();
    const result = await commitKeeperPromotion(ctx, {
      walkthrough, move, actorUserId: userId, keptBy: "person", now, photos: args.photos,
      request: { walkthroughId: walkthrough._id, keepers: args.keepers, dismissRemaining: args.dismissRemaining },
    });
    // Kept frames release their staging copies too; drain them now, not in seven days.
    if (result.promoted.length || result.dismissed.length) await ctx.scheduler.runAfter(0, internal.walkthroughs.drainBlobReleases, {});
    await recordAuditEvent(ctx, {
      householdId: walkthrough.householdId, moveId: walkthrough.moveId, actorType: "user", actorUserId: userId,
      category: "photo", action: "walkthrough.kept", objectTable: "walkthroughs", objectId: walkthrough._id,
      metadata: { promoted: result.promoted.length, alreadyKept: result.alreadyKept.length, dismissed: result.dismissed.length },
    });
    return result;
  },
});

type CopyPlan = Awaited<ReturnType<typeof planPromotionCopies>>["copies"][number];

/** Copy one staged JPEG into an ordinary move photo through the person's upload path. */
async function copyAsPersonPhoto(ctx: ActionCtx, args: {
  householdId: Id<"households">; moveId: Id<"moves">; copy: CopyPlan; part: "still" | "crop";
}) {
  const source = args.copy[args.part]!;
  const blob = await ctx.storage.get(source.storageId);
  if (!blob) throw new ConvexError("That frame is no longer in staging.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!matchesStagedMagic("image/jpeg", bytes)) throw new ConvexError("That frame is not a valid JPEG image.");
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const originalHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const link = args.copy.target;
  const init = await ctx.runAction(api.photos.initUpload, {
    operationId: `walkthrough:${args.copy.assetId}:${args.copy.recordId}:${args.part}`,
    householdId: args.householdId,
    moveId: args.moveId,
    ...(link.kind === "item" ? { itemId: link.itemId } : link.kind === "box" ? { boxId: link.boxId } : link.kind === "space" ? { spaceId: link.spaceId, room: link.room } : {}),
    mimeType: "image/jpeg",
    sizeBytes: bytes.byteLength,
  });
  if (init.replayedPhotoId) return init.replayedPhotoId as Id<"itemPhotos">;
  if (!init.alreadyUploaded) {
    const put = await fetch(init.uploadUrl, { method: "PUT", headers: init.headers, body: bytes, redirect: "error", signal: AbortSignal.timeout(60_000) });
    if (!put.ok) throw new ConvexError("Storage did not accept the photo. Try Keep again.");
  }
  const finished = await ctx.runAction(api.photos.finalizeUpload, {
    householdId: args.householdId,
    moveId: args.moveId,
    uploadSessionId: init.uploadSessionId as Id<"photoUploadSessions">,
    width: source.width,
    height: source.height,
    originalHash,
    caption: source.caption,
    photoType: source.photoType,
    privacyLevel: "normal",
    visibilityScope: "moveCollaborators",
    source: "manualUpload",
    exifHandlingStatus: "stripped",
    confidence: "manual",
    verificationStatus: "unreviewed",
    capturedAt: args.copy.capturedAt,
  });
  return finished.photoId as Id<"itemPhotos">;
}

export const keepFrames = action({
  args: { walkthroughId: v.id("walkthroughs"), keepers: v.array(keeper), dismissRemaining: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<{ promoted: number[]; alreadyKept: number[]; dismissed: number[] }> => {
    if (!args.keepers.length || args.keepers.length > KEEP_PER_CALL) refuse(`Keep between 1 and ${KEEP_PER_CALL} frames at a time.`);
    const dismissRemaining = args.dismissRemaining === true;
    const plan = await ctx.runQuery(internal.walkthroughs.planPersonKeep, { walkthroughId: args.walkthroughId, keepers: args.keepers, dismissRemaining });
    const photos: KeptPhotos[] = [];
    for (const copy of plan.copies) {
      const photoIds = [await copyAsPersonPhoto(ctx, { householdId: plan.householdId, moveId: plan.moveId, copy, part: "still" })];
      if (copy.crop) photoIds.push(await copyAsPersonPhoto(ctx, { householdId: plan.householdId, moveId: plan.moveId, copy, part: "crop" }));
      photos.push({ frameNumber: copy.frameNumber, photoIds });
    }
    return ctx.runMutation(internal.walkthroughs.commitPersonKeep, { walkthroughId: args.walkthroughId, keepers: args.keepers, dismissRemaining, photos });
  },
});

/** Drop chosen frames, or with no frame numbers every staged frame, sheet, track and clip. */
export const dismissFrames = mutation({
  args: { walkthroughId: v.id("walkthroughs"), frameNumbers: v.optional(v.array(v.number())) },
  handler: async (ctx, args) => {
    await requirePersonConnectionManagement(ctx);
    const { walkthrough, userId } = await requireWalkthrough(ctx, args.walkthroughId, "inventory:edit");
    const dismissed = await dismissStaged(ctx, walkthrough, args.frameNumbers, "person");
    await recordAuditEvent(ctx, {
      householdId: walkthrough.householdId, moveId: walkthrough.moveId, actorType: "user", actorUserId: userId,
      category: "photo", action: "walkthrough.dismissed", objectTable: "walkthroughs", objectId: walkthrough._id,
      metadata: { frames: dismissed.length, all: args.frameNumbers === undefined },
    });
    return { dismissed };
  },
});

export async function dismissStaged(
  ctx: MutationCtx, walkthrough: Doc<"walkthroughs">, frameNumbers: readonly number[] | undefined, reason: "person" | "ai",
) {
  const now = Date.now();
  const wanted = frameNumbers ? new Set(frameNumbers) : null;
  const dismissed: number[] = [];
  for (const asset of await assetsOf(ctx, walkthrough._id)) {
    if (asset.kind === "frame") {
      if (wanted && !wanted.has(asset.number)) continue;
      if (await releaseAsset(ctx, asset, reason, now)) dismissed.push(asset.number);
    } else if (!wanted) {
      await releaseAsset(ctx, asset, reason, now);
    }
  }
  if (dismissed.length || !wanted) await ctx.scheduler.runAfter(0, internal.walkthroughs.drainBlobReleases, {});
  return dismissed.sort((a, b) => a - b);
}

export const cleanUpUnpicked = mutation({
  args: { householdId: v.id("households"), moveId: v.id("moves") },
  handler: async (ctx, args) => {
    await requirePersonConnectionManagement(ctx);
    const policy = await requireMovePermission(ctx, args.householdId, args.moveId, "inventory:edit");
    const rows = await ctx.db.query("walkthroughs").withIndex("by_move_created", (q) => q.eq("moveId", args.moveId)).order("desc").take(80);
    let frames = 0;
    for (const walkthrough of rows) {
      if (walkthrough.createdByUserId !== personOf(policy) || walkthrough.state === "expired") continue;
      frames += (await dismissStaged(ctx, walkthrough, undefined, "person")).length;
    }
    await recordAuditEvent(ctx, {
      householdId: args.householdId, moveId: args.moveId, actorType: "user", actorUserId: personOf(policy),
      category: "photo", action: "walkthrough.cleaned_up", metadata: { frames },
    });
    return { dismissedFrames: frames };
  },
});

// ─── Expiry, release and erasure ───────────────────────────────────────────

/**
 * Daily: release every frame, sheet, track and clip still `staged` after its
 * seven days. The index is scoped to `status: "staged"`, so a kept frame —
 * whose copies are ordinary move photos — can never be reached by this sweep.
 */
export const sweepExpiredStaging = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const batch = await selectExpiredStagingBatch((through) => ({
      take: async (limit: number) => (await ctx.db.query("walkthroughAssets")
        .withIndex("by_status_expires", (q) => q.eq("status", "staged").lte("expiresAt", through))
        .take(limit)).map((row) => ({ row, id: row._id, storageKeys: blobsOf(row), status: "staged" as const, expiresAt: row.expiresAt ?? 0 })),
    }), now, WALKTHROUGH_MAX_SWEEP_BATCH);
    for (const { row } of batch) await releaseAsset(ctx, row, "expired", now);
    const stale = await ctx.db.query("walkthroughs").withIndex("by_state_expires", (q) => q.eq("state", "ready").lte("expiresAt", now)).take(50);
    const abandoned = await ctx.db.query("walkthroughs").withIndex("by_state_expires", (q) => q.eq("state", "uploading").lte("expiresAt", now)).take(50);
    for (const walkthrough of [...stale, ...abandoned]) {
      await ctx.db.patch(walkthrough._id, { state: "expired", transcript: [], chapterLabels: [], updatedAt: now });
    }
    if (batch.length === WALKTHROUGH_MAX_SWEEP_BATCH || stale.length === 50 || abandoned.length === 50) {
      await ctx.scheduler.runAfter(0, internal.walkthroughs.sweepExpiredStaging, {});
    }
    // Also picks up releases an earlier writer queued but never drained.
    if (batch.length || await ctx.db.query("walkthroughBlobDeletions").withIndex("by_created").first()) {
      await ctx.scheduler.runAfter(0, internal.walkthroughs.drainBlobReleases, {});
    }
    return { released: batch.length, expiredWalkthroughs: stale.length + abandoned.length };
  },
});

/** Tolerates blobs that are already gone. Never touches move photos. */
export const drainBlobReleases = internalMutation({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("walkthroughBlobDeletions").withIndex("by_created").take(64);
    for (const row of rows) {
      try {
        if (await ctx.db.system.get(row.storageId)) await ctx.storage.delete(row.storageId);
        await ctx.db.delete(row._id);
      } catch {
        if (row.attempts >= 5) await ctx.db.delete(row._id);
        else await ctx.db.patch(row._id, { attempts: row.attempts + 1 });
      }
    }
    if (rows.length === 64) await ctx.scheduler.runAfter(1_000, internal.walkthroughs.drainBlobReleases, {});
    return { processed: rows.length };
  },
});

/**
 * Clears uploads nobody staged: blobs of a walkthrough upload type, more than a
 * day old, referenced by no walkthrough asset. Only walkthrough upload slots
 * create typed blobs (internal relay chunks are stored untyped), and the server
 * picks every blob here itself, so a caller can never aim it at a storage id.
 */
export const sweepOrphanUploads = internalMutation({
  args: { before: v.optional(v.number()), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const before = args.before ?? Date.now() - ORPHAN_UPLOAD_AGE_MS;
    const page = await ctx.db.system.query("_storage")
      .withIndex("by_creation_time", (q) => q.lt("_creationTime", before))
      .paginate({ cursor: args.cursor ?? null, numItems: 200 });
    let deleted = 0;
    for (const blob of page.page) {
      const type = blob.contentType?.split(";")[0].trim().toLowerCase() ?? "";
      if (!(WALKTHROUGH_UPLOAD_TYPES as readonly string[]).includes(type)) continue;
      if (await isAttached(ctx, blob._id)) continue;
      await ctx.storage.delete(blob._id);
      deleted += 1;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.walkthroughs.sweepOrphanUploads, { before, cursor: page.continueCursor });
    return { scanned: page.page.length, deleted, done: page.isDone };
  },
});

/**
 * Account erasure deletes every walkthrough and asset row the person created and
 * queues every staging blob. Rows are deleted as it goes, so each run starts at
 * the front of the index again and nothing is skipped or read twice.
 */
export const eraseForUser = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const now = Date.now();
    const assets = await ctx.db.query("walkthroughAssets").withIndex("by_creator", (q) => q.eq("createdByUserId", args.userId)).take(ERASE_ASSET_PAGE);
    for (const asset of assets) {
      // Kept and dropped rows were released already; re-queueing is a no-op for blobs that are gone.
      await enqueueBlobRelease(ctx, blobsOf(asset), now);
      await ctx.db.delete(asset._id);
    }
    // Walkthrough rows go only once their assets are gone.
    // 10 rows × max transcript stays safely under Convex's 16 MiB transaction read cap.
    const walkthroughs = assets.length < ERASE_ASSET_PAGE
      ? await ctx.db.query("walkthroughs").withIndex("by_creator", (q) => q.eq("createdByUserId", args.userId)).take(ERASE_WALKTHROUGH_PAGE)
      : [];
    for (const walkthrough of walkthroughs) await ctx.db.delete(walkthrough._id);
    if (assets.length) await ctx.scheduler.runAfter(0, internal.walkthroughs.drainBlobReleases, {});
    const more = assets.length === ERASE_ASSET_PAGE || walkthroughs.length === ERASE_WALKTHROUGH_PAGE;
    if (more) await ctx.scheduler.runAfter(0, internal.walkthroughs.eraseForUser, args);
    return { erasedAssets: assets.length, erasedWalkthroughs: walkthroughs.length, done: !more };
  },
});

/** A purged move takes its walkthrough staging with it. */
export const eraseForMove = internalMutation({
  args: { moveId: v.id("moves") },
  handler: async (ctx, args) => {
    const now = Date.now();
    const walkthroughs = await ctx.db.query("walkthroughs").withIndex("by_move_created", (q) => q.eq("moveId", args.moveId)).take(ERASE_WALKTHROUGH_PAGE);
    let erasedAssets = 0;
    let erasedWalkthroughs = 0;
    let more = false;
    for (const walkthrough of walkthroughs) {
      const budget = ERASE_ASSET_PAGE - erasedAssets;
      if (budget <= 0) {
        more = true;
        break;
      }
      const assets = await ctx.db.query("walkthroughAssets")
        .withIndex("by_walkthrough_kind_number", (q) => q.eq("walkthroughId", walkthrough._id))
        .take(budget + 1);
      const batch = assets.slice(0, budget);
      for (const asset of batch) {
        if (asset.status === "staged") await enqueueBlobRelease(ctx, blobsOf(asset), now);
        await ctx.db.delete(asset._id);
      }
      erasedAssets += batch.length;
      if (assets.length > budget) {
        more = true;
        break;
      }
      await ctx.db.delete(walkthrough._id);
      erasedWalkthroughs += 1;
    }
    if (!more && walkthroughs.length === ERASE_WALKTHROUGH_PAGE) more = true;
    if (erasedAssets) await ctx.scheduler.runAfter(0, internal.walkthroughs.drainBlobReleases, {});
    if (more) await ctx.scheduler.runAfter(0, internal.walkthroughs.eraseForMove, args);
    return { erased: erasedWalkthroughs, erasedAssets, done: !more };
  },
});
