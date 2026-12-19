import { insertItemPhoto, patchItemPhoto } from "./lib/spacePhotoCount";
import { adminProofArgs, signAdminProof } from "./lib/adminProof";
import { adminForbidden, requireAdmin } from "./lib/liveAdmin";
import { requireAiUploadSession, hasVerifiedRelayTransfer, requireOrdinaryAiUploadCommit, checkAiUploadFile, uploadAuthorizationValidator, uploadBinding, type UploadAuthorization } from "./lib/aiUploadSession";
import { effectiveFileCap } from "./lib/aiUploadCaps";
import { validateAudioContainer, invalidAudioFileError, audioVideoTrackError, voiceNoteTooLongError } from "./lib/media/audio";
import { transportLimits, voiceNoteMaxSeconds } from "../shared/media-limits.mjs";
import { requirePersonConnectionManagement } from "./lib/personConnectionManagement";
import { refusalOf, personRefusal, type UploadRefusal } from "./lib/usageLimits/refusal";
import { recordLimitEvent, recordRefusalActivity, checkBatchAdmission, webFileDraftRefusal } from "./usageLimits";
import { checkFileSize, type LimitSettings } from "./lib/usageLimits/core";
import { siteDefaults } from "./lib/mediaStorage";
function fileSizeFailure(kind: string, bytes: number, site: LimitSettings | null, override: LimitSettings | null) { return checkFileSize(kind, bytes, effectiveFileCap(kind, siteDefaults, site, override)); }
import { referencedObject, claimedUploadObject } from "./storageDeletion";
import { releaseUpload, reserveUpload, commitUpload, closeUploadReservation, restoreUploadReservation, addStoredCopy, ownerFor, limitsFor, uploadPolicy } from "./usageLimits";
import { mcpCallerValidator } from "convex-mcp-gateway";
import { aiMutation, publicationArgs } from "./lib/sharedPublishing";
import { ConvexError, v, type Infer } from "convex/values";
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import {
  type ActionCtx,
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  type MutationCtx,
  type QueryCtx,
  query,
} from "./_generated/server";
import { requireAppAdmin } from "./lib/admin";
import { requireMoveForSubject } from "./lib/mcpIdentity";
import { recordAuditEvent } from "./lib/audit";
import { assertHouseholdEntitlement } from "./lib/billing";
import {
  cloudflareImageDeliveryUrl,
  selectDerivativeRef,
  type PhotoDeliveryProvider,
  type PhotoDisplayVariant,
} from "./lib/photoDelivery";
import {
  documentationProfileTypeValidator,
  estimateConfidenceValidator,
  exifHandlingStatusValidator,
  normalizeOptionalText,
  photoPrivacyLevelValidator,
  photoSourceValidator,
  photoTypeValidator,
  photoVerificationStatusValidator,
  photoVisibilityScopeValidator,
} from "./lib/moveFields";
import {
  canViewPhotoAssets,
  canDownloadOriginalPhoto,
  redactPhotoForVisibility,
} from "./lib/photoVisibility";
import {
  defaultPhotoUploadCleanupGraceMs,
  shouldCleanupExpiredUploadSession,
  uploadSessionStorageRefs,
} from "./lib/photoCleanup";
import {
  assertDerivativeUploadsAllowed,
  assertImageDerivativeUploadFileShape,
  assertImageDimensions,
  usesServerEvidenceDimensions,
  matchesNewEvidenceSignature,
  assertOriginalUploadFileShape,
  fileExtensionForMediaMimeType,
  mediaKindForMimeType,
  mediaObjectPrefix,
} from "./lib/mediaStorage";
import {
  directConvexUserContextRequiredMessage,
  requireMovePermission,
} from "./lib/permissions";

const uploadSessionTtlMs = 15 * 60 * 1000;

const derivativeRefsValidator = v.object({
  thumb: v.optional(v.string()),
  card: v.optional(v.string()),
  detail: v.optional(v.string()),
  full: v.optional(v.string()),
});

const photoWriteArgs = {
  itemId: v.optional(v.union(v.id("items"), v.null())),
  boxId: v.optional(v.union(v.id("boxes"), v.null())),
  spaceId: v.optional(v.id("moveSpaces")),
  transportResourceId: v.optional(v.id("transportResources")),
  transportZoneId: v.optional(v.id("transportZones")),
  room: v.optional(v.string()),
  claimId: v.optional(v.string()),
  documentationProfileTypes: v.optional(
    v.array(documentationProfileTypeValidator),
  ),
  originalHash: v.optional(v.string()),
  derivativeRefs: v.optional(derivativeRefsValidator),
  cloudflareImageId: v.optional(v.string()),
  caption: v.optional(v.string()),
  photoType: v.optional(photoTypeValidator),
  privacyLevel: v.optional(photoPrivacyLevelValidator),
  visibilityScope: v.optional(photoVisibilityScopeValidator),
  source: v.optional(photoSourceValidator),
  exifHandlingStatus: v.optional(exifHandlingStatusValidator),
  confidence: v.optional(estimateConfidenceValidator),
  notes: v.optional(v.string()),
  verificationStatus: v.optional(photoVerificationStatusValidator),
  aiProcessed: v.optional(v.boolean()),
  capturedAt: v.optional(v.number()),
};

const photoUpdateArgs = {
  ...photoWriteArgs,
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  mimeType: v.optional(v.string()),
  sizeBytes: v.optional(v.number()),
};

const uploadSessionIdValidator = v.id("photoUploadSessions");
const displayUrlTtlSeconds = 5 * 60;
const photoDerivativeVariantValidator = v.union(
  v.literal("thumb"),
  v.literal("card"),
  v.literal("detail"),
  v.literal("full"),
);
const photoDisplayVariantValidator = v.union(
  v.literal("thumb"),
  v.literal("card"),
  v.literal("detail"),
  v.literal("full"),
  v.literal("original"),
);
const apiPhotoActorValidator = v.object({
  uploadAuthorization: v.optional(uploadAuthorizationValidator),
  oauthCaller: v.optional(mcpCallerValidator),
  ...publicationArgs,
  apiKeyId: v.string(),
  createdByUserId: v.id("users"),
});
const maxPhotoCleanupBatchSize = 100;
const cleanupDeleteResultValidator = v.object({
  uploadSessionId: uploadSessionIdValidator,
  attemptedObjectCount: v.number(),
  deletedObjectCount: v.number(),
  error: v.optional(v.string()),
});

function requireB2Config() {
  const endpoint = process.env.B2_ENDPOINT;
  const region = process.env.B2_REGION ?? "us-west-004";
  const bucketName = process.env.B2_BUCKET_NAME;
  const applicationKeyId = process.env.B2_APPLICATION_KEY_ID;
  const applicationKey = process.env.B2_APPLICATION_KEY;

  if (!endpoint || !bucketName || !applicationKeyId || !applicationKey) {
    throw new Error("Backblaze B2 is not configured.");
  }

  return {
    endpoint,
    region,
    bucketName,
    applicationKeyId,
    applicationKey,
  };
}

// B2 can normalize a stored object's Content-Type (drop/alter parameters, remap
// an alias), so an exact string compare on finalize would reject a perfectly
// good upload. Compare only the base type (before any ";" parameters), case-
// insensitively.
function contentTypesMatch(actual: string, expected: string): boolean {
  const base = (value: string) => value.split(";")[0].trim().toLowerCase();
  return base(actual) === base(expected);
}

export function b2Client() {
  const config = requireB2Config();

  return new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: true,
    // Backblaze B2 is S3-compatible but does NOT accept the x-amz-sdk-checksum-*
    // headers that recent @aws-sdk/client-s3 versions fold into the SigV4
    // signature of a presigned PUT URL. The browser's raw XHR PUT never sends
    // those headers, so B2 rejects the upload with SignatureDoesNotMatch / 403 —
    // a blanket failure for a large share of uploads. Computing checksums only
    // WHEN_REQUIRED keeps presigned PUT URLs clean so the browser PUT verifies.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: config.applicationKeyId,
      secretAccessKey: config.applicationKey,
    },
  });
}

function cleanupStorageError(error: unknown) {
  if (error instanceof Error) {
    return error.name === "Error"
      ? "Storage object cleanup failed."
      : `Storage object cleanup failed: ${error.name}`;
  }
  return "Storage object cleanup failed.";
}

function uploadObjectKey({
  moveId,
  mimeType,
  prefix,
}: {
  moveId: string;
  mimeType: string;
  prefix?: string;
}) {
  const mediaKind = mediaKindForMimeType(mimeType);
  if (!mediaKind) {
    throw new Error("Unsupported media type.");
  }
  return `moves/${moveId}/${prefix ?? mediaObjectPrefix(mediaKind)}/${crypto.randomUUID()}.${fileExtensionForMediaMimeType(
    mimeType,
  )}`;
}

export async function assertPhotoTargets(
  ctx: Pick<QueryCtx, "db">,
  args: {
    moveId: Doc<"moves">["_id"];
    itemId?: Doc<"items">["_id"] | null;
    boxId?: Doc<"boxes">["_id"] | null;
    spaceId?: Doc<"moveSpaces">["_id"];
    transportResourceId?: Doc<"transportResources">["_id"];
    transportZoneId?: Doc<"transportZones">["_id"];
  },
) {
  if (args.itemId) {
    const item = await ctx.db.get(args.itemId);
    if (!item || item.moveId !== args.moveId || item.deletedAt) {
      throw new Error("Invalid photo item target.");
    }
  }

  if (args.boxId) {
    const box = await ctx.db.get(args.boxId);
    if (!box || box.moveId !== args.moveId || box.archivedAt) {
      throw new Error("Invalid photo box target.");
    }
  }

  if (args.spaceId) {
    const space = await ctx.db.get(args.spaceId);
    if (!space || space.moveId !== args.moveId || space.status === "archived") {
      throw new Error("Invalid photo space target.");
    }
  }

  if (args.transportResourceId) {
    const resource = await ctx.db.get(args.transportResourceId);
    if (!resource || resource.moveId !== args.moveId || resource.archivedAt) {
      throw new Error("Invalid photo transport resource target.");
    }
  }

  if (args.transportZoneId) {
    const zone = await ctx.db.get(args.transportZoneId);
    if (!zone || zone.moveId !== args.moveId || zone.archivedAt) {
      throw new Error("Invalid photo transport zone target.");
    }
  }
}

// Read-only preparation preserves stop-on-error before later sources are read;
// admission and completion still recheck targets before storing anything.
export async function assertAiRoom(ctx: QueryCtx | MutationCtx, moveId: Id<"moves">, room?: string) {
  if (!room?.trim()) return;
  const spaces = await ctx.db.query("moveSpaces").withIndex("by_move_status", q => q.eq("moveId", moveId).eq("status", "active")).collect();
  if (!spaces.some(space => [space.name, ...space.aliases].includes(room.trim()))) {
    throw new ConvexError({ code: "TARGET_NOT_FOUND", message: "Choose an active room in this move." });
  }
}

export const checkUploadTargets = internalQuery({ args: { moveId: v.id("moves"), itemId: v.optional(v.id("items")), boxId: v.optional(v.id("boxes")), spaceId: v.optional(v.id("moveSpaces")), transportResourceId: v.optional(v.id("transportResources")), transportZoneId: v.optional(v.id("transportZones")) }, handler: async (ctx, args) => { await assertPhotoTargets(ctx, args); return null; } });

async function assertMoveInHousehold(
  ctx: MutationCtx,
  args: {
    householdId: Doc<"households">["_id"];
    moveId: Doc<"moves">["_id"];
  },
) {
  const move = await ctx.db.get(args.moveId);
  if (
    !move ||
    move.householdId !== args.householdId ||
    move.status === "archived"
  ) {
    throw new Error("Move not found.");
  }
}

function redactPhotos(
  photos: Doc<"itemPhotos">[],
  visibility: Parameters<typeof redactPhotoForVisibility>[1],
) {
  return photos
    .filter((photo) => !photo.archivedAt)
    .map((photo) => redactPhotoForVisibility(photo, visibility));
}

export const listForMove = query({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    verificationStatus: v.optional(photoVerificationStatusValidator),
    privacyLevel: v.optional(photoPrivacyLevelValidator),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const policy = await requireMovePermission(
      ctx,
      args.householdId,
      args.moveId,
      "inventory:read",
    );
    const limit = Math.min(Math.max(args.limit ?? 100, 1), 250);
    const photos = await ctx.db
      .query("itemPhotos")
      .withIndex("by_move_created", (q) => q.eq("moveId", args.moveId))
      .order("desc")
      .take(limit);

    return redactPhotos(
      photos
        .filter((photo) =>
          args.verificationStatus
            ? photo.verificationStatus === args.verificationStatus
            : true,
        )
        .filter((photo) =>
          args.privacyLevel ? photo.privacyLevel === args.privacyLevel : true,
        ),
      policy.visibility,
    );
  },
});

export const listForItem = query({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    itemId: v.id("items"),
  },
  handler: async (ctx, args) => {
    const policy = await requireMovePermission(
      ctx,
      args.householdId,
      args.moveId,
      "inventory:read",
    );
    const photos = await ctx.db
      .query("itemPhotos")
      .withIndex("by_item_created", (q) => q.eq("itemId", args.itemId))
      .order("desc")
      .collect();

    return redactPhotos(
      photos.filter((photo) => photo.moveId === args.moveId),
      policy.visibility,
    );
  },
});

export const listForBox = query({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    boxId: v.id("boxes"),
  },
  handler: async (ctx, args) => {
    const policy = await requireMovePermission(
      ctx,
      args.householdId,
      args.moveId,
      "inventory:read",
    );
    const photos = await ctx.db
      .query("itemPhotos")
      .withIndex("by_box_created", (q) => q.eq("boxId", args.boxId))
      .order("desc")
      .collect();

    return redactPhotos(
      photos.filter((photo) => photo.moveId === args.moveId),
      policy.visibility,
    );
  },
});

const recordPhotoTarget = v.union(v.id("items"), v.id("boxes"));

async function* visibleRecordPhotos(
  ctx: QueryCtx,
  scope: { householdId: Id<"households">; moveId: Id<"moves"> },
  targetId: Id<"items"> | Id<"boxes">,
  visibility: { sensitivePhotos: boolean },
) {
  const target = await ctx.db.get(targetId);
  if (!target || target.householdId !== scope.householdId ||
      target.moveId !== scope.moveId || target.status === "archived" ||
      ("archivedAt" in target && target.archivedAt) ||
      ("deletedAt" in target && target.deletedAt)) return;

  const itemId = ctx.db.normalizeId("items", targetId);
  const boxId = ctx.db.normalizeId("boxes", targetId);
  const photos = ctx.db.query("itemPhotos");
  const indexed = itemId
    ? photos.withIndex("by_item_created", (q) => q.eq("itemId", itemId))
    : boxId && photos.withIndex("by_box_created", (q) => q.eq("boxId", boxId));
  if (!indexed) return;

  // The indexes scope visits to the target, but hidden, archived, or non-image
  // history still counts toward Convex's read limits. A cutoff here could hide
  // an eligible older cover or silently truncate the gallery.
  for await (const photo of indexed.order("desc")) {
    const matchesTarget = itemId ? photo.itemId === itemId : photo.boxId === boxId;
    const isImage = (photo.mediaKind ?? mediaKindForMimeType(photo.mimeType) ?? "image") === "image";
    if (matchesTarget && isImage && isVisibleDeliveryPhoto(photo, scope, visibility)) yield photo;
  }
}

export const listRecordCovers = query({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    targetIds: v.array(recordPhotoTarget),
  },
  handler: async (ctx, args) => {
    const { visibility } = await requireMovePermission(ctx, args.householdId, args.moveId, "inventory:read");
    if (args.targetIds.length > thumbnailBatchLimit) throw new ConvexError("Too many photo targets.");
    const targetIds = [...new Set(args.targetIds)];
    const covers = await Promise.all(targetIds.map(async (targetId) => {
      // Stop at the first eligible image. Hidden or archived history on this
      // target can still require multiple index reads.
      for await (const { _id, updatedAt, derivativeRefs } of visibleRecordPhotos(ctx, args, targetId, visibility)) {
        return { targetId, _id, updatedAt, derivativeRefs };
      }
    }));
    return covers.filter((cover) => cover !== undefined);
  },
});

export const listRecordGallery = query({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    targetId: recordPhotoTarget,
  },
  handler: async (ctx, args) => {
    const { visibility } = await requireMovePermission(ctx, args.householdId, args.moveId, "inventory:read");
    const ids: Id<"itemPhotos">[] = [];
    for await (const photo of visibleRecordPhotos(ctx, args, args.targetId, visibility)) ids.push(photo._id);
    return ids;
  },
});

export const listReviewQueue = query({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const policy = await requireMovePermission(
      ctx,
      args.householdId,
      args.moveId,
      "inventory:read",
    );
    const limit = Math.min(Math.max(args.limit ?? 50, 1), 100);
    const photos = await ctx.db
      .query("itemPhotos")
      .withIndex("by_move_verification", (q) =>
        q.eq("moveId", args.moveId).eq("verificationStatus", "needsReview"),
      )
      .take(limit);

    return redactPhotos(photos, policy.visibility);
  },
});

export const evidenceSummary = query({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
  },
  handler: async (ctx, args) => {
    await requireMovePermission(
      ctx,
      args.householdId,
      args.moveId,
      "inventory:read",
    );
    const [photos, items] = await Promise.all([
      ctx.db
        .query("itemPhotos")
        .withIndex("by_move_created", (q) => q.eq("moveId", args.moveId))
        .collect(),
      ctx.db
        .query("items")
        .withIndex("by_move_updated", (q) => q.eq("moveId", args.moveId))
        .collect(),
    ]);
    const activePhotos = photos.filter((photo) => !photo.archivedAt);
    const itemPhotoCounts = activePhotos.reduce<Record<string, number>>(
      (counts, photo) => {
        if (photo.itemId) {
          counts[photo.itemId] = (counts[photo.itemId] ?? 0) + 1;
        }
        return counts;
      },
      {},
    );
    const activeItems = items.filter((item) => !item.deletedAt);
    const evidenceGaps = activeItems
      .filter(
        (item) =>
          (item.highValue ||
            item.requiresPersonalTransport ||
            item.planningDefaultKeys.includes("highValue") ||
            item.planningDefaultKeys.includes("sensitive") ||
            item.planningDefaultKeys.includes("irreplaceable")) &&
          !itemPhotoCounts[item._id],
      )
      .slice(0, 12)
      .map((item) => ({
        itemId: item._id,
        name: item.name,
        room: item.room,
        highValue: item.highValue,
        requiresPersonalTransport: item.requiresPersonalTransport,
        planningDefaultKeys: item.planningDefaultKeys,
      }));

    return {
      photoCount: activePhotos.length,
      unassignedCount: activePhotos.filter(
        (photo) => !photo.itemId && !photo.boxId && !photo.room,
      ).length,
      needsReviewCount: activePhotos.filter(
        (photo) => photo.verificationStatus === "needsReview",
      ).length,
      sensitiveCount: activePhotos.filter(
        (photo) => photo.privacyLevel !== "normal",
      ).length,
      pendingDerivativeCount: activePhotos.filter(
        (photo) => photo.derivativeStatus === "pending",
      ).length,
      failedDerivativeCount: activePhotos.filter(
        (photo) => photo.derivativeStatus === "failed",
      ).length,
      highValueItemCount: activeItems.filter((item) => item.highValue).length,
      highValueWithoutPhotoCount: evidenceGaps.length,
      evidenceGaps,
    };
  },
});

// Validator + type for the optional API-key actor that lets the REST/API-key
// and OAuth-MCP paths upload without ctx.auth (they authorize before calling in
// and pass createdByUserId). When omitted, the internal upload functions run the
// usual ctx.auth permission check.
type ApiPhotoActor = {
  uploadAuthorization?: UploadAuthorization;
  oauthCaller?: { subject: string; claims?: Record<string, unknown> };
  acknowledgeContactDetails?: { emails: number; phones: number; addresses: number };
  restorePrivately?: boolean;
  apiKeyId: string;
  createdByUserId: Doc<"users">["_id"];
};

const initUploadArgs = {
  audioKind: v.optional(v.union(v.literal("audio"), v.literal("voicenote"))),
  operationId: v.optional(v.string()),
  householdId: v.id("households"),
  moveId: v.id("moves"),
  itemId: v.optional(v.id("items")),
  boxId: v.optional(v.id("boxes")),
  spaceId: v.optional(v.id("moveSpaces")),
  transportResourceId: v.optional(v.id("transportResources")),
  transportZoneId: v.optional(v.id("transportZones")),
  room: v.optional(v.string()),
  mimeType: v.string(),
  sizeBytes: v.number(),
  derivatives: v.optional(
    v.array(
      v.object({
        variant: photoDerivativeVariantValidator,
        mimeType: v.string(),
        sizeBytes: v.number(),
        width: v.number(),
        height: v.number(),
      }),
    ),
  ),
};

type InitUploadArgs = {
  audioKind?: "audio" | "voicenote";
  operationId?: string;
  householdId: Doc<"households">["_id"];
  moveId: Doc<"moves">["_id"];
  itemId?: Doc<"items">["_id"];
  boxId?: Doc<"boxes">["_id"];
  spaceId?: Doc<"moveSpaces">["_id"];
  transportResourceId?: Doc<"transportResources">["_id"];
  transportZoneId?: Doc<"transportZones">["_id"];
  room?: string;
  mimeType: string;
  sizeBytes: number;
  derivatives?: Array<{
    variant: "thumb" | "card" | "detail" | "full";
    mimeType: string;
    sizeBytes: number;
    width: number;
    height: number;
  }>;
};

type InitUploadResult = {
  uploadLimits?: Awaited<ReturnType<typeof import("./usageLimits").uploadPolicy>>;
  refusal?: UploadRefusal;
  alreadyUploaded?: boolean;
  replayedPhotoId?: string;
  uploadSessionId: string;
  uploadUrl: string;
  method: "PUT";
  headers: { "Content-Type": string };
  derivativeUploads: Array<{
    variant: "thumb" | "card" | "detail" | "full";
    uploadUrl: string;
    method: "PUT";
    headers: { "Content-Type": string };
  }>;
  expiresAt: number;
  storage?: Awaited<ReturnType<typeof import("./usageLimits").summaryFor>>;
};

// Extracted body of initUpload. When `apiActor` is undefined this behaves
// EXACTLY as the public action did (ctx.auth permission path); when provided it
// forwards the actor into createUploadSession so callers that authorize outside
// ctx.auth (REST API key, OAuth MCP bridge) can upload.
async function runInitUpload(
  ctx: ActionCtx,
  args: InitUploadArgs,
  apiActor?: ApiPhotoActor,
): Promise<InitUploadResult> {
  {
    const original = assertOriginalUploadFileShape(args, Number.MAX_SAFE_INTEGER);
    if (usesServerEvidenceDimensions(original.mimeType) && args.derivatives?.length) {
      throw new ConvexError("The server prepares renditions for HEIC, HEIF and PDF originals.");
    }
    const normalizedDerivatives = (args.derivatives ?? []).map((derivative) => {
      const normalized = assertImageDerivativeUploadFileShape({
        mimeType: derivative.mimeType,
        sizeBytes: derivative.sizeBytes,
      }, Number.MAX_SAFE_INTEGER);
      return {
        ...derivative,
        mimeType: normalized.mimeType,
      };
    });
    assertDerivativeUploadsAllowed(
      original.mediaKind,
      normalizedDerivatives.length,
    );

    const config = requireB2Config();
    let objectKey = uploadObjectKey({
      moveId: args.moveId,
      mimeType: original.mimeType,
    });
    let derivativeUploads =
      normalizedDerivatives.map((derivative) => ({
        ...derivative,
        storageKey: uploadObjectKey({
          moveId: args.moveId,
          mimeType: derivative.mimeType,
          prefix: "photo-derivatives",
        }),
        bucket: config.bucketName,
      })) ?? [];
    const expiresAt = Date.now() + uploadSessionTtlMs;
    const begun = await ctx.runMutation(
      internal.photos.tryCreateUploadSession,
      {
        audioKind: args.audioKind,
        operationId: args.operationId,
        householdId: args.householdId,
        moveId: args.moveId,
        itemId: args.itemId,
        boxId: args.boxId,
        spaceId: args.spaceId,
        transportResourceId: args.transportResourceId,
        transportZoneId: args.transportZoneId,
        room: args.room,
        originalStorageKey: objectKey,
        originalBucket: config.bucketName,
        mediaKind: original.mediaKind,
        expectedMimeType: original.mimeType,
        expectedSizeBytes: original.sizeBytes,
        derivativeUploads: derivativeUploads.map((derivative) => ({
          variant: derivative.variant,
          storageKey: derivative.storageKey,
          bucket: derivative.bucket,
          expectedMimeType: derivative.mimeType,
          expectedSizeBytes: derivative.sizeBytes,
          width: derivative.width,
          height: derivative.height,
        })),
        expiresAt,
        apiActor,
      },
    );

    if (begun.refusal) throw new ConvexError(begun.refusal);
    const uploadSessionId = begun.uploadSessionId!;
    const persisted = await ctx.runQuery(internal.photos.getUploadSession, { householdId: args.householdId, moveId: args.moveId, uploadSessionId, apiActor });
    if (persisted.completedPhotoId) return { uploadSessionId, alreadyUploaded: true, replayedPhotoId: persisted.completedPhotoId, uploadUrl: "", method: "PUT", headers: { "Content-Type": original.mimeType }, derivativeUploads: [], expiresAt, storage: await ctx.runQuery(internal.usageLimits.summaryInternal, { householdId: args.householdId }) };
    let alreadyUploaded = false;
    try {
      const head = await b2Client().send(new HeadObjectCommand({ Bucket: persisted.originalBucket, Key: persisted.originalStorageKey }));
      alreadyUploaded = head.ContentLength === persisted.expectedSizeBytes && (!head.ContentType || contentTypesMatch(head.ContentType, persisted.expectedMimeType));
      if (!alreadyUploaded) throw new ConvexError("An earlier upload at this operation id has different bytes. Retry with a new operationId.");
    } catch (error) { if (!["NotFound", "NoSuchKey"].includes((error as { name?: string }).name ?? "")) throw error; }
    objectKey = persisted.originalStorageKey;
    derivativeUploads = (persisted.derivativeUploads ?? []).map(d => ({ variant: d.variant, storageKey: d.storageKey, bucket: d.bucket, mimeType: d.expectedMimeType, sizeBytes: d.expectedSizeBytes, width: d.width, height: d.height }));
    const uploadUrl = await getSignedUrl(
      b2Client(),
      new PutObjectCommand({
        Bucket: config.bucketName,
        Key: objectKey,
        ContentType: original.mimeType,
        ContentLength: original.sizeBytes,
      }),
      { expiresIn: Math.floor(uploadSessionTtlMs / 1000), signingDate: new Date(expiresAt - uploadSessionTtlMs) },
    );
    const signedDerivativeUploads = await Promise.all(
      derivativeUploads.map(async (derivative) => ({
        variant: derivative.variant,
        uploadUrl: await getSignedUrl(
          b2Client(),
          new PutObjectCommand({
            Bucket: config.bucketName,
            Key: derivative.storageKey,
            ContentType: derivative.mimeType,
            ContentLength: derivative.sizeBytes,
          }),
          { expiresIn: Math.floor(uploadSessionTtlMs / 1000), signingDate: new Date(expiresAt - uploadSessionTtlMs) },
        ),
        method: "PUT" as const,
        headers: { "Content-Type": derivative.mimeType },
      })),
    );

    return {
      alreadyUploaded,
      uploadLimits: await ctx.runQuery(internal.usageLimits.policyInternal, { householdId: args.householdId }),
      storage: await ctx.runQuery(internal.usageLimits.summaryInternal, { householdId: args.householdId }),
      uploadSessionId,
      uploadUrl,
      method: "PUT",
      headers: { "Content-Type": original.mimeType },
      derivativeUploads: signedDerivativeUploads,
      expiresAt,
    };
  }
}

/** Admission for an unsent website attachment draft. Saved media is separate. */
export const checkWebFileDraft = query({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    fileCount: v.number(),
    singlePhoto: v.optional(v.boolean()),
  },
  handler: async (ctx, { householdId, moveId, fileCount, singlePhoto }) => {
    await requirePersonConnectionManagement(ctx);
    await requireMovePermission(ctx, householdId, moveId, "inventory:edit");
    return webFileDraftRefusal(ctx, householdId, fileCount, singlePhoto);
  },
});

export const uploadImageCap = query({
  args: { householdId: v.id("households"), moveId: v.id("moves") },
  handler: async (ctx, { householdId, moveId }) => {
    await requireMovePermission(ctx, householdId, moveId, "inventory:read");
    const { maxFileBytes } = await uploadPolicy(ctx, householdId);
    return maxFileBytes.image;
  },
});

export const initUpload = action({
  args: initUploadArgs,
  handler: async (ctx, args): Promise<InitUploadResult> => {
    await requirePersonConnectionManagement(ctx);
    try { return await runInitUpload(ctx, args); } catch (error) { const refusal = refusalOf(error); if (refusal) personRefusal(refusal); throw error; }
  },
});

// Internal-only bridge entry point for callers that authorize OUTSIDE ctx.auth
// (REST API key, OAuth MCP gateway). NOT client-callable: the apiActor path skips
// the permission check, so a client must never be able to supply createdByUserId.
export const initUploadForActor = internalAction({
  args: {
    ...initUploadArgs,
    apiActor: apiPhotoActorValidator,
  },
  handler: async (ctx, args): Promise<InitUploadResult> => {
    try { return await runInitUpload(ctx, args, args.apiActor); } catch (error) { const refusal = refusalOf(error); if (!refusal) throw error; return { refusal, uploadSessionId: "", uploadUrl: "", method: "PUT", headers: { "Content-Type": args.mimeType }, derivativeUploads: [], expiresAt: 0 }; }
  },
});

const finalizeUploadArgs = {
  householdId: v.id("households"),
  moveId: v.id("moves"),
  uploadSessionId: uploadSessionIdValidator,
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  originalHash: v.optional(v.string()),
  caption: v.optional(v.string()),
  photoType: v.optional(photoTypeValidator),
  privacyLevel: v.optional(photoPrivacyLevelValidator),
  visibilityScope: v.optional(photoVisibilityScopeValidator),
  source: v.optional(photoSourceValidator),
  exifHandlingStatus: v.optional(exifHandlingStatusValidator),
  confidence: v.optional(estimateConfidenceValidator),
  notes: v.optional(v.string()),
  verificationStatus: v.optional(photoVerificationStatusValidator),
  capturedAt: v.optional(v.number()),
};

type FinalizeUploadArgs = {
  householdId: Doc<"households">["_id"];
  moveId: Doc<"moves">["_id"];
  uploadSessionId: Doc<"photoUploadSessions">["_id"];
  width?: number;
  height?: number;
  originalHash?: string;
  uploadTransport?: string;
  uploadClient?: string;
  caption?: string;
  photoType?: Doc<"itemPhotos">["photoType"];
  privacyLevel?: Doc<"itemPhotos">["privacyLevel"];
  visibilityScope?: Doc<"itemPhotos">["visibilityScope"];
  source?: Doc<"itemPhotos">["source"];
  exifHandlingStatus?: Doc<"itemPhotos">["exifHandlingStatus"];
  confidence?: Doc<"itemPhotos">["confidence"];
  notes?: string;
  verificationStatus?: Doc<"itemPhotos">["verificationStatus"];
  capturedAt?: number;
};

type FinalizeUploadResult = {
  uploadLimits?: Awaited<ReturnType<typeof import("./usageLimits").uploadPolicy>>;
  refusal?: UploadRefusal;
  photoId: string;
  derivativeStatus?: "pending" | "ready" | "failed";
  derivativeError?: string;
  derivativeNote: string;
  width?: number;
  height?: number;
  storage?: Awaited<ReturnType<typeof import("./usageLimits").summaryFor>>;
};

// Extracted body of finalizeUpload. When `apiActor` is undefined this behaves
// EXACTLY as the public action did (ctx.auth permission path); when provided it
// forwards the actor into every internal call that accepts it.
async function runFinalizeUpload(
  ctx: ActionCtx,
  args: FinalizeUploadArgs,
  apiActor?: ApiPhotoActor,
): Promise<FinalizeUploadResult> {
  {
    const config = requireB2Config();
    const session = await ctx.runQuery(internal.photos.getUploadSession, {
      householdId: args.householdId,
      moveId: args.moveId,
      uploadSessionId: args.uploadSessionId,
      apiActor,
    });

    if (session.completedPhotoId) return { photoId: session.completedPhotoId, ...session.completedPhoto, derivativeNote: derivativeNoteForStatus(session.completedPhoto?.derivativeStatus), storage: await ctx.runQuery(internal.usageLimits.summaryInternal, { householdId: args.householdId }) };
    await ctx.runMutation(internal.photos.startFinalize, { householdId: args.householdId, moveId: args.moveId, uploadSessionId: args.uploadSessionId, apiActor });
    try {
      const head = await b2Client().send(
        new HeadObjectCommand({
          Bucket: config.bucketName,
          Key: session.originalStorageKey,
        }),
      );
      if (head.ContentLength !== session.expectedSizeBytes) {
        throw new Error("Uploaded object size does not match the session.");
      }
      if (
        head.ContentType &&
        !contentTypesMatch(head.ContentType, session.expectedMimeType)
      ) {
        throw new Error("Uploaded object type does not match the session.");
      }
      if (usesServerEvidenceDimensions(session.expectedMimeType)) {
        const prefix = await b2Client().send(new GetObjectCommand({
          Bucket: session.originalBucket, Key: session.originalStorageKey, VersionId: head.VersionId,
          IfMatch: head.ETag, Range: `bytes=0-${Math.min(session.expectedSizeBytes, 512) - 1}`,
        }));
        if (!prefix.Body || !matchesNewEvidenceSignature(await prefix.Body.transformToByteArray(), session.expectedMimeType)) {
          throw new Error("The original does not match its declared type.");
        }
      }
      if (session.mediaKind === "audio") {
        const version = head.VersionId;
        if (!version) throw new ConvexError("The audio storage version is not available yet. Try again.");
        const result = await validateAudioContainer({ size: session.expectedSizeBytes, async read(offset, length) {
          const part = await b2Client().send(new GetObjectCommand({ Bucket: session.originalBucket ?? config.bucketName, Key: session.originalStorageKey, VersionId: version, IfMatch: head.ETag, Range: `bytes=${offset}-${offset + length - 1}` }));
          if (part.ContentLength !== length) throw new Error("Invalid audio range response.");
          return (await part.Body!.transformToByteArray());
        } }, session.expectedMimeType);
        const audience = apiActor ? "ai" : "person";
        let refusal: { code: "AUDIO_TOO_LONG" | "INVALID_AUDIO_CONTAINER" | "AUDIO_HAS_VIDEO"; message: string } | null = !result.valid ? (result.reason === "video-track" ? audioVideoTrackError(audience) : invalidAudioFileError(audience)) : null;
        const policy = await ctx.runQuery(internal.photos.audioDurationPolicy, { householdId: args.householdId });
        if (result.valid && session.audioKind === "voicenote" && result.durationSeconds !== null && result.durationSeconds > policy) refusal = voiceNoteTooLongError(result.durationSeconds, policy, audience);
        if (refusal) {
          await ctx.runMutation(internal.photos.markUploadSessionFailed, { householdId: args.householdId, moveId: args.moveId, uploadSessionId: args.uploadSessionId, apiActor, code: refusal.code, reason: refusal.message });
          throw new ConvexError(refusal);
        }
        await ctx.runMutation(internal.photos.markAudioValidated, { uploadSessionId: args.uploadSessionId, versionId: version, uploadAuthorization: apiActor?.uploadAuthorization, durationSeconds: result.valid ? result.durationSeconds ?? undefined : undefined });
      }
      for (const derivative of session.derivativeUploads ?? []) {
        const derivativeHead = await b2Client().send(
          new HeadObjectCommand({
            Bucket: derivative.bucket,
            Key: derivative.storageKey,
          }),
        );
        if (derivativeHead.ContentLength !== derivative.expectedSizeBytes) {
          throw new Error(
            "Uploaded derivative size does not match the session.",
          );
        }
        if (
          derivativeHead.ContentType &&
          !contentTypesMatch(
            derivativeHead.ContentType,
            derivative.expectedMimeType,
          )
        ) {
          throw new Error(
            "Uploaded derivative type does not match the session.",
          );
        }
      }
    } catch (error) {
      if (refusalOf(error)) throw error;
      if (!(error instanceof Error) || !/does not match|unsupported|invalid/i.test(error.message)) throw error;
      await ctx.runMutation(internal.photos.markUploadSessionFailed, {
        reason: error instanceof Error ? error.message : "Invalid upload.",
        code: "UPLOAD_VALIDATION_FAILED",
        householdId: args.householdId,
        moveId: args.moveId,
        uploadSessionId: args.uploadSessionId,
        apiActor,
      });
      throw error;
    }

    const finished = await ctx.runMutation(internal.photos.tryCompleteUploadSession, {
      householdId: args.householdId,
      moveId: args.moveId,
      uploadSessionId: args.uploadSessionId,
      width: args.width,
      height: args.height,
      originalHash: args.originalHash,
      uploadTransport: args.uploadTransport,
      uploadClient: args.uploadClient,
      caption: args.caption,
      photoType: args.photoType,
      privacyLevel: args.privacyLevel,
      visibilityScope: args.visibilityScope,
      source: args.source,
      exifHandlingStatus: args.exifHandlingStatus,
      confidence: args.confidence,
      notes: args.notes,
      verificationStatus: args.verificationStatus,
      capturedAt: args.capturedAt,
      apiActor,
    });

    if (finished.refusal) throw new ConvexError(finished.refusal);
    const photoId = finished.photoId!;
    let derivativeStatus = imageDerivativeStatusForSession(session);
    let derivativeError: string | undefined;
    let { width, height } = args;
    if (shouldGenerateServerDerivatives(session)) {
      try {
        const generated = await ctx.runAction(
          internal.imageDerivatives.generateFromOriginal,
          {
            bucketName: session.originalBucket ?? config.bucketName,
            moveId: args.moveId,
            originalStorageKey: session.originalStorageKey,
            mimeType: session.expectedMimeType,
            photoId,
          },
        );
        await ctx.runMutation(internal.photos.markGeneratedDerivativesReady, {
          householdId: args.householdId,
          moveId: args.moveId,
          photoId,
          ...generated,
          apiActor,
        });
        derivativeStatus = "ready";
        width = generated.width ?? width;
        height = generated.height ?? height;
      } catch (error) {
        derivativeStatus = "failed";
        derivativeError = derivativeProcessingError(error);
        await ctx.runMutation(internal.photos.markGeneratedDerivativesFailed, {
          householdId: args.householdId,
          moveId: args.moveId,
          photoId,
          derivativeError,
          apiActor,
        }).catch(() => { /* The accepted original and durable copy intents remain counted. */ });
      }
    }

    return {
      storage: await ctx.runQuery(internal.usageLimits.summaryInternal, { householdId: args.householdId }),
      uploadLimits: await ctx.runQuery(internal.usageLimits.policyInternal, { householdId: args.householdId }),
      photoId,
      derivativeStatus,
      derivativeError,
      width, height,
      derivativeNote: derivativeNoteForStatus(derivativeStatus),
    };
  }
}

export const finalizeUpload = action({
  args: finalizeUploadArgs,
  handler: async (ctx, args): Promise<FinalizeUploadResult> => {
    await requirePersonConnectionManagement(ctx);
    try { return await runFinalizeUpload(ctx, args); } catch (error) { const refusal = refusalOf(error); if (refusal) personRefusal(refusal); throw error; }
  },
});

// Internal-only bridge entry point — see initUploadForActor for the security
// rationale (apiActor path skips the permission check; must not be client-callable).
export const finalizeUploadForActor = internalAction({
  args: {
    ...finalizeUploadArgs,
    uploadTransport: v.optional(v.string()),
    uploadClient: v.optional(v.string()),
    apiActor: apiPhotoActorValidator,
  },
  handler: async (ctx, args): Promise<FinalizeUploadResult> => {
    try { return await runFinalizeUpload(ctx, args, args.apiActor); } catch (error) { const refusal = refusalOf(error); if (!refusal) throw error; return { refusal, photoId: "", derivativeNote: "" }; }
  },
});

function imageDerivativeStatusForSession(session: {
  expectedMimeType: string;
  mediaKind?: string;
  derivativeUploads?: unknown[];
}): "pending" | "ready" | "failed" | undefined {
  const mediaKind =
    session.mediaKind ?? mediaKindForMimeType(session.expectedMimeType);
  if (mediaKind !== "image") return undefined;
  return Array.isArray(session.derivativeUploads) &&
    session.derivativeUploads.length > 0
    ? "ready"
    : "pending";
}

function shouldGenerateServerDerivatives(session: {
  expectedMimeType: string;
  mediaKind?: string;
  derivativeUploads?: unknown[];
}) {
  const mediaKind =
    session.mediaKind ?? mediaKindForMimeType(session.expectedMimeType);
  return (
    mediaKind === "image" &&
    (!Array.isArray(session.derivativeUploads) ||
      session.derivativeUploads.length === 0)
  );
}

function derivativeProcessingError(error: unknown) {
  if (error instanceof ConvexError && typeof error.data === "string") return error.data;
  if (error instanceof Error && error.message) {
    return `Server derivative processing failed: ${error.message}`;
  }
  return "Server derivative processing failed.";
}

function derivativeNoteForStatus(
  status: "pending" | "ready" | "failed" | undefined,
) {
  switch (status) {
    case "ready":
      return "Original evidence was uploaded and Assist With Moving created web-ready image derivatives for display and AI review.";
    case "pending":
      return "Original evidence was uploaded and web-ready image derivatives are pending.";
    case "failed":
      return "Original evidence was uploaded, but server-side derivative processing failed. The photo record remains available for review and retry.";
    default:
      return "Original evidence was uploaded.";
  }
}

// Build the short-lived display URL for an ALREADY-AUTHORIZED photo (Cloudflare
// Images if configured, else a signed B2 URL). Shared by getDisplayUrl (web,
// ctx.auth) and getDisplayUrlForSubject (MCP gateway, subject bridge) so the
// two URL paths never drift.
async function buildDisplayUrlResult(
  photo: Doc<"itemPhotos">,
  variant: PhotoDisplayVariant,
): Promise<{
  url: string;
  expiresAt: number;
  requestedVariant: PhotoDisplayVariant;
  servedVariant: PhotoDisplayVariant;
  deliveryProvider: PhotoDeliveryProvider;
  derivativeStatus?: "pending" | "ready" | "failed";
  width?: number;
  height?: number;
  mimeType: string;
}> {
  const mediaKind =
    photo.mediaKind ?? mediaKindForMimeType(photo.mimeType) ?? "image";
  if (mediaKind !== "image") {
    throw new ConvexError(
      "Display derivatives are only available for image evidence.",
    );
  }

  const selected =
    variant === "original"
      ? null
      : selectDerivativeRef(photo.derivativeRefs, variant);

  if (variant === "original") {
    throw new ConvexError("Use the audited original download action.");
  }

  // The requested size hasn't been generated yet (derivativeStatus pending) or
  // its generation failed — there's simply no displayable variant to serve. Use
  // ConvexError (an EXPECTED application error) rather than a plain throw, so it
  // reaches the client's graceful placeholder path instead of being logged as an
  // opaque "Server Error" on every still-processing photo.
  if (!selected) {
    throw new ConvexError(
      `Photo variant "${variant}" is not available yet (derivative ${photo.derivativeStatus ?? "missing"}).`,
    );
  }

  const cloudflareUrl = cloudflareImageDeliveryUrl({
    accountHash: process.env.CLOUDFLARE_IMAGES_ACCOUNT_HASH,
    deliveryBaseUrl: process.env.CLOUDFLARE_IMAGE_DELIVERY_URL,
    deliveryDomain: process.env.CLOUDFLARE_IMAGE_DELIVERY_DOMAIN,
    imageId: photo.cloudflareImageId,
    variant: selected.variant,
  });
  if (cloudflareUrl) {
    return {
      url: cloudflareUrl,
      expiresAt: Date.now() + displayUrlTtlSeconds * 1000,
      requestedVariant: variant,
      servedVariant: selected.variant,
      deliveryProvider: "cloudflareImages",
      derivativeStatus: photo.derivativeStatus,
      width: photo.width,
      height: photo.height,
      mimeType: photo.mimeType,
    };
  }

  const config = requireB2Config();
  const url = await getSignedUrl(
    b2Client(),
    new GetObjectCommand({
      Bucket: config.bucketName,
      Key: selected.ref,
    }),
    { expiresIn: displayUrlTtlSeconds },
  );

  return {
    url,
    expiresAt: Date.now() + displayUrlTtlSeconds * 1000,
    requestedVariant: variant,
    servedVariant: selected.variant,
    deliveryProvider: "b2SignedUrl",
    derivativeStatus: photo.derivativeStatus,
    width: photo.width,
    height: photo.height,
    mimeType: photo.mimeType,
  };
}

export const getDisplayUrl = action({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    photoId: v.id("itemPhotos"),
    variant: photoDisplayVariantValidator,
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    url: string;
    expiresAt: number;
    requestedVariant: PhotoDisplayVariant;
    servedVariant: PhotoDisplayVariant;
    deliveryProvider: PhotoDeliveryProvider;
    derivativeStatus?: "pending" | "ready" | "failed";
    width?: number;
    height?: number;
    mimeType: string;
  }> => {
    const { photo } = await ctx.runQuery(internal.photos.getPhotoForDelivery, {
      householdId: args.householdId,
      moveId: args.moveId,
      photoId: args.photoId,
    });
    return buildDisplayUrlResult(photo, args.variant);
  },
});

const thumbnailBatchLimit = 25; // The largest inventory browse page.

function checkThumbnailBatchSize(photoIds: readonly Id<"itemPhotos">[]) {
  if (photoIds.length > thumbnailBatchLimit) {
    throw new ConvexError("Too many thumbnails requested.");
  }
}

export const getThumbnailUrls = action({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    photoIds: v.array(v.id("itemPhotos")),
    variant: v.optional(v.literal("card")),
  },
  handler: async (ctx, args): Promise<Array<{
    photoId: Id<"itemPhotos">;
    url: string;
    expiresAt: number;
  }>> => {
    checkThumbnailBatchSize(args.photoIds);
    if (!args.photoIds.length) return [];
    const { variant, ...scope } = args;
    const photos = await ctx.runQuery(internal.photos.getPhotosForThumbnailDelivery, scope);
    const results = await Promise.allSettled(photos.map(async (photo) => {
      const { url, expiresAt } = await buildDisplayUrlResult(photo, variant ?? "thumb");
      return { photoId: photo._id, url, expiresAt };
    }));
    return results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
  },
});

function isVisibleDeliveryPhoto(
  photo: Doc<"itemPhotos"> | null,
  args: { householdId: Id<"households">; moveId: Id<"moves"> },
  visibility: { sensitivePhotos: boolean },
): photo is Doc<"itemPhotos"> {
  return photo !== null &&
    photo.householdId === args.householdId &&
    photo.moveId === args.moveId &&
    !photo.archivedAt &&
    canViewPhotoAssets(photo, visibility);
}

async function requireVisibleDeliveryPhoto(
  ctx: QueryCtx,
  args: { householdId: Id<"households">; moveId: Id<"moves">; photoId: Id<"itemPhotos"> },
  visibility: { sensitivePhotos: boolean },
) {
  const photo = await ctx.db.get(args.photoId);
  if (!isVisibleDeliveryPhoto(photo, args, visibility)) {
    throw new ConvexError("Photo not found.");
  }
  return { photo, visibility };
}

// Bridge-authed variants of the delivery query + display-url action for the
// OAuth MCP gateway: ctx.auth is null inside a gateway tool, so these authorize
// from the injected caller subject (requireMoveForSubject) instead of the web
// session. Internal-only — never client-callable. Same URL output as above.
export const getPhotoForDeliveryForSubject = internalQuery({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    photoId: v.id("itemPhotos"),
    subject: v.string(),
  },
  handler: async (ctx, args) => {
    const policy = await requireMoveForSubject(
      ctx,
      args.subject,
      args.householdId,
      args.moveId,
      "inventory:read",
    );
    return requireVisibleDeliveryPhoto(ctx, args, policy.visibility);
  },
});

export const getDisplayUrlForSubject = internalAction({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    photoId: v.id("itemPhotos"),
    variant: photoDisplayVariantValidator,
    subject: v.string(),
    exactThumb: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    url: string;
    expiresAt: number;
    requestedVariant: PhotoDisplayVariant;
    servedVariant: PhotoDisplayVariant;
    deliveryProvider: PhotoDeliveryProvider;
    derivativeStatus?: "pending" | "ready" | "failed";
    width?: number;
    height?: number;
    mimeType: string;
  }> => {
    const { photo } = await ctx.runQuery(
      internal.photos.getPhotoForDeliveryForSubject,
      {
        householdId: args.householdId,
        moveId: args.moveId,
        photoId: args.photoId,
        subject: args.subject,
      },
    );
    if (args.exactThumb && (args.variant !== "thumb" || !photo.derivativeRefs.thumb ||
        photo.derivativeRefs.thumb === photo.originalStorageKey)) throw new ConvexError("Thumbnail unavailable.");
    return buildDisplayUrlResult(photo, args.variant);
  },
});

// REST API (api-key actor) variant. The REST action passes the effective move
// visibility from authenticateAction. Internal-only. Lets
// the stdio/HTTP MCP server fetch real image bytes server-side and hand the
// model a native image (it never needs to reach Backblaze itself). See
// MOVE-317.
export const getDisplayUrlForApiActor = internalAction({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    photoId: v.id("itemPhotos"),
    variant: photoDisplayVariantValidator,
    sensitivePhotos: v.boolean(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    url: string;
    expiresAt: number;
    requestedVariant: PhotoDisplayVariant;
    servedVariant: PhotoDisplayVariant;
    deliveryProvider: PhotoDeliveryProvider;
    derivativeStatus?: "pending" | "ready" | "failed";
    width?: number;
    height?: number;
    mimeType: string;
  }> => {
    const { photo } = await ctx.runQuery(
      internal.photos.getPhotoForDeliveryForApiActor,
      {
        householdId: args.householdId,
        moveId: args.moveId,
        photoId: args.photoId,
        sensitivePhotos: args.sensitivePhotos,
      },
    );
    return buildDisplayUrlResult(photo, args.variant);
  },
});

export const getOriginalDownloadUrl = action({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    photoId: v.id("itemPhotos"),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    url: string;
    expiresAt: number;
    filename: string;
    mimeType: string;
    sizeBytes: number;
  }> => {
    const { photo, visibility } = await ctx.runQuery(
      internal.photos.getPhotoForDelivery,
      {
        householdId: args.householdId,
        moveId: args.moveId,
        photoId: args.photoId,
      },
    );
    if (!canDownloadOriginalPhoto(photo, visibility)) {
      throw new Error("Original download is not available for this role.");
    }
    const ttlSeconds = canViewPhotoAssets(photo, { sensitivePhotos: false })
      ? displayUrlTtlSeconds
      : 60;

    const config = requireB2Config();
    const filename = `assistwithmoving-original-${args.photoId}.${fileExtensionForMediaMimeType(
      photo.mimeType,
    )}`;
    const url = await getSignedUrl(
      b2Client(),
      new GetObjectCommand({
        Bucket: config.bucketName,
        Key: photo.originalStorageKey,
        ResponseContentDisposition: `attachment; filename="${filename}"`,
      }),
      { expiresIn: ttlSeconds },
    );

    await ctx.runMutation(internal.photos.recordOriginalAccess, {
      householdId: args.householdId,
      moveId: args.moveId,
      photoId: args.photoId,
    });

    return {
      url,
      expiresAt: Date.now() + ttlSeconds * 1000,
      filename,
      mimeType: photo.mimeType,
      sizeBytes: photo.sizeBytes,
    };
  },
});

export const cleanupExpiredUploadSessions = action({
  args: {
    now: v.optional(v.number()),
    graceMs: v.optional(v.number()),
    limit: v.optional(v.number()),
    dryRun: v.optional(v.boolean()),
    deleteObjects: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    dryRun: boolean;
    deleteObjects: boolean;
    plannedSessionCount: number;
    attemptedObjectCount: number;
    deletedObjectCount: number;
    failedDeleteCount: number;
    skippedReferencedObjectCount: number;
    markedFailedSessionCount: number;
  }> => {
    const { admin } = await requireAdmin(ctx);
    if (!admin) throw adminForbidden();
    const proof = await signAdminProof(admin.subject, admin.sessionId);
    if (!proof) throw adminForbidden();
    const now = args.now ?? Date.now();
    const dryRun = args.dryRun ?? true;
    const deleteObjects = args.deleteObjects ?? true;
    const plan = await ctx.runQuery(
      internal.photos.planExpiredUploadSessionCleanup,
      {
        adminProof: proof.proof,
        now,
        graceMs: args.graceMs,
        limit: args.limit,
      },
    );

    if (dryRun) {
      return {
        dryRun,
        deleteObjects,
        plannedSessionCount: plan.candidates.length,
        attemptedObjectCount: 0,
        deletedObjectCount: 0,
        failedDeleteCount: 0,
        skippedReferencedObjectCount: plan.skippedReferencedObjectCount,
        markedFailedSessionCount: 0,
      };
    }

    const results = await Promise.all(
      plan.candidates.map(async (candidate) => {
        if (!deleteObjects) {
          return {
            uploadSessionId: candidate.uploadSessionId,
            attemptedObjectCount: 0,
            deletedObjectCount: 0,
          };
        }

        let deletedObjectCount = 0;
        let error: string | undefined;
        try {
          const result = await ctx.runAction(internal.storageDeletion.deleteSession, { sessionId: candidate.uploadSessionId, dryRun: false });
          if (result.deleted) deletedObjectCount = candidate.objectRefs.length;
          else error = "Storage cleanup remains pending or referenced.";
        } catch (deleteError) { error = cleanupStorageError(deleteError); }

        return {
          uploadSessionId: candidate.uploadSessionId,
          attemptedObjectCount: candidate.objectRefs.length,
          deletedObjectCount,
          error,
        };
      }),
    );

    const finish = await ctx.runMutation(
      internal.photos.finishExpiredUploadSessionCleanup,
      {
        adminProof: proof.proof,
        now,
        deleteObjects,
        plannedSessionCount: plan.candidates.length,
        skippedReferencedObjectCount: plan.skippedReferencedObjectCount,
        results,
      },
    );

    return {
      dryRun,
      deleteObjects,
      plannedSessionCount: plan.candidates.length,
      attemptedObjectCount: results.reduce(
        (total, result) => total + result.attemptedObjectCount,
        0,
      ),
      deletedObjectCount: results.reduce(
        (total, result) => total + result.deletedObjectCount,
        0,
      ),
      failedDeleteCount: results.filter((result) => result.error).length,
      skippedReferencedObjectCount: plan.skippedReferencedObjectCount,
      markedFailedSessionCount: finish.markedFailedSessionCount,
    };
  },
});

export const planExpiredUploadSessionCleanup = internalQuery({
  args: { ...adminProofArgs,
    now: v.number(),
    graceMs: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAppAdmin(ctx, args.adminProof);
    const graceMs = Math.max(
      args.graceMs ?? defaultPhotoUploadCleanupGraceMs,
      uploadSessionTtlMs,
    );
    const limit = Math.min(
      Math.max(Math.floor(args.limit ?? 50), 1),
      maxPhotoCleanupBatchSize,
    );
    const cutoff = args.now - graceMs;
    const sessions = await ctx.db
      .query("photoUploadSessions")
      .withIndex("by_expires", (q) => q.lt("expiresAt", cutoff))
      .take(limit);
    const candidates = [];
    let skippedReferencedObjectCount = 0;

    for (const session of sessions) {
      if (!shouldCleanupExpiredUploadSession(session, args.now, graceMs)) {
        continue;
      }

      const allRefs = uploadSessionStorageRefs(session);
      const objectRefs = [];
      for (const ref of allRefs) {
        const indexes = [
          ["by_original_key", "originalStorageKey"], ["by_thumb_key", "derivativeRefs.thumb"],
          ["by_card_key", "derivativeRefs.card"], ["by_detail_key", "derivativeRefs.detail"],
          ["by_full_key", "derivativeRefs.full"],
        ] as const;
        const matches = await Promise.all(indexes.map(([index, field]) =>
          ctx.db.query("itemPhotos").withIndex(index, (q) => q.eq(field, ref.storageKey))
            .filter((q) => q.and(q.eq(q.field("moveId"), session.moveId), q.eq(q.field("originalBucket"), ref.bucket))).first()));
        if (!matches.some(Boolean)) objectRefs.push(ref);
      }
      skippedReferencedObjectCount += allRefs.length - objectRefs.length;
      candidates.push({
        uploadSessionId: session._id,
        householdId: session.householdId,
        moveId: session.moveId,
        objectRefs,
      });
    }

    return {
      candidates,
      skippedReferencedObjectCount,
    };
  },
});

export const finishExpiredUploadSessionCleanup = aiMutation({
  args: { ...adminProofArgs,
    ...publicationArgs,
    now: v.number(),
    deleteObjects: v.boolean(),
    plannedSessionCount: v.number(),
    skippedReferencedObjectCount: v.number(),
    results: v.array(cleanupDeleteResultValidator),
  },
  handler: async (ctx, args) => {
    const admin = await requireAppAdmin(ctx, args.adminProof);
    let markedFailedSessionCount = 0;
    const deletionEnabled = Boolean((await ctx.db.query("usageLimitSettings").withIndex("by_key", q => q.eq("key", "site")).unique())?.storageDeletionEnabled);

    for (const result of args.results) {
      const session = await ctx.db.get(result.uploadSessionId);
      if (!session || session.status === "completed" || session.completedPhotoId || session.cleanupCompletedAt) {
        continue;
      }

      await closeUploadReservation(ctx, session);
      await ctx.db.patch(result.uploadSessionId, {
        status: session.status === "authorized" ? "failed" : session.status,
        cleanupAttemptedAt: args.now,
        cleanupCompletedAt:
          result.error || !args.deleteObjects || !deletionEnabled ? undefined : args.now,
        cleanupError: result.error,
        abandonedObjectCount: result.attemptedObjectCount,
        deletedAbandonedObjectCount: result.deletedObjectCount,
        updatedAt: args.now,
      });
      markedFailedSessionCount += 1;
    }

    await recordAuditEvent(ctx, {
      actorType: "user",
      actorUserId: admin._id,
      category: "photo",
      action: "photo_upload_sessions.cleanup_run",
      metadata: {
        plannedSessionCount: args.plannedSessionCount,
        markedFailedSessionCount,
        deleteObjects: args.deleteObjects,
        attemptedObjectCount: args.results.reduce(
          (total, result) => total + result.attemptedObjectCount,
          0,
        ),
        deletedObjectCount: args.results.reduce(
          (total, result) => total + result.deletedObjectCount,
          0,
        ),
        failedDeleteCount: args.results.filter((result) => result.error).length,
        skippedReferencedObjectCount: args.skippedReferencedObjectCount,
      },
    });

    return { markedFailedSessionCount };
  },
});

export const createSessionArgs = {
    audioKind: v.optional(v.union(v.literal("audio"), v.literal("voicenote"))),
    ...publicationArgs,
    operationId: v.optional(v.string()),
    householdId: v.id("households"),
    moveId: v.id("moves"),
    itemId: v.optional(v.id("items")),
    boxId: v.optional(v.id("boxes")),
    spaceId: v.optional(v.id("moveSpaces")),
    transportResourceId: v.optional(v.id("transportResources")),
    transportZoneId: v.optional(v.id("transportZones")),
    room: v.optional(v.string()),
    originalStorageKey: v.string(),
    originalBucket: v.string(),
    mediaKind: v.optional(
      v.union(v.literal("image"), v.literal("audio"), v.literal("video")),
    ),
    expectedMimeType: v.string(),
    expectedSizeBytes: v.number(),
    derivativeUploads: v.optional(
      v.array(
        v.object({
          variant: photoDerivativeVariantValidator,
          storageKey: v.string(),
          bucket: v.string(),
          expectedMimeType: v.string(),
          expectedSizeBytes: v.number(),
          width: v.number(),
          height: v.number(),
        }),
      ),
    ),
    expiresAt: v.number(),
    apiActor: v.optional(apiPhotoActorValidator),
  };

async function claimSessionObjects(ctx: MutationCtx, sessionId: Doc<"photoUploadSessions">["_id"], keys: string[]) {
  for (const key of keys) await ctx.db.insert("uploadObjectClaims", { sessionId, storageKey: key });
  await ctx.db.patch(sessionId, { objectClaimsRegistered: true });
}
async function createSession(ctx: MutationCtx, args: Infer<typeof sessionValidator>) {
    const auth = args.apiActor?.uploadAuthorization;
    if (args.apiActor) await requireAiUploadSession(ctx, { allowOrdinary: !auth, actorUserId: args.apiActor.createdByUserId, principal: auth?.principal, token: auth?.uploadSessionId ? auth.token : undefined, uploadSessionId: auth?.uploadSessionId, moveId: args.moveId, householdId: args.householdId, operationId: args.operationId, declaration: auth, begin: !auth?.uploadSessionId });
    if (auth) await checkAiUploadFile(ctx, args.householdId, { ...auth, operationId: args.operationId!, mimeType: args.expectedMimeType, sizeBytes: args.expectedSizeBytes, audioKind: args.audioKind });
    let userId = args.apiActor?.createdByUserId;
    if (!userId) {
      await requirePersonConnectionManagement(ctx);
      const { actor } = await requireMovePermission(
        ctx,
        args.householdId,
        args.moveId,
        "inventory:edit",
      );
      if (actor.type !== "user") {
        throw new Error("Photo uploads require a user or API-key actor.");
      }
      userId = actor.userId;
    }
    if (args.apiActor) {
      await assertMoveInHousehold(ctx, args);
    }
    const original = assertOriginalUploadFileShape({
      mimeType: args.expectedMimeType,
      sizeBytes: args.expectedSizeBytes,
    }, Number.MAX_SAFE_INTEGER);
    const derivativeUploads = args.derivativeUploads ?? [];
    for (const derivative of derivativeUploads) {
      assertImageDerivativeUploadFileShape({
        mimeType: derivative.expectedMimeType,
        sizeBytes: derivative.expectedSizeBytes,
      }, Number.MAX_SAFE_INTEGER);
    }
    assertDerivativeUploadsAllowed(original.mediaKind, derivativeUploads.length);
    await assertPhotoTargets(ctx, args);
    if ((args.apiActor?.uploadAuthorization || args.operationId?.startsWith("ai-photo-pull:")) && args.room?.trim()) await assertAiRoom(ctx, args.moveId, args.room);

    const now = Date.now();
    const info = await limitsFor(ctx, args.householdId);
    assertAudioCap(original.mediaKind, args.audioKind, original.sizeBytes, info.site, info.override);
    if (!args.operationId && info.effective.enforcement === "on") throw new ConvexError({ code: "OPERATION_ID_REQUIRED", message: "Send an operationId and retry this upload." });
    const operationId = args.operationId ? `${args.moveId}:${userId}:${args.operationId}` : args.originalStorageKey;
    const previous = await ctx.db.query("photoUploadSessions").withIndex("by_household_operation", q => q.eq("householdId", args.householdId).eq("operationId", operationId)).unique();
    if (previous) {
      if (sessionOperationConflict(previous, { ...args, expectedSizeBytes: original.sizeBytes, expectedMimeType: original.mimeType })) throw new ConvexError({ code: "OPERATION_CONFLICT", message: "This operationId already names different media." });
      if (previous.status === "completed" || previous.completedPhotoId) return previous._id;
      const cleanup = await ctx.db.query("sessionDeletionJobs").withIndex("by_session", q => q.eq("sessionId", previous._id)).order("desc").first();
      if (cleanup?.status === "pending") throw new ConvexError("This upload is being cleaned up. Retry with a new operationId after cleanup completes.");
      if (previous.cleanupCompletedAt) {
        const keys = [args.originalStorageKey, ...derivativeUploads.map(d => d.storageKey)];
        if (new Set(keys).size !== keys.length) throw new ConvexError({ code: "OPERATION_CONFLICT", message: "Each stored copy needs its own object key." });
        for (const key of keys) if (await claimedUploadObject(ctx, key, previous._id)) throw new ConvexError({ code: "OPERATION_CONFLICT", message: "This stored object already belongs to another upload." });
        const usageReservationId = await reserveUpload(ctx, args.householdId, operationId, original.sizeBytes + derivativeUploads.reduce((sum, d) => sum + d.expectedSizeBytes, 0), original.mediaKind === "audio" ? args.audioKind ?? "audio" : original.mediaKind, original.sizeBytes, auth ? { batchKey: auth.batchKey, protectedSessions: auth.protectedSessions } : undefined);
    await ctx.db.patch(usageReservationId, { expiresAt: args.expiresAt });
    await ctx.scheduler.runAt(args.expiresAt, internal.usageLimits.expireReservations, {});
        await ctx.db.patch(previous._id, { ...(auth ? { aiUpload: await uploadBinding(previous, auth, args.originalStorageKey, args.expiresAt), bytesReceived: 0, relayChunksReceived: [] } : {}), usageReservationId, originalStorageKey: args.originalStorageKey, originalBucket: args.originalBucket, derivativeUploads, cleanupCompletedAt: undefined, cleanupError: undefined, status: "authorized", failureCode: undefined, failureReason: undefined, expiresAt: args.expiresAt, updatedAt: now });
        await claimSessionObjects(ctx, previous._id, [args.originalStorageKey, ...derivativeUploads.map(d => d.storageKey)]);
        return previous._id;
      }
      await restoreUploadReservation(ctx, previous, args.expiresAt);
      if (previous.usageReservationId && (await ctx.db.get(previous.usageReservationId))?.status === "reserved") {
        await ctx.db.patch(previous.usageReservationId, { expiresAt: args.expiresAt });
        await ctx.scheduler.runAt(args.expiresAt, internal.usageLimits.expireReservations, {});
      }
      // Reuse the existing hold, keys and declared size. Late PUTs cannot create
      // a second untracked original. Cleanup never deletes live session objects.
      await ctx.scheduler.runAt(args.expiresAt + defaultPhotoUploadCleanupGraceMs, internal.storageDeletion.runSessionDeletion, { sessionId: previous._id });
      await ctx.db.patch(previous._id, { ...(auth ? { aiUpload: await uploadBinding(previous, auth, previous.originalStorageKey, args.expiresAt) } : {}), status: "authorized", failureCode: undefined, failureReason: undefined, expiresAt: args.expiresAt, updatedAt: now });
      return previous._id;
    }

    const keys = [args.originalStorageKey, ...derivativeUploads.map(d => d.storageKey)];
    if (new Set(keys).size !== keys.length) throw new ConvexError({ code: "OPERATION_CONFLICT", message: "Each stored copy needs its own object key." });
    for (const key of keys) {
      if (await claimedUploadObject(ctx, key)) throw new ConvexError({ code: "OPERATION_CONFLICT", message: "This storage object is already registered to another operation." });
    }
    const usageReservationId = await reserveUpload(ctx, args.householdId, operationId, original.sizeBytes + derivativeUploads.reduce((sum, d) => sum + d.expectedSizeBytes, 0), original.mediaKind === "audio" ? args.audioKind ?? "audio" : original.mediaKind, original.sizeBytes, auth ? { batchKey: auth.batchKey, protectedSessions: auth.protectedSessions } : undefined);
    await ctx.db.patch(usageReservationId, { expiresAt: args.expiresAt });
    await ctx.scheduler.runAt(args.expiresAt, internal.usageLimits.expireReservations, {});
    const sessionId = await ctx.db.insert("photoUploadSessions", {
      ...(auth ? { aiUpload: await uploadBinding(null, auth, args.originalStorageKey, args.expiresAt), bytesReceived: 0 } : {}),
      usageReservationId,
      operationId,
      usageOwnerId: info.ownerId,
      householdId: args.householdId,
      moveId: args.moveId,
      itemId: args.itemId,
      boxId: args.boxId,
      spaceId: args.spaceId,
      transportResourceId: args.transportResourceId,
      transportZoneId: args.transportZoneId,
      room: normalizeOptionalText(args.room),
      originalStorageKey: args.originalStorageKey,
      originalBucket: args.originalBucket,
      audioKind: args.audioKind,
      mediaKind: original.mediaKind,
      expectedMimeType: original.mimeType,
      expectedSizeBytes: original.sizeBytes,
      derivativeUploads,
      status: "authorized",
      expiresAt: args.expiresAt,
      createdByUserId: userId,
      createdAt: now,
      updatedAt: now,
    });
    await claimSessionObjects(ctx, sessionId, [args.originalStorageKey, ...derivativeUploads.map(d => d.storageKey)]);
    await ctx.scheduler.runAt(args.expiresAt + defaultPhotoUploadCleanupGraceMs, internal.storageDeletion.runSessionDeletion, { sessionId });
    return sessionId;
  }
export const sessionValidator = v.object(createSessionArgs);
export const createUploadSession = aiMutation({ args: createSessionArgs, handler: createSession });

export const completedOperation = internalQuery({ args: { householdId: v.id("households"), moveId: v.id("moves"), actorUserId: v.id("users"), operationId: v.string() }, handler: async (ctx, args) => {
  const key = `${args.moveId}:${args.actorUserId}:${args.operationId}`;
  const session = await ctx.db.query("photoUploadSessions").withIndex("by_household_operation", q => q.eq("householdId", args.householdId).eq("operationId", key)).unique();
  const photo = session?.completedPhotoId ? await ctx.db.get(session.completedPhotoId) : null;
  return photo ? { photoId: photo._id, uploadSessionId: session!._id, derivativeStatus: photo.derivativeStatus, derivativeError: photo.derivativeError } : null;
} });

export const getUploadSession = internalQuery({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    uploadSessionId: uploadSessionIdValidator,
    apiActor: v.optional(apiPhotoActorValidator),
  },
  handler: async (ctx, args) => {
    if (args.apiActor) {
      const auth = args.apiActor.uploadAuthorization;
      await requireAiUploadSession(ctx, { allowOrdinary: !auth, actorUserId: args.apiActor.createdByUserId, principal: auth?.principal, token: auth?.uploadSessionId ? auth.token : undefined, uploadSessionId: args.uploadSessionId, moveId: args.moveId, householdId: args.householdId });
    }

    if (!args.apiActor) {
      await requireMovePermission(
        ctx,
        args.householdId,
        args.moveId,
        "inventory:edit",
      );
    }
    const session = await ctx.db.get(args.uploadSessionId);
    if (
      !session ||
      session.householdId !== args.householdId ||
      session.moveId !== args.moveId ||
      (session.status !== "authorized" && !session.completedPhotoId) ||
      (!session.completedPhotoId && session.expiresAt < Date.now() && (session.processingUntil ?? 0) < Date.now())
    ) {
      throw new Error("Upload session is not active.");
    }

    const photo = session.completedPhotoId ? await ctx.db.get(session.completedPhotoId) : null;
    if (session.completedPhotoId && !photo) throw new ConvexError("This upload was removed. Start a new upload with a new operationId.");
    return { ...session, completedPhoto: photo ? { derivativeStatus: photo.derivativeStatus, derivativeError: photo.derivativeError, width: photo.width, height: photo.height } : undefined };
  },
});

export const getPhotoForDelivery = internalQuery({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    photoId: v.id("itemPhotos"),
  },
  handler: async (ctx, args) => {
    const policy = await requireMovePermission(
      ctx,
      args.householdId,
      args.moveId,
      "inventory:read",
    );
    return requireVisibleDeliveryPhoto(ctx, args, policy.visibility);
  },
});

export const getPhotosForThumbnailDelivery = internalQuery({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    photoIds: v.array(v.id("itemPhotos")),
  },
  handler: async (ctx, args) => {
    checkThumbnailBatchSize(args.photoIds);
    const { visibility } = await requireMovePermission(ctx, args.householdId, args.moveId, "inventory:read");
    const photos = await Promise.all([...new Set(args.photoIds)].map((id) => ctx.db.get(id)));
    return photos.filter((photo) => isVisibleDeliveryPhoto(photo, args, visibility));
  },
});

// API-key (REST) variant of getPhotoForDelivery. The REST action layer already
// authorized the move via authenticateAction and passes its effective policy.
export const getPhotoForDeliveryForApiActor = internalQuery({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    photoId: v.id("itemPhotos"),
    sensitivePhotos: v.boolean(),
  },
  handler: (ctx, args) => requireVisibleDeliveryPhoto(ctx, args, { sensitivePhotos: args.sensitivePhotos }),
});

export const recordOriginalAccess = aiMutation({
  args: {
    ...publicationArgs,
    householdId: v.id("households"),
    moveId: v.id("moves"),
    photoId: v.id("itemPhotos"),
  },
  handler: async (ctx, args) => {
    const { actor } = await requireMovePermission(
      ctx,
      args.householdId,
      args.moveId,
      "inventory:edit",
    );
    if (actor.type !== "user") {
      throw new Error(directConvexUserContextRequiredMessage);
    }
    const photo = await ctx.db.get(args.photoId);
    if (
      !photo ||
      photo.householdId !== args.householdId ||
      photo.moveId !== args.moveId ||
      photo.archivedAt
    ) {
      throw new ConvexError("Photo not found.");
    }

    await recordAuditEvent(ctx, {
      householdId: args.householdId,
      moveId: args.moveId,
      actorType: "user",
      actorUserId: actor.userId,
      category: "photo",
      action: "photo.original_download_url_created",
      objectTable: "itemPhotos",
      objectId: args.photoId,
      metadata: {
        privacyLevel: photo.privacyLevel,
        visibilityScope: photo.visibilityScope,
      },
    });
  },
});

export const markUploadSessionFailed = aiMutation({
  args: {
    ...publicationArgs,
    householdId: v.id("households"),
    moveId: v.id("moves"),
    uploadSessionId: uploadSessionIdValidator,
    reason: v.optional(v.string()),
    code: v.optional(v.string()),
    apiActor: v.optional(apiPhotoActorValidator),
  },
  handler: async (ctx, args) => {
    if (args.apiActor) {
      const auth = args.apiActor.uploadAuthorization;
      await requireAiUploadSession(ctx, { allowOrdinary: !auth, actorUserId: args.apiActor.createdByUserId, principal: auth?.principal, token: auth?.uploadSessionId ? auth.token : undefined, uploadSessionId: args.uploadSessionId, moveId: args.moveId, householdId: args.householdId });
    }

    if (!args.apiActor) {
      await requireMovePermission(
        ctx,
        args.householdId,
        args.moveId,
        "inventory:edit",
      );
    }
    const session = await ctx.db.get(args.uploadSessionId);
    if (
      session &&
      session.householdId === args.householdId &&
      session.moveId === args.moveId
    ) {
      if (session.status === "completed") return;
      await closeUploadReservation(ctx, session);
      await ctx.scheduler.runAt(Math.max(Date.now(), session.expiresAt + defaultPhotoUploadCleanupGraceMs), internal.storageDeletion.runSessionDeletion, { sessionId: session._id });
      await ctx.db.patch(args.uploadSessionId, {
        status: "failed",
        failureCode: args.code ?? "UPLOAD_FAILED",
        failureReason: args.reason ?? "The upload did not complete.",
        updatedAt: Date.now(),
      });
    }
  },
});

const completeSessionArgs = {
    ...publicationArgs,
    householdId: v.id("households"),
    moveId: v.id("moves"),
    uploadSessionId: uploadSessionIdValidator,
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    originalHash: v.optional(v.string()),
    uploadTransport: v.optional(v.string()),
    uploadClient: v.optional(v.string()),
    caption: v.optional(v.string()),
    photoType: v.optional(photoTypeValidator),
    privacyLevel: v.optional(photoPrivacyLevelValidator),
    visibilityScope: v.optional(photoVisibilityScopeValidator),
    source: v.optional(photoSourceValidator),
    exifHandlingStatus: v.optional(exifHandlingStatusValidator),
    confidence: v.optional(estimateConfidenceValidator),
    notes: v.optional(v.string()),
    verificationStatus: v.optional(photoVerificationStatusValidator),
    capturedAt: v.optional(v.number()),
    apiActor: v.optional(apiPhotoActorValidator),
  };
async function completeSession(ctx: MutationCtx, args: Infer<typeof completeValidator>) {
    if (args.apiActor) {
      const auth = args.apiActor.uploadAuthorization;
      await requireAiUploadSession(ctx, { allowOrdinary: !auth, actorUserId: args.apiActor.createdByUserId, principal: auth?.principal, token: auth?.uploadSessionId ? auth.token : undefined, uploadSessionId: args.uploadSessionId, moveId: args.moveId, householdId: args.householdId });
    }

    let userId = args.apiActor?.createdByUserId;
    if (!userId) {
      await requirePersonConnectionManagement(ctx);
      const { actor } = await requireMovePermission(
        ctx,
        args.householdId,
        args.moveId,
        "inventory:edit",
      );
      if (actor.type !== "user") {
        throw new Error(
          "Photo upload finalization requires a user or API-key actor.",
        );
      }
      userId = actor.userId;
    }

    const session = await ctx.db.get(args.uploadSessionId);
    if (
      !session ||
      session.householdId !== args.householdId ||
      session.moveId !== args.moveId ||
      (session.status !== "authorized" && !session.completedPhotoId) ||
      (!session.completedPhotoId && session.expiresAt < Date.now() && (session.processingUntil ?? 0) < Date.now())
    ) {
      throw new Error("Upload session is not active.");
    }
    if (args.apiActor && !args.apiActor.uploadAuthorization) await requireOrdinaryAiUploadCommit(ctx, session, args.apiActor);
    if (session.aiUpload || args.uploadTransport === "chat_attachment" || args.uploadTransport === "fetch_url") {
      await assertPhotoTargets(ctx, session);
      await assertAiRoom(ctx, session.moveId, session.room);
    }
    if (session.aiUpload && !hasVerifiedRelayTransfer(session.aiUpload)) {
      throw new ConvexError({ code: "INVALID_UPLOAD", message: "Transfer verification has not completed." });
    }
    if (session.completedPhotoId) return session.completedPhotoId;
    const mediaKind =
      session.mediaKind ??
      mediaKindForMimeType(session.expectedMimeType) ??
      "image";
    if (mediaKind === "audio" && !session.audioValidated) throw new ConvexError(invalidAudioFileError());
    assertImageDimensions({
      mediaKind,
      mimeType: session.expectedMimeType,
      width: args.width,
      height: args.height,
    });

    await assertHouseholdEntitlement(ctx, {
      householdId: args.householdId,
      dimension: "photoCount",
    });
    const storedBytes = session.expectedSizeBytes + (session.derivativeUploads ?? []).reduce((sum, d) => sum + d.expectedSizeBytes, 0);
    await commitUpload(ctx, args.householdId, session.usageReservationId, storedBytes);

    const now = Date.now();
    const derivativeRefs = (session.derivativeUploads ?? []).reduce<
      Doc<"itemPhotos">["derivativeRefs"]
    >((refs, derivative) => {
      refs[derivative.variant] = derivative.storageKey;
      return refs;
    }, {});
    const derivativeStatus =
      mediaKind === "image"
        ? session.derivativeUploads && session.derivativeUploads.length > 0
          ? "ready"
          : "pending"
        : undefined;
    const photoId = await insertItemPhoto(ctx, {
      audioKind: session.audioKind,
      audioDurationSeconds: session.audioDurationSeconds,
      audioVersionId: session.audioVersionId,
      audioValidated: session.audioValidated,
      storedBytes,
      derivativeSizes: Object.fromEntries((session.derivativeUploads ?? []).map(d => [d.variant, d.expectedSizeBytes])),
      usageOwnerId: session.usageOwnerId ?? await ownerFor(ctx, args.householdId),
      householdId: args.householdId,
      moveId: args.moveId,
      itemId: session.itemId,
      boxId: session.boxId,
      spaceId: session.spaceId,
      transportResourceId: session.transportResourceId,
      transportZoneId: session.transportZoneId,
      room: session.room,
      documentationProfileTypes: [],
      originalStorageKey: session.originalStorageKey,
      originalBucket: session.originalBucket,
      originalHash: normalizeOptionalText(args.originalHash),
      uploadTransport: args.uploadTransport,
      uploadClient: args.uploadClient,
      derivativeRefs,
      derivativeStatus,
      derivativesUpdatedAt: derivativeStatus === "ready" ? now : undefined,
      mediaKind,
      width: args.width,
      height: args.height,
      mimeType: session.expectedMimeType,
      sizeBytes: session.expectedSizeBytes,
      caption: normalizeOptionalText(args.caption),
      photoType: args.photoType ?? "other",
      privacyLevel: args.privacyLevel ?? "normal",
      visibilityScope: args.visibilityScope ?? "moveCollaborators",
      source: args.source ?? "manualUpload",
      exifHandlingStatus: args.exifHandlingStatus ?? "pending",
      confidence: args.confidence ?? "none",
      notes: normalizeOptionalText(args.notes),
      verificationStatus: args.verificationStatus ?? "unreviewed",
      aiProcessed: false,
      capturedAt: args.capturedAt,
      uploadedByUserId: userId,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(args.uploadSessionId, {
      status: "completed",
      processingUntil: undefined,
      completedPhotoId: photoId,
      updatedAt: now,
    });

    await recordAuditEvent(ctx, {
      householdId: args.householdId,
      moveId: args.moveId,
      actorType: args.apiActor ? "apiKey" : "user",
      actorUserId: args.apiActor ? undefined : userId,
      actorApiKeyId: args.apiActor?.apiKeyId,
      category: "photo",
      action: "photo.metadata_created",
      objectTable: "itemPhotos",
      objectId: photoId,
      metadata: {
        photoType: args.photoType ?? "other",
        privacyLevel: args.privacyLevel ?? "normal",
        itemId: session.itemId,
        boxId: session.boxId,
      },
    });

    for (const claim of await ctx.db.query("uploadObjectClaims").withIndex("by_session", q => q.eq("sessionId", session._id)).collect()) await ctx.db.delete(claim._id);
    return photoId;
  }
export const completeValidator = v.object(completeSessionArgs);
export const completeUploadSession = aiMutation({ args: completeSessionArgs, handler: completeSession });
export const tryCompleteUploadSession = aiMutation({ args: completeSessionArgs, handler: async (ctx, args) => { try { return { photoId: await completeSession(ctx, args) }; } catch (error) { const refusal = refusalOf(error); if (!refusal) throw error; await recordRefusalActivity(ctx, args.householdId, refusal, args.apiActor); const session = await ctx.db.get(args.uploadSessionId); if (session && !session.completedPhotoId) { await closeUploadReservation(ctx, session); await ctx.db.patch(session._id, { status: "failed", failureCode: refusal.code, failureReason: refusal.message, updatedAt: Date.now() }); await ctx.scheduler.runAt(Math.max(Date.now(), session.expiresAt + defaultPhotoUploadCleanupGraceMs), internal.storageDeletion.runSessionDeletion, { sessionId: session._id }); } if (refusal.code === "USAGE_LIMIT_REACHED") { const info = await limitsFor(ctx, args.householdId); await recordLimitEvent(ctx, { ownerId: info.ownerId, at: Date.now(), mode: "on", source: "finish", limit: refusal.limit, used: refusal.used, cap: refusal.cap, requested: refusal.requested, remaining: refusal.remaining }); } return { refusal }; } } });

export const markGeneratedDerivativesReady = aiMutation({
  args: {
    ...publicationArgs,
    householdId: v.id("households"),
    moveId: v.id("moves"),
    photoId: v.id("itemPhotos"),
    derivativeRefs: derivativeRefsValidator,
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    apiActor: v.optional(apiPhotoActorValidator),
  },
  handler: async (ctx, args) => {
    if (args.apiActor) {
      await assertMoveInHousehold(ctx, args);
    } else {
      await requireMovePermission(
        ctx,
        args.householdId,
        args.moveId,
        "inventory:edit",
      );
    }
    const photo = await ctx.db.get(args.photoId);
    if (
      !photo ||
      photo.householdId !== args.householdId ||
      photo.moveId !== args.moveId ||
      photo.archivedAt
    ) {
      throw new ConvexError("Photo not found.");
    }

    await ctx.db.patch(args.photoId, {
      derivativeRefs: args.derivativeRefs,
      ...(args.width !== undefined && args.height !== undefined ? { width: args.width, height: args.height } : {}),
      derivativeStatus: "ready",
      derivativeError: undefined,
      derivativesUpdatedAt: Date.now(),
      updatedAt: Date.now(),
    });
  },
});

export const markGeneratedDerivativesFailed = aiMutation({
  args: {
    ...publicationArgs,
    householdId: v.id("households"),
    moveId: v.id("moves"),
    photoId: v.id("itemPhotos"),
    derivativeError: v.string(),
    apiActor: v.optional(apiPhotoActorValidator),
  },
  handler: async (ctx, args) => {
    if (args.apiActor) {
      await assertMoveInHousehold(ctx, args);
    } else {
      await requireMovePermission(
        ctx,
        args.householdId,
        args.moveId,
        "inventory:edit",
      );
    }
    const photo = await ctx.db.get(args.photoId);
    if (
      !photo ||
      photo.householdId !== args.householdId ||
      photo.moveId !== args.moveId ||
      photo.archivedAt
    ) {
      throw new ConvexError("Photo not found.");
    }

    await ctx.db.patch(args.photoId, {
      derivativeStatus: "failed",
      derivativeError: args.derivativeError,
      derivativesUpdatedAt: Date.now(),
      updatedAt: Date.now(),
    });
  },
});

export const cancelUploadSession = mutation({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    uploadSessionId: uploadSessionIdValidator,
  },
  handler: async (ctx, args) => {
    await requirePersonConnectionManagement(ctx);
    await requireMovePermission(
      ctx,
      args.householdId,
      args.moveId,
      "inventory:edit",
    );
    const session = await ctx.db.get(args.uploadSessionId);
    if (
      !session ||
      session.householdId !== args.householdId ||
      session.moveId !== args.moveId ||
      session.status !== "authorized"
    ) {
      return;
    }
    await closeUploadReservation(ctx, session);
    await ctx.scheduler.runAt(Math.max(Date.now(), session.expiresAt + defaultPhotoUploadCleanupGraceMs), internal.storageDeletion.runSessionDeletion, { sessionId: session._id });
    await ctx.db.patch(args.uploadSessionId, {
      failureCode: "UPLOAD_CANCELLED", failureReason: "Cancelled by the uploader.",
      status: "cancelled",
      updatedAt: Date.now(),
    });
  },
});

export const updateEvidence = mutation({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    photoId: v.id("itemPhotos"),
    ...photoUpdateArgs,
  },
  handler: async (ctx, args) => {
    await requirePersonConnectionManagement(ctx);
    const { actor } = await requireMovePermission(
      ctx,
      args.householdId,
      args.moveId,
      "inventory:edit",
    );
    if (actor.type !== "user") {
      throw new Error(directConvexUserContextRequiredMessage);
    }

    const photo = await ctx.db.get(args.photoId);
    if (
      !photo ||
      photo.householdId !== args.householdId ||
      photo.moveId !== args.moveId ||
      photo.archivedAt
    ) {
      throw new ConvexError("Photo not found.");
    }
    await assertPhotoTargets(ctx, args);

    const now = Date.now();
    if (args.sizeBytes !== undefined && args.sizeBytes !== photo.sizeBytes) throw new ConvexError("Stored media size can only be changed by storage verification.");
    if (args.derivativeRefs && JSON.stringify(args.derivativeRefs) !== JSON.stringify(photo.derivativeRefs)) throw new ConvexError("Stored image references can only be changed by a verified upload.");
    const patch: Partial<Doc<"itemPhotos">> = { updatedAt: now };
    if (args.itemId !== undefined) patch.itemId = args.itemId ?? undefined;
    if (args.boxId !== undefined) patch.boxId = args.boxId ?? undefined;
    if (args.spaceId !== undefined) patch.spaceId = args.spaceId;
    if (args.transportResourceId !== undefined) {
      patch.transportResourceId = args.transportResourceId;
    }
    if (args.transportZoneId !== undefined) {
      patch.transportZoneId = args.transportZoneId;
    }
    if (args.room !== undefined) patch.room = normalizeOptionalText(args.room);
    if (args.claimId !== undefined) {
      patch.claimId = normalizeOptionalText(args.claimId);
    }
    if (args.documentationProfileTypes !== undefined) {
      patch.documentationProfileTypes = args.documentationProfileTypes;
    }
    if (args.originalHash !== undefined) {
      patch.originalHash = normalizeOptionalText(args.originalHash);
    }
    if (args.derivativeRefs !== undefined) {
      patch.derivativeRefs = args.derivativeRefs;
    }
    if (args.cloudflareImageId !== undefined) {
      patch.cloudflareImageId = normalizeOptionalText(args.cloudflareImageId);
    }
    if (args.width !== undefined) patch.width = args.width;
    if (args.height !== undefined) patch.height = args.height;
    if (args.mimeType !== undefined) patch.mimeType = args.mimeType;
    if (args.sizeBytes !== undefined) patch.sizeBytes = args.sizeBytes;
    if (args.caption !== undefined) {
      patch.caption = normalizeOptionalText(args.caption);
    }
    if (args.photoType !== undefined) patch.photoType = args.photoType;
    if (args.privacyLevel !== undefined) patch.privacyLevel = args.privacyLevel;
    if (args.visibilityScope !== undefined) {
      patch.visibilityScope = args.visibilityScope;
    }
    if (args.source !== undefined) patch.source = args.source;
    if (args.exifHandlingStatus !== undefined) {
      patch.exifHandlingStatus = args.exifHandlingStatus;
    }
    if (args.confidence !== undefined) patch.confidence = args.confidence;
    if (args.notes !== undefined)
      patch.notes = normalizeOptionalText(args.notes);
    if (args.verificationStatus !== undefined) {
      patch.verificationStatus = args.verificationStatus;
      patch.reviewedAt = now;
      patch.reviewedByUserId = actor.userId;
    }
    if (args.aiProcessed !== undefined) patch.aiProcessed = args.aiProcessed;
    if (args.capturedAt !== undefined) patch.capturedAt = args.capturedAt;

    await patchItemPhoto(ctx, photo, patch);

    await recordAuditEvent(ctx, {
      householdId: args.householdId,
      moveId: args.moveId,
      actorType: "user",
      actorUserId: actor.userId,
      category: "photo",
      action: "photo.metadata_updated",
      objectTable: "itemPhotos",
      objectId: args.photoId,
      metadata: { changedKeys: Object.keys(patch) },
    });
  },
});

export const archive = mutation({
  args: {
    householdId: v.id("households"),
    moveId: v.id("moves"),
    photoId: v.id("itemPhotos"),
  },
  handler: async (ctx, args) => {
    const { actor } = await requireMovePermission(
      ctx,
      args.householdId,
      args.moveId,
      "inventory:edit",
    );
    if (actor.type !== "user") {
      throw new Error(directConvexUserContextRequiredMessage);
    }

    const photo = await ctx.db.get(args.photoId);
    if (
      !photo ||
      photo.householdId !== args.householdId ||
      photo.moveId !== args.moveId
    ) {
      throw new ConvexError("Photo not found.");
    }

    await patchItemPhoto(ctx, photo, {
      archivedAt: Date.now(),
      updatedAt: Date.now(),
    });

    await recordAuditEvent(ctx, {
      householdId: args.householdId,
      moveId: args.moveId,
      actorType: "user",
      actorUserId: actor.userId,
      category: "photo",
      action: "photo.archived",
      objectTable: "itemPhotos",
      objectId: args.photoId,
    });
  },
});

// A durable intent is charged before PUT, so a lost completion write cannot
// orphan uncounted copies. Generation never uses upload frequency/in-flight caps.
export const prepareStoredDerivative = internalMutation({
  args: { photoId: v.id("itemPhotos"), storageKey: v.string(), bytes: v.number() },
  handler: async (ctx, args) => {
    const photo = await ctx.db.get(args.photoId);
    if (!photo || photo.pendingStorageDeletion) throw new ConvexError("Photo is being removed.");
    const prior = await ctx.db.query("generatedObjects").withIndex("by_key", q => q.eq("storageKey", args.storageKey)).unique();
    if (prior) { if (prior.photoId !== photo._id || prior.bytes !== args.bytes) throw new ConvexError("Generated object conflicts with its intent."); return; }
    const ownerId = photo.usageOwnerId ?? await ownerFor(ctx, photo.householdId);
    await ctx.db.insert("generatedObjects", { ownerId, photoId: photo._id, bucket: photo.originalBucket, storageKey: args.storageKey, bytes: args.bytes, state: "pending", createdAt: Date.now() });
    await addStoredCopy(ctx, photo.householdId, args.bytes);
    await ctx.db.patch(photo._id, { storedBytes: (photo.storedBytes ?? photo.sizeBytes) + args.bytes });
  },
});
export const recordStoredDerivative = internalMutation({
  args: { photoId: v.id("itemPhotos"), variant: v.optional(photoDerivativeVariantValidator), storageKey: v.string(), bytes: v.number() },
  handler: async (ctx, args) => {
    const photo = await ctx.db.get(args.photoId);
    if (!photo) throw new ConvexError("Photo not found.");
    const intent = await ctx.db.query("generatedObjects").withIndex("by_key", q => q.eq("storageKey", args.storageKey)).unique();
    if (intent && (intent.photoId !== photo._id || intent.bytes !== args.bytes)) throw new ConvexError("Generated object does not match its intent.");
    if (args.variant === undefined) {
      if (!intent) throw new ConvexError("Missing generated object intent.");
      await ctx.db.patch(intent._id, { state: "active" });
      return;
    }
    if (photo.derivativeRefs[args.variant] === args.storageKey) return;
    if (!intent) await addStoredCopy(ctx, photo.householdId, args.bytes);
    else await addStoredCopy(ctx, photo.householdId, 0);
    if (intent) await ctx.db.patch(intent._id, { state: "active" });
    await ctx.db.patch(photo._id, { storedBytes: (photo.storedBytes ?? photo.sizeBytes) + (intent ? 0 : args.bytes), derivativeRefs: { ...photo.derivativeRefs, [args.variant]: args.storageKey }, derivativeSizes: { ...photo.derivativeSizes, [args.variant]: args.bytes } });
  },
});

/** Read-only preflight. The scheduled sweep never deletes storage objects. */
export const claimExpiredCleanup = internalQuery({
  args: { cursor: v.optional(v.union(v.string(), v.null())), before: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const before = args.before ?? Date.now() - defaultPhotoUploadCleanupGraceMs;
    const page = await ctx.db.query("photoUploadSessions").withIndex("by_expires", q => q.lt("expiresAt", before)).paginate({ cursor: args.cursor ?? null, numItems: 30 });
    const candidates = [];
    for (const session of page.page) {
      if (session.completedPhotoId || session.status === "completed" || session.cleanupCompletedAt) continue;
      const refs = [];
      for (const ref of uploadSessionStorageRefs(session)) if (!await referencedObject(ctx, ref.storageKey, undefined, session._id)) refs.push(ref);
      candidates.push({ id: session._id, refs });
    }
    return { before, candidates, cursor: page.continueCursor, isDone: page.isDone, dryRun: true as const };
  },
});
export const cleanupExpiredInternal = internalAction({
  args: { cursor: v.optional(v.union(v.string(), v.null())), before: v.optional(v.number()) },
  handler: async (ctx, args): Promise<unknown> => ctx.runQuery(internal.photos.claimExpiredCleanup, args),
});

function sessionOperationConflict(previous: Doc<"photoUploadSessions">, file: Infer<typeof sessionValidator>) {
  return ["itemId", "boxId", "spaceId", "transportResourceId", "transportZoneId", "room"].some(field => (previous[field as keyof typeof previous] ?? null) !== (file[field as keyof typeof file] ?? null))
    || previous.audioKind !== file.audioKind
    || previous.expectedSizeBytes !== file.expectedSizeBytes || previous.expectedMimeType !== file.expectedMimeType
    || JSON.stringify((previous.derivativeUploads ?? []).map(d => [d.variant, d.expectedSizeBytes])) !== JSON.stringify((file.derivativeUploads ?? []).map(d => [d.variant, d.expectedSizeBytes]));
}

const batchSessionArgs = { files: v.array(v.object(createSessionArgs)), requestBytes: v.number() };
async function createBatch(ctx: MutationCtx, args: Infer<typeof batchValidator>) {
    for (const file of args.files) if (file.apiActor) {
      const auth = file.apiActor.uploadAuthorization;
      await requireAiUploadSession(ctx, { allowOrdinary: !auth, actorUserId: file.apiActor.createdByUserId, principal: auth?.principal, token: auth?.uploadSessionId ? auth.token : undefined, uploadSessionId: auth?.uploadSessionId, moveId: file.moveId, householdId: file.householdId, operationId: file.operationId, declaration: auth, begin: !auth?.uploadSessionId });
    }
    if (!args.files.length) return [];
    const valid: Array<{ index: number; file: Infer<typeof sessionValidator>; fresh: boolean }> = [];
    const results: Array<{ uploadSessionId?: Doc<"photoUploadSessions">["_id"]; error?: string; code?: string; created?: boolean; fresh?: boolean }> = args.files.map(() => ({}));
    let bytes = 0, heldBytes = 0;
    const pendingKeys = new Set<string>();
    const pendingOperations = new Set<string>();
    const newSizes: Array<{ bytes: number; countUpload: boolean }> = [];
    for (const [index, file] of args.files.entries()) {
      try {
        if (file.householdId !== args.files[0].householdId || file.moveId !== args.files[0].moveId) throw new ConvexError("A batch must belong to one move.");
        if (file.apiActor) await assertMoveInHousehold(ctx, file);
        else { await requirePersonConnectionManagement(ctx); await requireMovePermission(ctx, file.householdId, file.moveId, "inventory:edit"); }
        await assertPhotoTargets(ctx, file);
        const info = await limitsFor(ctx, file.householdId);
        const original = assertOriginalUploadFileShape({ mimeType: file.expectedMimeType, sizeBytes: file.expectedSizeBytes }, Number.MAX_SAFE_INTEGER);
        for (const derivative of file.derivativeUploads ?? []) assertImageDerivativeUploadFileShape({ mimeType: derivative.expectedMimeType, sizeBytes: derivative.expectedSizeBytes }, Number.MAX_SAFE_INTEGER);
        assertDerivativeUploadsAllowed(original.mediaKind, file.derivativeUploads?.length ?? 0);
        const actorId = file.apiActor?.createdByUserId ?? (await requireMovePermission(ctx, file.householdId, file.moveId, "inventory:edit")).actor;
        const userId = typeof actorId === "string" ? actorId : actorId.type === "user" ? actorId.userId : "";
        const operationId = file.operationId ? `${file.moveId}:${userId}:${file.operationId}` : file.originalStorageKey;
        if (pendingOperations.has(operationId)) throw new ConvexError({ code: "OPERATION_CONFLICT", message: "An operationId can occur only once in a batch." });
        const prior = await ctx.db.query("photoUploadSessions").withIndex("by_household_operation", q => q.eq("householdId", file.householdId).eq("operationId", operationId)).unique();
        if (prior && (prior.expectedSizeBytes !== file.expectedSizeBytes || prior.expectedMimeType !== file.expectedMimeType)) throw new ConvexError({ code: "OPERATION_CONFLICT", message: "This operationId names different media." });
        if (prior) {
          if (sessionOperationConflict(prior, file)) throw new ConvexError({ code: "OPERATION_CONFLICT", message: "This operationId already names different media." });
        }
        if (prior && !prior.cleanupCompletedAt) {
          const held = prior.usageReservationId ? await ctx.db.get(prior.usageReservationId) : null;
          if (prior.completedPhotoId || prior.status === "completed" || held?.status === "reserved" || !held) { pendingOperations.add(operationId); results[index] = { uploadSessionId: prior._id, created: false }; continue; }
          const deletion = await ctx.db.query("sessionDeletionJobs").withIndex("by_session", q => q.eq("sessionId", prior._id)).order("desc").first();
          if (deletion?.status === "pending") throw new ConvexError({ code: "OPERATION_CONFLICT", message: "This upload is being cleaned up. Use a new operationId." });
          const missing = Math.max(0, held.bytes - (prior.quarantinedBytes ?? 0));
          bytes += missing; newSizes.push({ bytes: missing, countUpload: false }); pendingOperations.add(operationId); valid.push({ index, file, fresh: false }); continue;
        }
        assertAudioCap(original.mediaKind, file.audioKind, original.sizeBytes, info.site, info.override);
        const sizeFailure = fileSizeFailure(original.mediaKind, original.sizeBytes, info.site, info.override);
        if (sizeFailure) throw new ConvexError(sizeFailure);
        if (!file.operationId && info.effective.enforcement === "on") throw new ConvexError({ code: "OPERATION_ID_REQUIRED", message: "Send an operationId and retry this upload." });
        for (const key of [file.originalStorageKey, ...(file.derivativeUploads ?? []).map(d => d.storageKey)]) if (await claimedUploadObject(ctx, key)) throw new ConvexError({ code: "OPERATION_CONFLICT", message: "This storage object is already registered to another operation." });
        const keys = [file.originalStorageKey, ...(file.derivativeUploads ?? []).map(d => d.storageKey)];
        if (keys.some(key => pendingKeys.has(key)) || new Set(keys).size !== keys.length) throw new ConvexError({ code: "OPERATION_CONFLICT", message: "A stored object belongs to one upload in this batch." });
        for (const key of keys) pendingKeys.add(key);
        const held = await ctx.db.query("uploadReservations").withIndex("by_owner_key", q => q.eq("ownerId", info.ownerId).eq("key", operationId)).unique();
        if (held?.status === "reserved") heldBytes += held.bytes;
        else newSizes.push({ bytes: file.expectedSizeBytes + (file.derivativeUploads ?? []).reduce((sum, d) => sum + d.expectedSizeBytes, 0), countUpload: !held });
        bytes += file.expectedSizeBytes + (file.derivativeUploads ?? []).reduce((sum, d) => sum + d.expectedSizeBytes, 0);
        pendingOperations.add(operationId); valid.push({ index, file, fresh: true });
      } catch (error) { const refusal = refusalOf(error); if (refusal) await recordRefusalActivity(ctx, file.householdId, refusal, file.apiActor); results[index] = { code: error instanceof ConvexError && typeof error.data === "object" ? String(error.data?.code ?? "INVALID_FILE") : "INVALID_FILE", error: error instanceof ConvexError && typeof error.data === "object" ? String(error.data?.message ?? "Invalid media.") : error instanceof Error ? error.message : "Invalid media." }; }
    }
    await checkBatchAdmission(ctx, args.files[0].householdId, bytes, valid.length, args.requestBytes, heldBytes, newSizes);
    for (const { index, file, fresh } of valid) results[index] = { uploadSessionId: await createSession(ctx, file), created: true, fresh };
    return results;
  }
export const batchValidator = v.object(batchSessionArgs);
export const createUploadBatch = aiMutation({ args: batchSessionArgs, handler: createBatch });
export const tryCreateUploadBatch = aiMutation({ args: batchSessionArgs, handler: async (ctx, args) => { try { return { results: await createBatch(ctx, args) }; } catch (error) { const refusal = refusalOf(error); if (!refusal) throw error; if (args.files[0]) await recordRefusalActivity(ctx, args.files[0].householdId, refusal, args.files[0].apiActor); if (refusal.code === "USAGE_LIMIT_REACHED" && args.files[0]) { const info = await limitsFor(ctx, args.files[0].householdId); await recordLimitEvent(ctx, { ownerId: info.ownerId, at: Date.now(), mode: "on", source: "batch", limit: refusal.limit, used: refusal.used, cap: refusal.cap, requested: refusal.requested, remaining: refusal.remaining }); } return { refusal }; } } });

export const tryCreateUploadSession = aiMutation({ args: createSessionArgs, handler: async (ctx, args) => {
  try { return { uploadSessionId: await createSession(ctx, args) }; }
  catch (error) { const refusal = refusalOf(error); if (!refusal) throw error;
    const info = await limitsFor(ctx, args.householdId);
    await recordRefusalActivity(ctx, args.householdId, refusal, args.apiActor);
    if (refusal.code === "USAGE_LIMIT_REACHED") await recordLimitEvent(ctx, { ownerId: info.ownerId, at: Date.now(), mode: "on", source: "begin", limit: refusal.limit, used: refusal.used, cap: refusal.cap, requested: refusal.requested, remaining: refusal.remaining });
    return { refusal };
  }
} });

export const startFinalize = aiMutation({ args: { householdId: v.id("households"), moveId: v.id("moves"), uploadSessionId: uploadSessionIdValidator, apiActor: v.optional(apiPhotoActorValidator) }, handler: async (ctx, args) => {
    if (args.apiActor) {
      const auth = args.apiActor.uploadAuthorization;
      await requireAiUploadSession(ctx, { allowOrdinary: !auth, actorUserId: args.apiActor.createdByUserId, principal: auth?.principal, token: auth?.uploadSessionId ? auth.token : undefined, uploadSessionId: args.uploadSessionId, moveId: args.moveId, householdId: args.householdId });
    }

  if (args.apiActor) await assertMoveInHousehold(ctx, args); else { await requirePersonConnectionManagement(ctx); await requireMovePermission(ctx, args.householdId, args.moveId, "inventory:edit"); }
  const session = await ctx.db.get(args.uploadSessionId);
  if (!session || session.householdId !== args.householdId || session.moveId !== args.moveId || (session.status !== "authorized" && !session.completedPhotoId)) throw new ConvexError("Upload session is not active.");
  if (!session.completedPhotoId) await ctx.db.patch(session._id, { processingUntil: Date.now() + 10 * 60 * 1000 });
} });

// Only the server-side batch coordinator calls this for admitted items it never
// dispatched. No signed PUT URL has been handed to a caller for this slot.
export const discardUnstartedBatchItem = internalMutation({
  args: { householdId: v.id("households"), moveId: v.id("moves"), sessionId: v.id("photoUploadSessions"), fresh: v.boolean() },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    if (!session || session.householdId !== args.householdId || session.moveId !== args.moveId || session.completedPhotoId || session.status !== "authorized") return;
    if (args.fresh) await releaseUpload(ctx, session.usageReservationId);
    else await closeUploadReservation(ctx, session);
    await ctx.db.patch(session._id, { status: "failed", failureCode: "BATCH_STOPPED", failureReason: "Batch stopped before this item was transferred.", ...(args.fresh ? { cleanupCompletedAt: Date.now() } : {}) });
  },
});

function assertAudioCap(mediaKind: string, kind: "audio" | "voicenote" | undefined, bytes: number, site: LimitSettings | null, override: LimitSettings | null) {
  if (mediaKind !== "audio") return;
  const audioKind = kind ?? "audio";
  const cap = Math.min(effectiveFileCap(audioKind, siteDefaults, site, override)!, transportLimits.audio);
  const refusal = checkFileSize(audioKind, bytes, cap);
  if (refusal) throw new ConvexError(refusal);
}
export const audioDurationPolicy = internalQuery({ args: { householdId: v.id("households") }, handler: async (ctx, args) => {
  const info = await limitsFor(ctx, args.householdId);
  return info.override?.voiceNoteMaxSeconds ?? info.site?.voiceNoteMaxSeconds ?? voiceNoteMaxSeconds;
} });
export const markAudioValidated = internalMutation({ args: { uploadAuthorization: v.optional(uploadAuthorizationValidator), uploadSessionId: uploadSessionIdValidator, versionId: v.optional(v.string()), durationSeconds: v.optional(v.number()) }, handler: async (ctx, args) => {
  if (args.uploadAuthorization) await requireAiUploadSession(ctx, { principal: args.uploadAuthorization.principal, token: args.uploadAuthorization.token, uploadSessionId: args.uploadSessionId });
  const session = await ctx.db.get(args.uploadSessionId);
  if (!session || session.status !== "authorized") throw new ConvexError("Upload session is not active.");
  await ctx.db.patch(session._id, { audioValidated: true, audioVersionId: args.versionId, audioDurationSeconds: args.durationSeconds });
} });

export const audioStorageUrl = internalAction({ args: { token: v.string() }, handler: async (ctx, args): Promise<{ url: string; length: number; mimeType: string }> => {
  const photo = await ctx.runQuery(internal.audioPlayback.resolve, args);
  const url = await getSignedUrl(b2Client(), new GetObjectCommand({ Bucket: photo.originalBucket ?? requireB2Config().bucketName, Key: photo.originalStorageKey, VersionId: photo.audioVersionId }), { expiresIn: displayUrlTtlSeconds });
  return { url, length: photo.sizeBytes, mimeType: photo.mimeType };
} });
