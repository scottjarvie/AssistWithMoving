import { oauthClientIdFromClaims } from "./lib/mcpClientIdentity";
import { refusalOf, aiRefusal, type UploadRefusal } from "./lib/usageLimits/refusal";
import { utf8Bytes } from "./lib/usageLimits/core";
import { aiMutation, publicationArgs } from "./lib/sharedPublishing";
// OAuth MCP gateway IMAGE tools — multi-image in both directions.
//   get_images: pull many photos at once (short-lived display URLs).
//   add_images: upload original bytes and attach each
//               to an item / box / space / room.
// Gateway tools have no ctx.auth, so we resolve permission from caller.subject
// via the bridge in a helper query, then reuse the existing photo pipeline
// (photos.getDisplayUrl / initUpload / finalizeUpload), which trust the
// household/move ids we pass after that check. Guarded photo pulls use a
// separate Node action for DNS-pinned HTTPS.
import type { GenericActionCtx } from "convex/server";
import { ConvexError, v } from "convex/values";
import { mcpCallerValidator } from "convex-mcp-gateway";

import { photoPullInputFields } from "./lib/aiPhotoInput";
import { photoReadBack } from "./lib/aiPhotoReceipt";
import { uploadTarget, uploadTargetValidator } from "./lib/aiUploadSession";
import { sha256Hex } from "./lib/aiUploadCaps";
import { internal } from "./_generated/api";
import type { DataModel, Doc, Id } from "./_generated/dataModel";
import { internalAction, internalQuery, type ActionCtx } from "./_generated/server";
import {
  type EvidenceSkipReason,
  INLINE_IMAGE_LIMIT,
  PER_IMAGE_BYTE_BUDGET,
  TOTAL_BYTE_BUDGET,
  batchNote,
  classifyDeliveryFailure,
  explainSkip,
  moreActionableReason,
  variantAttemptOrder,
} from "./lib/mcpEvidenceMedia";
import { mcpPrincipalValidator, requireMcpMove, type McpPrincipal } from "./lib/mcpGrantAccess";
import { aiMediaUrl, signMediaCapability } from "./lib/aiMediaCapability";
import { requireMoveForSubject } from "./lib/mcpIdentity";
import {
  assertOAuthImageBytes,
  assertOAuthImageSource,
} from "./lib/mcpMediaIngress";
import { imageDimensions } from "./lib/mediaStorage";
import type { PhotoDerivativeDisplayVariant } from "./lib/photoDelivery";
import { canViewPhotoAssets } from "./lib/photoVisibility";
import { patchItemPhoto } from "./lib/spacePhotoCount";

const imageFilterValidator = v.object({
  // Pull specific photos by id — e.g. the mediaPhotoIds on a queue capture that
  // isn't an item/box/room yet (the only way to view an unprocessed capture's
  // photos). Takes precedence over the other filters when present.
  photoIds: v.optional(v.array(v.id("itemPhotos"))),
  itemId: v.optional(v.id("items")),
  boxId: v.optional(v.id("boxes")),
  spaceId: v.optional(v.id("moveSpaces")),
  transportId: v.optional(v.id("transportResources")),
  transportZoneId: v.optional(v.id("transportZones")),
  room: v.optional(v.string()),
  all: v.optional(v.boolean()),
});

// Bridge-auth + collect the in-scope photo ids for a filter. Actions can't touch
// ctx.db, so the action calls this query first.
export const mcpResolvePhotosArgs = {
  ...publicationArgs,
  caller: mcpCallerValidator,
  householdId: v.id("households"),
  moveId: v.id("moves"),
  filter: imageFilterValidator,
  limit: v.optional(v.number()),
  cursor: v.optional(v.string()),
};
export const mcpResolvePhotos = internalQuery({
  args: mcpResolvePhotosArgs,
  handler: async (ctx, args) => {
    const policy = await requireMoveForSubject(
      ctx,
      args.caller.subject,
      args.householdId,
      args.moveId,
      "inventory:read",
    );
    const limit = Math.min(Math.max(1, Math.trunc(args.limit ?? 50)), 100);
    const filter = args.filter;
    const photos = ctx.db.query("itemPhotos");
    const indexed = filter.itemId ? photos.withIndex("by_item_created", q => q.eq("itemId", filter.itemId))
      : filter.boxId ? photos.withIndex("by_box_created", q => q.eq("boxId", filter.boxId))
      : filter.spaceId ? photos.withIndex("by_space_created", q => q.eq("spaceId", filter.spaceId))
      : filter.transportZoneId ? photos.withIndex("by_transport_zone_created", q => q.eq("transportZoneId", filter.transportZoneId))
      : filter.transportId ? photos.withIndex("by_transport_resource_created", q => q.eq("transportResourceId", filter.transportId))
      : filter.room ? photos.withIndex("by_move_room_created", q => q.eq("moveId", args.moveId).eq("room", filter.room))
      : photos.withIndex("by_move_created", q => q.eq("moveId", args.moveId));
    if ((filter.photoIds?.length ?? 0) > 100) throw new ConvexError("Send at most 100 photo IDs per filter.");
    const requestedIds = filter.photoIds?.length ? [...new Set(filter.photoIds)] : null;
    const candidates = requestedIds
      ? await Promise.all(requestedIds.map(id => ctx.db.get(id)))
      : indexed.order("desc").filter(q => q.and(
        q.eq(q.field("householdId"), args.householdId), q.eq(q.field("moveId"), args.moveId),
        q.eq(q.field("archivedAt"), undefined),
      ));
    const rows = [];
    let totalCount = 0;
    let remaining = false;
    let pastCursor = !args.cursor;
    for await (const photo of candidates) {
      if (!photo || photo.householdId !== args.householdId || photo.moveId !== args.moveId ||
          photo.archivedAt !== undefined || !canViewPhotoAssets(photo, policy.visibility)) continue;
      totalCount++;
      if (!pastCursor) {
        if (photo._id === args.cursor) pastCursor = true;
      } else if (rows.length < limit) rows.push(photo);
      else remaining = true;
    }
    if (!pastCursor) throw new ConvexError("This photo cursor is no longer available. Start again from the first page.");
    return {
      nextCursor: remaining ? rows.at(-1)!._id : null,
      totalCount,
      photos: rows
      .map((p) => ({
        mediaKind: p.mediaKind ?? "image",
        photoId: p._id,
        caption: p.caption ?? null,
        sizeBytes: p.sizeBytes ?? null,
        mimeType: p.mimeType ?? null,
        uploadTransport: p.uploadTransport ?? null,
        uploadClient: p.uploadClient ?? null,
        attachedTo: p.itemId
          ? { kind: "item" as const, id: String(p.itemId) }
          : p.boxId
            ? { kind: "box" as const, id: String(p.boxId) }
            : p.spaceId
              ? { kind: "space" as const, id: String(p.spaceId) }
              : p.transportResourceId
                ? { kind: "transport" as const, id: String(p.transportResourceId) }
                : p.transportZoneId
                  ? { kind: "transportZone" as const, id: String(p.transportZoneId) }
                  : p.room
                    ? { kind: "room" as const, id: p.room }
                    : { kind: "move" as const, id: String(args.moveId) },
      })),
    };
  },
});

// ---- get_images ------------------------------------------------------------
export const getImagesArgs = {
  ...publicationArgs,
  caller: mcpCallerValidator,
  householdId: v.id("households"),
  moveId: v.id("moves"),
  filter: imageFilterValidator,
  limit: v.optional(v.number()),
  cursor: v.optional(v.string()),
  metadataOnly: v.optional(v.boolean()),
  // Display resolution: thumb 200px, card 600px (default), detail 1200px,
  // full 2400px. Use detail/full when the agent needs to read fine print.
  variant: v.optional(
    v.union(
      v.literal("thumb"),
      v.literal("card"),
      v.literal("detail"),
      v.literal("full"),
    ),
  ),
};
// Encode bytes to base64 in the Convex runtime (chunked so a large buffer
// doesn't blow the argument spread). btoa is available in the default runtime.
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

// get_images returns photos as NATIVE inline MCP image blocks — the gateway is
// patched (patches/convex-mcp-gateway+0.4.0.patch) to ship a tool's
// `__mcpContent` array verbatim, so the model SEES the picture in the tool
// result. The server fetches the bytes itself, so it works even when the
// caller's sandbox can't reach the image host (the original failure: a B2 URL
// the agent couldn't fetch). No storage URL ever crosses the boundary.
//
// Delivery is BUDGETED and every omission carries a REASON (see
// lib/mcpEvidenceMedia.ts). Real photos are big: an unbounded batch of `full`
// derivatives can exceed the Convex result limit and fail the entire call, and
// a photo that silently vanishes leaves an AI unable to tell "no photo" from
// "still processing" from "you asked for too much". So an oversized photo steps
// down the size ladder before it is dropped, the batch stops at a total ceiling
// rather than bursting, and anything left out is listed with a sentence saying
// what to do next.

/** One photo's delivery outcome. Bytes, or a reason there are none. */
type DeliveryOutcome =
  | {
      ok: true;
      bytes: Uint8Array;
      mimeType: string;
      servedVariant: PhotoDerivativeDisplayVariant;
    }
  | { ok: false; reason: EvidenceSkipReason };

/**
 * Fetch one photo's bytes, stepping down the size ladder while it does not fit
 * the per-image ceiling or what is left of the batch budget. Returns the first
 * size that fits, or the reason the photo could not be delivered at any size.
 */
async function deliverOnePhoto(
  ctx: GenericActionCtx<DataModel>,
  args: {
    householdId: Id<"households">;
    moveId: Id<"moves">;
    photoId: Id<"itemPhotos">;
    subject: string;
  },
  requestedVariant: PhotoDerivativeDisplayVariant,
  remainingBudgetBytes: number,
): Promise<DeliveryOutcome> {
  let failure: EvidenceSkipReason | null = null;
  const note = (reason: EvidenceSkipReason) => {
    failure = failure ? moreActionableReason(failure, reason) : reason;
  };

  for (const variant of variantAttemptOrder(requestedVariant)) {
    let url: string;
    let declaredMimeType: string;
    try {
      // Bridge-authed: ctx.auth is null in the gateway, so use the
      // subject-authorized delivery path; then fetch the bytes server-side.
      const result = await ctx.runAction(
        internal.photos.getDisplayUrlForSubject,
        {
          householdId: args.householdId,
          moveId: args.moveId,
          photoId: args.photoId,
          variant,
          subject: args.subject,
        },
      );
      url = result.url;
      declaredMimeType = result.mimeType;
    } catch (error) {
      const classified = classifyDeliveryFailure(error);
      note(classified.reason);
      if (!classified.retrySmaller) {
        return { ok: false, reason: classified.reason };
      }
      continue;
    }

    let response: Response;
    try {
      response = await fetch(url);
    } catch {
      note("fetch_failed");
      continue;
    }
    if (!response.ok) {
      note("fetch_failed");
      continue;
    }

    // Trust a declared length enough to skip downloading something we already
    // know we would throw away.
    const declaredLength = Number(response.headers.get("content-length"));
    const ceiling = Math.min(PER_IMAGE_BYTE_BUDGET, remainingBudgetBytes);
    if (Number.isFinite(declaredLength) && declaredLength > ceiling) {
      note(
        declaredLength > PER_IMAGE_BYTE_BUDGET ? "too_large" : "budget_exhausted",
      );
      continue;
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > PER_IMAGE_BYTE_BUDGET) {
      note("too_large");
      continue;
    }
    if (bytes.byteLength > remainingBudgetBytes) {
      note("budget_exhausted");
      continue;
    }

    return {
      ok: true,
      bytes,
      mimeType:
        response.headers.get("content-type")?.split(";")[0]?.trim() ||
        declaredMimeType ||
        "image/webp",
      servedVariant: variant,
    };
  }

  return { ok: false, reason: failure ?? "delivery_unavailable" };
}

export const getImages = internalAction({
  args: getImagesArgs,
  handler: async (
    ctx,
    args,
  ): Promise<{
    __mcpContent: Array<Record<string, unknown>>;
  }> => {
    const variant = args.variant ?? "card";
    const cap = args.metadataOnly ? Math.min(args.limit ?? 24, 100) : Math.min(args.limit ?? 6, INLINE_IMAGE_LIMIT);
    const { photos, nextCursor, totalCount } = await ctx.runQuery(internal.mcpToolsImages.mcpResolvePhotos, {
      caller: args.caller,
      householdId: args.householdId,
      moveId: args.moveId,
      filter: args.filter,
      limit: cap,
      cursor: args.cursor,
    });
    if (args.metadataOnly) {
      return { __mcpContent: [{ type: "text", text: JSON.stringify({ photos, nextCursor, totalCount }) }] };
    }

    const imageBlocks: Array<Record<string, unknown>> = [];
    const delivered: Array<{
      photoId: string;
      caption: string | null;
      attachedTo: { kind: string; id: string };
      servedVariant: PhotoDerivativeDisplayVariant;
      bytes: number;
    }> = [];
    const skipped: Array<{
      photoId: string;
      caption: string | null;
      attachedTo: { kind: string; id: string };
      reason: EvidenceSkipReason;
      explanation: string;
    }> = [];

    let spentBytes = 0;
    let budgetExhausted = false;

    const audio: Array<Record<string, unknown>> = [];
    for (const p of photos) {
      if (p.mediaKind === "audio") {
        try {
          const playback = await ctx.runMutation(internal.audioPlayback.mint, { photoId: p.photoId, subject: args.caller.subject, clientId: oauthClientIdFromClaims(args.caller.claims), agent: true });
          audio.push({ photoId: p.photoId, ...playback, instruction: "Listen to this private audio attachment. No transcript is available; transcription is not automatic." });
        } catch { audio.push({ photoId: p.photoId, unavailable: true, instruction: "Audio is unavailable to this connection. Recheck your evidence permission." }); }
        continue;
      }
      const remaining = TOTAL_BYTE_BUDGET - spentBytes;
      // Nothing useful is left to spend: stop fetching rather than burning
      // round trips on photos that cannot fit.
      const outcome: DeliveryOutcome =
        remaining <= 0
          ? { ok: false, reason: "budget_exhausted" }
          : await deliverOnePhoto(
              ctx,
              {
                householdId: args.householdId,
                moveId: args.moveId,
                photoId: p.photoId as Id<"itemPhotos">,
                subject: args.caller.subject,
              },
              variant,
              remaining,
            );

      if (outcome.ok) {
        spentBytes += outcome.bytes.byteLength;
        imageBlocks.push({
          type: "image",
          data: bytesToBase64(outcome.bytes),
          mimeType: outcome.mimeType,
        });
        delivered.push({
          photoId: String(p.photoId),
          caption: p.caption,
          attachedTo: p.attachedTo,
          servedVariant: outcome.servedVariant,
          bytes: outcome.bytes.byteLength,
        });
        continue;
      }

      if (outcome.reason === "budget_exhausted") budgetExhausted = true;
      skipped.push({
        photoId: String(p.photoId),
        caption: p.caption,
        attachedTo: p.attachedTo,
        reason: outcome.reason,
        explanation: explainSkip(outcome.reason),
      });
    }

    const text = {
      moveId: String(args.moveId),
      nextCursor,
      totalCount,
      requestedVariant: variant,
      returned: imageBlocks.length,
      skippedCount: skipped.length,
      budget: {
        bytesReturned: spentBytes,
        batchLimitBytes: TOTAL_BYTE_BUDGET,
        perImageLimitBytes: PER_IMAGE_BYTE_BUDGET,
        maxImagesPerCall: INLINE_IMAGE_LIMIT,
      },
      note: batchNote({
        returned: imageBlocks.length,
        skipped: skipped.length,
        budgetExhausted,
      }),
      audio,
      audioReturned: audio.filter(item => !item.unavailable).length,
      images: delivered,
      skipped,
    };

    return {
      __mcpContent: [
        { type: "text", text: JSON.stringify(text, null, 2) },
        ...imageBlocks,
      ],
    };
  },
});

// ---- add_images ------------------------------------------------------------
const imageInputValidator = v.object({
  url: v.optional(v.string()),
  base64: v.optional(v.string()),
  mimeType: v.optional(v.string()),
  caption: v.optional(v.string()),
  attachTo: v.optional(
    v.object({
      itemId: v.optional(v.id("items")),
      boxId: v.optional(v.id("boxes")),
      spaceId: v.optional(v.id("moveSpaces")),
      transportResourceId: v.optional(v.id("transportResources")),
      transportZoneId: v.optional(v.id("transportZones")),
      room: v.optional(v.string()),
    }),
  ),
});
export const addImagesArgs = {
  operationId: v.optional(v.string()),
  ...publicationArgs,
  caller: mcpCallerValidator,
  householdId: v.id("households"),
  moveId: v.id("moves"),
  ...photoPullInputFields,
  images: v.optional(v.array(imageInputValidator)),
};

// Permission gate for the upload action (actions can't read ctx.db).
export const mcpAssertMoveEditableArgs = {
  ...publicationArgs,
  caller: mcpCallerValidator,
  householdId: v.id("households"),
  moveId: v.id("moves"),
};
export const mcpAssertMoveEditable = internalQuery({
  args: mcpAssertMoveEditableArgs,
  handler: async (ctx, args) => {
    const policy = await requireMoveForSubject(
      ctx,
      args.caller.subject,
      args.householdId,
      args.moveId,
      "inventory:edit",
    );
    return { ok: true, userId: policy.actor.userId };
  },
});

function bytesFromBase64(b64: string): Uint8Array {
  const clean = b64.includes(",") ? b64.slice(b64.indexOf(",") + 1) : b64;
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export const addImages = internalAction({
  args: addImagesArgs,
  handler: async (
    ctx,
    args,
  ): Promise<{
    results: Array<{ photoId: string | null; ok: boolean; error?: string; code?: string; readBack?: unknown }>;
    storage?: Awaited<ReturnType<typeof import("./usageLimits").summaryFor>>;
    uploadLimits?: Awaited<ReturnType<typeof import("./usageLimits").uploadPolicy>>;
    isError?: boolean; structuredContent?: UploadRefusal;
    content?: Array<{ type: "text"; text: string }>;
  }> => {
    const { userId } = await ctx.runQuery(
      internal.mcpToolsImages.mcpAssertMoveEditable,
      {
        caller: args.caller,
        householdId: args.householdId,
        moveId: args.moveId,
      },
    );
    // Bridge-authed: ctx.auth is null in the gateway, so the upload pipeline
    // can't run its ctx.auth permission check. We already authorized via the
    // subject bridge above, so pass the resolved user as the API actor to the
    // internal-only *ForActor entry points (these skip the ctx.auth check).
    const apiActor = { apiKeyId: "mcp-oauth", createdByUserId: userId, oauthCaller: args.caller, acknowledgeContactDetails: args.acknowledgeContactDetails, restorePrivately: args.restorePrivately };

    const clientId = oauthClientIdFromClaims(args.caller.claims);
    const pullScope = clientId ? {
      principal: { subject: args.caller.subject, issuer: String(args.caller.claims?.iss ?? ""), clientId },
      legacy: true as const, householdId: args.householdId, moveId: args.moveId,
    } : null;
    const images = args.images ?? [];
    const isPull = args.file !== undefined || args.files !== undefined || args.url !== undefined || args.mode !== undefined;
    if (isPull) {
      if (args.images || !pullScope || !args.operationId) throw new ConvexError("Supply file, files or url with an operationId and a verified connection.");
      const { file, files, mode, url, sha256, mimeType, caption, attachTo } = args;
      return await ctx.runAction(internal.aiPhotoPull.attach, {
        ...pullScope, operationId: args.operationId, file, files, mode, url, sha256, mimeType, caption, attachTo,
      });
    }
    if (!args.images) throw new ConvexError("Supply images, file, files or url.");

    const policy = await ctx.runQuery(internal.usageLimits.policyInternal, { householdId: args.householdId });
    if (!args.operationId && policy.requiresOperationId) return { ...aiRefusal({ code: "OPERATION_ID_REQUIRED", message: "Send an operationId and reuse it when retrying this batch." }), results: images.map(() => ({ photoId: null, ok: false })), storage: await ctx.runQuery(internal.usageLimits.summaryInternal, { householdId: args.householdId }) };
    const operationId = args.operationId ?? crypto.randomUUID();
    const results: Array<{ photoId: string | null; ok: boolean; error?: string; code?: string; readBack?: unknown }> = images.map(() => ({ photoId: null, ok: false }));
    const prepared: Array<{ index: number; image: typeof images[number]; bytes: Uint8Array; mimeType: string; dims: { width: number; height: number }; operationId: string }> = [];
    for (const [index, image] of images.entries()) {
      try {
        if (image.url && !image.base64) {
          if (!pullScope) throw new ConvexError("Connect with a verified OAuth client to fetch photos.");
          const { results: lanes } = await ctx.runAction(internal.aiPhotoPull.attach, {
            ...pullScope, mode: "fetch_url", operationId: JSON.stringify([operationId, index]),
            url: image.url, mimeType: image.mimeType, caption: image.caption, attachTo: image.attachTo,
          });
          results[index] = lanes[0];
          continue;
        }
        assertOAuthImageSource(image);
        const bytes = bytesFromBase64(image.base64!);
        const mimeType = assertOAuthImageBytes(bytes, image.mimeType);
        const dims = imageDimensions(bytes, mimeType);
        if (!dims) throw new ConvexError("Could not read image dimensions.");
        prepared.push({ index, image, bytes, mimeType, dims, operationId: `${operationId}:${index}` });
      } catch (error) {
        results[index] = { photoId: null, ok: false, error: !image.url && error instanceof ConvexError
          ? error.message : "Moving could not confirm this attachment." };
      }
    }
    if (!prepared.length) return { results };
    let admissions: Array<{ uploadSessionId?: Id<"photoUploadSessions">; error?: string; code?: string; created?: boolean }>;
    try {
      const admissionResult = await ctx.runMutation(internal.photos.tryCreateUploadBatch, {
        requestBytes: utf8Bytes(images),
        files: prepared.map(p => ({ householdId: args.householdId, moveId: args.moveId, ...p.image.attachTo, operationId: p.operationId, originalStorageKey: `moves/${args.moveId}/photos/${crypto.randomUUID()}`, originalBucket: process.env.B2_BUCKET_NAME ?? "", expectedMimeType: p.mimeType, expectedSizeBytes: p.bytes.byteLength, derivativeUploads: [], expiresAt: Date.now() + 15 * 60 * 1000, apiActor })),
      });
      if (admissionResult.refusal) return { ...aiRefusal(admissionResult.refusal), results, storage: await ctx.runQuery(internal.usageLimits.summaryInternal, { householdId: args.householdId }) };
      admissions = admissionResult.results!;
    } catch (error) {
      // Local synthetic calls retain ConvexError data; the mutation also provides
      // a non-throwing typed admission envelope for remote action boundaries.
      const refusal = refusalOf(error); if (!refusal) throw error;
      return { ...aiRefusal(refusal), results, storage: await ctx.runQuery(internal.usageLimits.summaryInternal, { householdId: args.householdId }) };
    }
    for (const [position, p] of prepared.entries()) {
      const admission = admissions[position];
      if (!admission.uploadSessionId) { results[p.index] = { photoId: null, ok: false, error: admission.error, code: admission.code }; continue; }
      const sha256 = await sha256Hex(Uint8Array.from(p.bytes));
      let uploadSessionId: Id<"photoUploadSessions"> | undefined;
      try {
        const init = await ctx.runAction(internal.photos.initUploadForActor, { householdId: args.householdId, moveId: args.moveId, ...p.image.attachTo, operationId: p.operationId, mimeType: p.mimeType, sizeBytes: p.bytes.byteLength, apiActor });
        if (init.refusal) return { ...aiRefusal(init.refusal), results, storage: init.storage };
        uploadSessionId = init.uploadSessionId as Id<"photoUploadSessions">;
        if (init.replayedPhotoId) {
          const readBack = await ctx.runQuery(internal.mcpToolsImages.readAttachedPhoto, {
            householdId: args.householdId, moveId: args.moveId, photoId: init.replayedPhotoId as Id<"itemPhotos">,
            attachTo: p.image.attachTo, caller: args.caller,
          });
          results[p.index] = { photoId: init.replayedPhotoId, ok: Boolean(readBack), readBack };
          continue;
        }
        const put = init.alreadyUploaded ? { ok: true, status: 200 } : await fetch(init.uploadUrl, { method: "PUT", headers: init.headers, body: new Blob([p.bytes.buffer as ArrayBuffer], { type: p.mimeType }) });
        if (!put.ok) throw new ConvexError(`upload PUT failed (${put.status})`);
        const finalized = await ctx.runAction(internal.photos.finalizeUploadForActor, { householdId: args.householdId, moveId: args.moveId, uploadSessionId, width: p.dims.width, height: p.dims.height, caption: p.image.caption, source: "mcp", originalHash: init.alreadyUploaded ? undefined : sha256, uploadTransport: "inline_base64", uploadClient: clientId ?? undefined, apiActor });
        if (finalized.refusal) return { ...aiRefusal(finalized.refusal), results, storage: finalized.storage };
        const readBack = await ctx.runQuery(internal.mcpToolsImages.readAttachedPhoto, {
          householdId: args.householdId, moveId: args.moveId, photoId: finalized.photoId as Id<"itemPhotos">,
          attachTo: p.image.attachTo, caller: args.caller,
        });
        results[p.index] = { photoId: finalized.photoId, ok: Boolean(readBack), readBack };
      } catch (error) {
        if (uploadSessionId && admission.created) await ctx.runMutation(internal.photos.markUploadSessionFailed, { householdId: args.householdId, moveId: args.moveId, uploadSessionId, apiActor });
        const permissionLost = error instanceof ConvexError && typeof error.data === "object" && error.data?.code === "INVALID_UPLOAD";
        results[p.index] = { photoId: null, ok: false, error: permissionLost
          ? "This upload is no longer available to the current connection."
          : "Moving could not confirm this attachment. Keep the original and retry the same operation." };
      }
    }
    return { results, uploadLimits: await ctx.runQuery(internal.usageLimits.policyInternal, { householdId: args.householdId }), storage: await ctx.runQuery(internal.usageLimits.summaryInternal, { householdId: args.householdId }) };
  },
});

// ---- attach_photos ---------------------------------------------------------
// Re-attach EXISTING photos (by id) to an item / box / room / transport. Lets an
// agent file a queued capture's already-uploaded photos onto the room or
// transport its queue entry targets. Mirrors photos.updateEvidence's
// target-setting over the subject bridge.
export const readAttachedPhoto = internalQuery({
  args: { ...mcpAssertMoveEditableArgs, photoId: v.id("itemPhotos"), attachTo: v.optional(uploadTargetValidator) },
  handler: async (ctx, args) => {
    const { visibility } = await requireMoveForSubject(ctx, args.caller.subject, args.householdId, args.moveId, "inventory:edit");
    const photo = await ctx.db.get(args.photoId);
    if (!photo || !canViewPhotoAssets(photo, visibility)) return null;
    return photoReadBack(photo, { ...args, target: uploadTarget(args.attachTo) });
  },
});
export const attachPhotosArgs = {
  ...publicationArgs,
  caller: mcpCallerValidator,
  householdId: v.id("households"),
  moveId: v.id("moves"),
  photoIds: v.array(v.id("itemPhotos")),
  attachTo: uploadTargetValidator,
};
export const attachPhotos = aiMutation({
  args: attachPhotosArgs,
  handler: async (ctx, args) => {
    const { visibility } = await requireMoveForSubject(
      ctx,
      args.caller.subject,
      args.householdId,
      args.moveId,
      "inventory:edit",
    );

    // Validate any provided target belongs to this move AND isn't
    // archived/deleted (no cross-tenant refs, no re-filing onto dead targets).
    // Mirrors photos.assertPhotoTargets' per-type guards.
    const t = args.attachTo;
    if (t.itemId) {
      const item = await ctx.db.get(t.itemId);
      if (!item || item.moveId !== args.moveId || item.deletedAt) {
        throw new ConvexError("Target item is not part of this move.");
      }
    }
    if (t.boxId) {
      const box = await ctx.db.get(t.boxId);
      if (!box || box.moveId !== args.moveId || box.archivedAt) {
        throw new ConvexError("Target box is not part of this move.");
      }
    }
    if (t.spaceId) {
      const space = await ctx.db.get(t.spaceId);
      if (
        !space ||
        space.moveId !== args.moveId ||
        space.status === "archived"
      ) {
        throw new ConvexError("Target room is not part of this move.");
      }
    }
    if (t.transportResourceId) {
      const resource = await ctx.db.get(t.transportResourceId);
      if (
        !resource ||
        resource.moveId !== args.moveId ||
        resource.archivedAt
      ) {
        throw new ConvexError("Target transport is not part of this move.");
      }
    }
    if (t.transportZoneId) {
      const zone = await ctx.db.get(t.transportZoneId);
      if (!zone || zone.moveId !== args.moveId || zone.archivedAt) {
        throw new ConvexError("Target transport zone is not part of this move.");
      }
    }

    const now = Date.now();
    const results: Array<{ photoId: string; ok: boolean; error?: string; readBack?: unknown }> = [];
    for (const photoId of args.photoIds) {
      const photo = await ctx.db.get(photoId);
      if (
        !photo ||
        photo.householdId !== args.householdId ||
        photo.moveId !== args.moveId ||
        photo.archivedAt
      ) {
        results.push({
          photoId: String(photoId),
          ok: false,
          error: "Photo not found in this move.",
        });
        continue;
      }
      const patch: Partial<Doc<"itemPhotos">> = { updatedAt: now };
      if (t.itemId !== undefined) patch.itemId = t.itemId;
      if (t.boxId !== undefined) patch.boxId = t.boxId;
      if (t.spaceId !== undefined) patch.spaceId = t.spaceId;
      if (t.transportResourceId !== undefined) {
        patch.transportResourceId = t.transportResourceId;
      }
      if (t.transportZoneId !== undefined) {
        patch.transportZoneId = t.transportZoneId;
      }
      if (t.room !== undefined) patch.room = t.room.trim() || undefined;
      await patchItemPhoto(ctx, photo, patch);
      results.push({ photoId: String(photoId), ok: true, readBack: photoReadBack(await ctx.db.get(photoId), { ...args, visibility }) });
    }
    return { results };
  },
});

const thumbTarget = v.object({
  kind: v.union(v.literal("item"), v.literal("box"), v.literal("space")),
  id: v.string(),
});

export const resolveMainThumbs = internalQuery({
  args: { principal: mcpPrincipalValidator, moveId: v.id("moves"), targets: v.array(thumbTarget) },
  handler: async (ctx, args) => {
    const { move, policy } = await requireMcpMove(ctx, args.principal, args.moveId, "inventory:read", "moving.evidence.read");
    const ids = await Promise.all(args.targets.map(async ({ kind, id }) => {
      const photoQuery = ctx.db.query("itemPhotos");
      const itemId = kind === "item" ? ctx.db.normalizeId("items", id) : null;
      const boxId = kind === "box" ? ctx.db.normalizeId("boxes", id) : null;
      const spaceId = kind === "space" ? ctx.db.normalizeId("moveSpaces", id) : null;
      const indexed = itemId ? photoQuery.withIndex("by_item_created", q => q.eq("itemId", itemId))
        : boxId ? photoQuery.withIndex("by_box_created", q => q.eq("boxId", boxId))
        : spaceId ? photoQuery.withIndex("by_space_created", q => q.eq("spaceId", spaceId))
        : null;
      if (!indexed) return null;
      const photos = indexed.order("desc").filter(q => q.and(
        q.eq(q.field("moveId"), move._id), q.eq(q.field("householdId"), move.householdId),
        q.eq(q.field("archivedAt"), undefined), q.neq(q.field("derivativeRefs.thumb"), undefined),
        q.neq(q.field("derivativeRefs.thumb"), q.field("originalStorageKey")),
      ));
      for await (const photo of photos) {
        if (canViewPhotoAssets(photo, policy.visibility)) return photo._id;
      }
      return null;
    }));
    return { householdId: move.householdId, ids };
  },
});

type ThumbTarget = { kind: "item" | "box" | "space"; id: string };

export async function mainThumbUrls(ctx: ActionCtx, principal: McpPrincipal, moveId: Id<"moves">, targets: ThumbTarget[]): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  if (!targets.length) return urls;
  try {
    const { householdId, ids } = await ctx.runQuery(internal.mcpToolsImages.resolveMainThumbs, { principal, moveId, targets });
    // Sign bounded groups so large legacy list pages do not fan out hundreds
    // of concurrent media actions.
    for (let offset = 0; offset < ids.length; offset += 12) {
      await Promise.all(ids.slice(offset, offset + 12).map(async (photoId, index) => {
        if (!photoId) return;
        try {
          const delivery = await ctx.runAction(internal.photos.getDisplayUrlForSubject, {
            householdId, moveId, photoId, subject: principal.subject, variant: "thumb", exactThumb: true,
          });
          const url = aiMediaUrl("/api/media/display");
          url.searchParams.set("token", await signMediaCapability("display", { source: delivery.url }, Math.min(delivery.expiresAt, Date.now() + 60_000)));
          urls.set(targets[offset + index].id, url.href);
        } catch { /* A missing derivative has a nullable thumbnail. */ }
      }));
    }
  } catch { /* Context-only grants may list records without reading evidence. */ }
  return urls;
}
