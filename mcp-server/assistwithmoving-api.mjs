import { mcpLimitText } from "../shared/usage-limits.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
const publicationInput = new AsyncLocalStorage();
export function withPublicationInput(input, work) { return publicationInput.run({ acknowledgeContactDetails: input?.acknowledgeContactDetails, restorePrivately: input?.restorePrivately }, work); }
import { randomUUID } from "node:crypto";

import { parseAllowedFileRoots } from "./media-ingress.mjs";
import {
  assistWithMovingImageDerivativeVariants,
  attachPhoto,
  finalizePhotoUpload,
  startPhotoUpload,
  uploadEvidenceFile,
  uploadEvidenceImage,
  uploadEvidenceImages,
} from "./uploads.mjs";

export { getApiCapabilities } from "./capabilities.mjs";
export {
  assistWithMovingImageDerivativeVariants,
  attachPhoto,
  finalizePhotoUpload,
  startPhotoUpload,
  uploadEvidenceFile,
  uploadEvidenceImage,
  uploadEvidenceImages,
};

// The `MOVINGMANIFEST_*` env vars were renamed to `ASSISTWITHMOVING_*`. Existing
// agent configs (Claude Desktop, Codex, shell profiles) still export the old
// names, so read the new name first and fall back to the old one.
function envSetting(env, suffix) {
  return env[`ASSISTWITHMOVING_${suffix}`] ?? env[`MOVINGMANIFEST_${suffix}`];
}

export function createApiConfig(env = process.env) {
  const baseUrl =
    envSetting(env, "API_BASE_URL") ?? "https://movingmanifest.com/api/v1";
  const apiKey = envSetting(env, "API_KEY");
  if (!apiKey) {
    throw new Error("ASSISTWITHMOVING_API_KEY is required.");
  }
  return {
    baseUrl: baseUrl.replace(/\/+$/g, ""),
    apiKey,
    mediaIngress: {
      transport: "stdio",
      allowedFileRoots: parseAllowedFileRoots(
        envSetting(env, "MCP_ALLOWED_FILE_ROOTS"),
      ),
    },
  };
}

export async function assistWithMovingRequest(
  config,
  { method = "GET", path, query, body, idempotencyKey }
) {
  if (method !== "GET" && publicationInput.getStore()) body = { ...body, ...removeUndefined(publicationInput.getStore()) };
  const url = new URL(`${config.baseUrl}/${path.replace(/^\/+/g, "")}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }

  const headers = {
    authorization: `Bearer ${config.apiKey}`,
  };
  const init = { method, headers };
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(removeUndefined(body));
  }
  if (method !== "GET") {
    headers["idempotency-key"] = idempotencyKey ?? randomUUID();
  }

  const response = await fetch(url, init);
  const contentType = response.headers.get("content-type") ?? "";
  const payload = contentType.includes("application/json")
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    const message =
      typeof payload === "object" && payload?.error?.message
        ? payload.error.message
        : `Assist With Moving API request failed with ${response.status}.`;
    const error = new Error(message);
    error.status = response.status;
    error.payload = payload;
    if (payload?.partialResults) error.partialResults = payload.partialResults;
    throw error;
  }

  return payload;
}

export async function assistWithMovingBinaryRequest(
  config,
  { method = "POST", path, query, bytes, mimeType, fileName, idempotencyKey }
) {
  const url = new URL(`${config.baseUrl}/${path.replace(/^\/+/g, "")}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }

  const headers = {
    authorization: `Bearer ${config.apiKey}`,
    "content-type": mimeType,
    "content-length": String(bytes.byteLength),
  };
  if (fileName) {
    headers["x-assistwithmoving-file-name"] = fileName;
  }
  if (method !== "GET") {
    headers["idempotency-key"] = idempotencyKey ?? randomUUID();
  }

  const response = await fetch(url, {
    method,
    headers,
    body: bytes,
  });
  const contentType = response.headers.get("content-type") ?? "";
  const payload = contentType.includes("application/json")
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    const message =
      typeof payload === "object" && payload?.error?.message
        ? payload.error.message
        : `Assist With Moving API request failed with ${response.status}.`;
    const error = new Error(message);
    error.status = response.status;
    error.payload = payload;
    if (payload?.partialResults) error.partialResults = payload.partialResults;
    throw error;
  }

  return payload;
}

// ---- inline image reading --------------------------------------------------
// Sign a short-lived display URL for one photo (MOVE-317 REST endpoint).
export async function getPhotoDisplayUrl(config, { moveId, photoId, variant }) {
  return assistWithMovingRequest(config, {
    method: "GET",
    path: `moves/${moveId}/photos/${photoId}/display-url`,
    query: { variant },
  });
}

// Fetch image bytes server-side and return them base64-encoded. The MCP SERVER
// reaches the image host (B2/Cloudflare) here, so the model never has to — the
// bytes ride the MCP transport as a native image, sidestepping any client-side
// egress allowlist.
export async function fetchImageAsBase64(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Image fetch failed (${response.status}).`);
  }
  const mimeType =
    response.headers.get("content-type")?.split(";")[0]?.trim() || "image/webp";
  const buffer = Buffer.from(await response.arrayBuffer());
  return { base64: buffer.toString("base64"), mimeType, bytes: buffer.byteLength };
}

function describePhotoAttachment(photo) {
  if (!photo) return null;
  if (photo.itemId) return { kind: "item", id: photo.itemId };
  if (photo.boxId) return { kind: "box", id: photo.boxId };
  if (photo.spaceId) return { kind: "space", id: photo.spaceId };
  if (photo.transportResourceId)
    return { kind: "transport", id: photo.transportResourceId };
  if (photo.transportZoneId)
    return { kind: "transportZone", id: photo.transportZoneId };
  if (photo.room) return { kind: "room", id: photo.room };
  return null;
}

const inlineImageVariants = ["thumb", "card", "detail", "full"];

// Resolve a photo set (by filter or explicit photoIds), then fetch each as
// base64. Returns pure data; the tool layer turns it into MCP image blocks.
export async function getInlineImages(config, input) {
  const moveId = input?.moveId;
  if (!moveId) throw new Error("moveId is required.");
  const variant = inlineImageVariants.includes(input?.variant)
    ? input.variant
    : "detail";
  const limit = Math.min(Math.max(Number(input?.limit) || 4, 1), 8);

  let selected = [];
  if (Array.isArray(input?.photoIds) && input.photoIds.length > 0) {
    selected = input.photoIds.slice(0, limit).map((photoId) => ({ photoId }));
  } else {
    const listing = await assistWithMovingRequest(config, {
      method: "GET",
      path: `moves/${moveId}/photos`,
      query: { limit: "250" },
    });
    const all = Array.isArray(listing?.data) ? listing.data : [];
    const match = (photo) => {
      if (input?.itemId) return photo.itemId === input.itemId;
      if (input?.boxId) return photo.boxId === input.boxId;
      if (input?.spaceId) return photo.spaceId === input.spaceId;
      if (input?.transportResourceId)
        return photo.transportResourceId === input.transportResourceId;
      if (input?.transportZoneId)
        return photo.transportZoneId === input.transportZoneId;
      if (input?.room) return photo.room === input.room;
      return true; // all
    };
    selected = all.filter(match).slice(0, limit);
  }

  const images = [];
  const audio = [];
  for (const photo of selected) {
    try {
      const urlResponse = await getPhotoDisplayUrl(config, {
        moveId,
        photoId: photo.photoId,
        variant,
      });
      const info = urlResponse?.data ?? urlResponse ?? {};
      if (info.mediaKind === "audio") {
        const origin = new URL(config.baseUrl).origin;
        audio.push({ photoId: photo.photoId, ...info, url: new URL(info.url, origin).href, transcript: info.transcript ?? null, instruction: "Listen to this private audio attachment. No automatic transcript is available." });
        continue;
      }
      if (!info.url) throw new Error("No display URL returned.");
      const fetched = await fetchImageAsBase64(info.url);
      images.push({
        photoId: photo.photoId,
        caption: photo.caption ?? null,
        attachedTo: describePhotoAttachment(photo),
        mimeType: fetched.mimeType || info.mimeType || "image/webp",
        servedVariant: info.servedVariant ?? variant,
        width: info.width ?? null,
        height: info.height ?? null,
        bytes: fetched.bytes,
        base64: fetched.base64,
      });
    } catch (error) {
      images.push({
        photoId: photo.photoId,
        error: error instanceof Error ? error.message : "Failed to load image.",
      });
    }
  }
  return { moveId, variant, requested: selected.length, images, audio };
}

export function textResult(data) {
  return {
    content: [
      {
        type: "text",
        text: typeof data === "string" ? data : JSON.stringify(data, null, 2),
      },
    ],
  };
}

export function toolErrorResult(error) {
  const refusal = error?.payload?.error ?? error?.data ?? error?.structuredContent;
  if (refusal?.code === "USAGE_LIMIT_REACHED") return { isError: true, structuredContent: refusal, content: [{ type: "text", text: (refusal.batchTotalUnknown ? mcpLimitText(refusal).replace("needs ", "needs at least ") + " The full batch total is unknown." : mcpLimitText(refusal)) }] };
  if (refusal?.code === "FILE_TOO_LARGE") return { isError: true, structuredContent: refusal, content: [{ type: "text", text: `${refusal.kind} file too large: ${refusal.got} bytes; maximum ${refusal.max} bytes.` }] };
  if (["AUDIO_TOO_LONG", "INVALID_AUDIO_CONTAINER", "AUDIO_HAS_VIDEO", "REQUEST_TOO_LARGE", "OPERATION_ID_REQUIRED", "OPERATION_CONFLICT"].includes(refusal?.code)) return { isError: true, structuredContent: refusal, content: [{ type: "text", text: refusal.message }] };
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify(
          {
            error: error instanceof Error ? error.message : "Tool failed.",
            status: error?.status,
            details: error?.payload,
          },
          null,
          2
        ),
      },
    ],
  };
}

export async function reduceConnection(config, input) {
  return await assistWithMovingRequest(config, {
    path: "/me/access",
    method: "POST",
    body: input,
  });
}

export async function getApiContext(config) {
  return await assistWithMovingRequest(config, {
    path: "/me",
  });
}

export async function listHouseholdMembers(config, input) {
  const response = await assistWithMovingRequest(config, {
    path: `/households/${input.householdId}/members`,
  });
  return response.data;
}

export async function addHouseholdMember(config, input) {
  const body = {
    email: input.email,
    role: input.role,
  };
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "POST",
        path: `/households/${input.householdId}/members`,
        body,
      },
      note: "If the target email does not have an account yet, Assist With Moving creates a pending invitation that activates when they sign in with that email.",
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/households/${input.householdId}/members`,
    body,
    idempotencyKey: input.idempotencyKey,
  });
}

export async function listMoves(config, input = {}) {
  return await assistWithMovingRequest(config, {
    path: "/moves",
    query: { limit: input.limit },
  });
}

export async function createMove(config, input) {
  if (input.dryRun) {
    return { dryRun: true, request: { method: "POST", path: "/moves", body: input } };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: "/moves",
    body: input,
  });
}

export async function setupMove(config, input) {
  const { idempotencyKey, ...body } = input;
  if (input.dryRun) {
    return {
      dryRun: true,
      request: { method: "POST", path: "/moves/setup", body },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: "/moves/setup",
    body,
    idempotencyKey,
  });
}

// Update an existing move's basics — name, status, route, dates, driving
// distance + travel time (MOVE-308). Mirrors the OAuth-gateway update_move tool
// over the REST PATCH /moves/{moveId} endpoint.
export async function updateMove(config, input) {
  const { moveId, idempotencyKey, dryRun, ...body } = input;
  if (!moveId) {
    throw new Error("moveId is required to update a move.");
  }
  if (dryRun) {
    return {
      dryRun: true,
      request: { method: "PATCH", path: `/moves/${moveId}`, body },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "PATCH",
    path: `/moves/${moveId}`,
    body,
    idempotencyKey,
  });
}

export async function getMoveSummary(config, input) {
  const response = await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/summary`,
  });
  return response.data;
}

export async function getAgentContext(config, input) {
  const response = await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/agent-context`,
  });
  return response.data;
}

export async function getMoveQuestions(config, input) {
  const response = await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/questions`,
  });
  return response.data;
}

export async function getMoveDayChecklist(config, input) {
  const response = await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/move-day`,
    query: {
      filter: input.filter,
      query: input.query,
      limit: input.limit,
      cursor: input.cursor,
    },
  });
  return response.data;
}

export async function plansList(config, input = {}) {
  return await assistWithMovingRequest(config, {
    path: "/plans",
    query: {
      moveId: input.moveId,
      limit: input.limit,
      cursor: input.cursor,
    },
  });
}

export async function planGet(config, input) {
  const response = await assistWithMovingRequest(config, {
    path: `/plans/${input.planId}`,
    query: { moveId: input.moveId },
  });
  return response.data;
}

export async function planSummary(config, input) {
  const response = await assistWithMovingRequest(config, {
    path: `/plans/${input.planId}/summary`,
    query: { moveId: input.moveId },
  });
  return response.data;
}

export async function planApplyOps(config, input) {
  const body = {
    batchId: input.batchId,
    ops: input.ops,
    agentLabel: input.agentLabel,
  };
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "POST",
        path: `/plans/${input.planId}/ops`,
        query: { moveId: input.moveId },
        body,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/plans/${input.planId}/ops`,
    query: { moveId: input.moveId },
    body,
    idempotencyKey: input.idempotencyKey,
  });
}

export async function planProposeOps(config, input) {
  const body = {
    batchId: input.batchId,
    ops: input.ops,
    agentLabel: input.agentLabel,
    reasoning: input.reasoning,
  };
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "POST",
        path: `/plans/${input.planId}/proposals`,
        query: { moveId: input.moveId },
        body,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/plans/${input.planId}/proposals`,
    query: { moveId: input.moveId },
    body,
    idempotencyKey: input.idempotencyKey,
  });
}

export async function planSnapshot(config, input) {
  return await assistWithMovingRequest(config, {
    path: `/plans/${input.planId}/snapshot.svg`,
    query: {
      moveId: input.moveId,
      level: input.levelId,
    },
  });
}

export async function searchInventory(config, input) {
  return await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/items`,
    query: {
      limit: input.limit ?? 50,
      cursor: input.cursor,
      status: input.status,
      disposition: input.disposition,
      q: input.query?.trim() || undefined,
    },
  });
}

export async function createItem(config, input) {
  const { idempotencyKey, ...body } = input;
  if (input.dryRun) {
    return {
      dryRun: true,
      request: { method: "POST", path: `/moves/${input.moveId}/items`, body },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/items`,
    body,
    idempotencyKey,
  });
}

export async function createItemWithImages(config, input) {
  const {
    images,
    idempotencyKey,
    dryRun,
    photoDefaults,
    continueOnImageError,
    ...itemInput
  } = input;
  const imageEntries = Array.isArray(images) ? images : [];
  if (imageEntries.length === 0) {
    throw new Error("Provide at least one image.");
  }

  const itemRequest = {
    ...itemInput,
    quantity: itemInput.quantity ?? 1,
    dryRun,
    idempotencyKey: idempotencyKey ? `${idempotencyKey}-item` : undefined,
  };
  const sharedPhotoDefaults = removeUndefined({
    ...photoDefaults,
    moveId: input.moveId,
    itemId: dryRun ? "ITEM_ID_CREATED_BY_THIS_TOOL" : undefined,
    room: photoDefaults?.room ?? itemInput.room,
    photoType: photoDefaults?.photoType ?? "item",
    source: photoDefaults?.source ?? "mcp",
    exifHandlingStatus: photoDefaults?.exifHandlingStatus ?? "pending",
    dryRun,
    continueOnError: continueOnImageError ?? true,
    idempotencyKey: idempotencyKey ? `${idempotencyKey}-image` : undefined,
  });
  const sanitizedImages = imageEntries.map((image) => {
    const imageInput = { ...image };
    delete imageInput.itemId;
    return imageInput;
  });

  if (dryRun) {
    const [itemDryRun, imageDryRun] = await Promise.all([
      createItem(config, itemRequest),
      uploadEvidenceImages(config, {
        ...sharedPhotoDefaults,
        images: sanitizedImages,
      }),
    ]);
    return {
      dryRun: true,
      item: itemDryRun,
      images: imageDryRun,
      note:
        "Dry run only. On a live run, Assist With Moving creates the item first, then uploads each original image attached to that item and creates web-ready derivatives server-side.",
    };
  }

  const itemResponse = await createItem(config, itemRequest);
  const itemData = itemResponse.data ?? itemResponse;
  const itemId = itemData.itemId;
  if (!itemId) {
    throw new Error("Item was created but the API response did not include itemId.");
  }

  const imageResult = await uploadEvidenceImages(config, {
    ...sharedPhotoDefaults,
    itemId,
    images: sanitizedImages,
  });

  return {
    itemId,
    item: itemData,
    imageCount: imageResult.imageCount,
    uploadedCount: imageResult.uploadedCount,
    failedCount: imageResult.failedCount,
    photoIds: imageResult.results
      .filter((result) => result.ok && result.photoId)
      .map((result) => result.photoId),
    images: imageResult,
    note:
      "Created the item, uploaded original image evidence attached to it, and let Assist With Moving create web-ready derivatives server-side.",
    agentReview: createItemWithImagesAgentReview({
      input,
      itemId,
      item: itemData,
      imageResult,
    }),
  };
}

export async function addItemFromPhoto(config, input) {
  const {
    filePath,
    sourceUrl,
    dataUrl,
    fileBase64,
    fileName,
    mimeType,
    originalHash,
    caption,
    photoType,
    privacyLevel,
    visibilityScope,
    source,
    exifHandlingStatus,
    confidence,
    notes,
    verificationStatus,
    capturedAt,
    generateAiSuggestions,
    idempotencyKey,
    dryRun,
    continueOnImageError,
    ...itemInput
  } = input;

  return await createItemWithImages(config, {
    ...itemInput,
    idempotencyKey,
    dryRun,
    continueOnImageError,
    images: [
      removeUndefined({
        filePath,
        sourceUrl,
        dataUrl,
        fileBase64,
        fileName,
        mimeType,
        originalHash,
        caption: caption ?? itemInput.name,
        photoType,
        privacyLevel,
        visibilityScope,
        source,
        exifHandlingStatus,
        confidence,
        notes,
        verificationStatus,
        capturedAt,
        generateAiSuggestions,
      }),
    ],
  });
}

export async function batchUpsertItems(config, input) {
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/items/batch-upsert`,
    body: {
      dryRun: input.dryRun,
      items: input.items,
    },
    idempotencyKey: input.idempotencyKey,
  });
}

export async function updateItem(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "PATCH",
        path: `/moves/${input.moveId}/items/${input.itemId}`,
        body: input,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "PATCH",
    path: `/moves/${input.moveId}/items/${input.itemId}`,
    body: input,
  });
}

export async function deleteItem(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "DELETE",
        path: `/items/${input.itemId}`,
        query: { moveId: input.moveId },
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "DELETE",
    path: `/items/${input.itemId}`,
    query: { moveId: input.moveId },
  });
}

export async function archiveItem(config, input) {
  return await deleteItem(config, input);
}

export async function convertItemToBox(config, input) {
  const body = { containerType: input.containerType };
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "POST",
        path: `/items/${input.itemId}/convert-to-box`,
        query: { moveId: input.moveId },
        body,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/items/${input.itemId}/convert-to-box`,
    query: { moveId: input.moveId },
    body,
  });
}

export async function listMoveSpaces(config, input) {
  return await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/spaces`,
    query: {
      limit: input.limit ?? 100,
      cursor: input.cursor,
    },
  });
}

export async function createMoveSpace(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "POST",
        path: `/moves/${input.moveId}/spaces`,
        body: input,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/spaces`,
    body: input,
  });
}

export async function upsertSaleListing(config, input) {
  const { idempotencyKey, dryRun, ...body } = input;
  const path = input.listingId
    ? `/moves/${input.moveId}/sale-listings/${input.listingId}`
    : `/moves/${input.moveId}/sale-listings`;
  const method = input.listingId ? "PATCH" : "POST";
  if (dryRun) {
    return { dryRun: true, request: { method, path, body } };
  }
  return await assistWithMovingRequest(config, {
    method,
    path,
    body,
    idempotencyKey,
  });
}

export async function listPlannedItems(config, input) {
  const response = await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/planned-items`,
    query: {
      limit: input.limit ?? 50,
      cursor: input.cursor,
      includeArchived: input.includeArchived,
    },
  });
  const query = input.query?.trim().toLowerCase();
  if (!query) return response;
  return {
    ...response,
    data: response.data.filter((item) =>
      [item.name, item.description, item.category, item.subcategory, item.url]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query))
    ),
  };
}

export async function createPlannedItem(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "POST",
        path: `/moves/${input.moveId}/planned-items`,
        body: input,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/planned-items`,
    body: input,
  });
}

export async function updatePlannedItem(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "PATCH",
        path: `/moves/${input.moveId}/planned-items/${input.plannedItemId}`,
        body: input,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "PATCH",
    path: `/moves/${input.moveId}/planned-items/${input.plannedItemId}`,
    body: input,
  });
}

export async function convertPlannedItem(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "POST",
        path: `/moves/${input.moveId}/planned-items/${input.plannedItemId}/convert`,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/planned-items/${input.plannedItemId}/convert`,
  });
}

export async function archivePlannedItem(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "DELETE",
        path: `/moves/${input.moveId}/planned-items/${input.plannedItemId}`,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "DELETE",
    path: `/moves/${input.moveId}/planned-items/${input.plannedItemId}`,
  });
}

export async function createBox(config, input) {
  const body = { ...input };
  delete body.idempotencyKey;
  delete body.dryRun;
  if (input.dryRun) {
    return {
      dryRun: true,
      request: { method: "POST", path: `/moves/${input.moveId}/boxes`, body },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/boxes`,
    body,
    idempotencyKey: input.idempotencyKey,
  });
}

export async function updateBox(config, input) {
  const boxId = input.boxId;
  const body = { ...input };
  delete body.boxId;
  delete body.idempotencyKey;
  delete body.dryRun;
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "PATCH",
        path: `/moves/${input.moveId}/boxes/${boxId}`,
        body,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "PATCH",
    path: `/moves/${input.moveId}/boxes/${boxId}`,
    body,
    idempotencyKey: input.idempotencyKey,
  });
}

export async function addItemsToBox(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      requests: input.items.map((item) => ({
        method: "POST",
        path: `/boxes/${input.boxId}/items`,
        body: {
          moveId: input.moveId,
          itemId: item.itemId,
          quantity: item.quantity,
          notes: item.notes,
        },
      })),
    };
  }
  const results = [];
  for (const item of input.items) {
    results.push(
      await assistWithMovingRequest(config, {
        method: "POST",
        path: `/boxes/${input.boxId}/items`,
        body: {
          moveId: input.moveId,
          itemId: item.itemId,
          quantity: item.quantity,
          notes: item.notes,
        },
        idempotencyKey: input.idempotencyKey
          ? `${input.idempotencyKey}-${results.length + 1}`
          : undefined,
      })
    );
  }
  return { data: results };
}

export async function saveBoxIntake(config, input) {
  validateBoxIntake(input);

  const contents = Array.isArray(input.contents) ? input.contents : [];
  const linkedItems = Array.isArray(input.linkedItems) ? input.linkedItems : [];
  const boxPhotos = Array.isArray(input.photos) ? input.photos : [];
  const dryRun = Boolean(input.dryRun);
  const idempotencyKey = input.idempotencyKey;
  const boxInput = input.box ?? {};
  const boxWriteInput = removeUndefined({
    moveId: input.moveId,
    ...boxInput,
    idempotencyKey: idempotencyKey ? `${idempotencyKey}-box` : undefined,
    dryRun,
  });

  const boxResult = boxInput.boxId
    ? await updateBox(config, boxWriteInput)
    : await createBox(config, boxWriteInput);
  const boxData = boxResult.data ?? boxResult;
  const boxId = boxInput.boxId ?? boxData.boxId ?? "BOX_ID_CREATED_BY_THIS_TOOL";

  const boxPhotoResult = boxPhotos.length
    ? await uploadEvidenceImages(config, {
        ...input.photoDefaults,
        moveId: input.moveId,
        boxId,
        room: input.photoDefaults?.room ?? boxInput.room,
        photoType: input.photoDefaults?.photoType ?? "boxContents",
        source: input.photoDefaults?.source ?? "mcp",
        exifHandlingStatus: input.photoDefaults?.exifHandlingStatus ?? "pending",
        images: boxPhotos,
        continueOnError: input.continueOnImageError ?? true,
        idempotencyKey: idempotencyKey ? `${idempotencyKey}-box-photos` : undefined,
        dryRun,
      })
    : undefined;

  const contentRows = contents.map((content) => {
    const row = { ...content };
    delete row.images;
    return removeUndefined(row);
  });
  const contentResult = contentRows.length
    ? await batchUpsertItems(config, {
        moveId: input.moveId,
        items: contentRows,
        idempotencyKey: idempotencyKey ? `${idempotencyKey}-contents` : undefined,
        dryRun,
      })
    : undefined;
  const contentData = contentResult?.data ?? contentResult;
  const contentItemIds = contentData?.results
    ?.filter((result) => result.ok && result.itemId)
    .map((result) => result.itemId) ?? [];
  const failedContentCount =
    contentData?.failed ??
    contentData?.results?.filter((result) => !result.ok).length ??
    0;
  if (!dryRun && failedContentCount > 0) {
    throw new Error("One or more contents failed validation; box intake stopped before linking.");
  }

  const linkRows = [
    ...contentItemIds.map((itemId) => ({ itemId })),
    ...linkedItems.map((item) => removeUndefined(item)),
  ];
  const linkResult = linkRows.length
    ? await addItemsToBox(config, {
        moveId: input.moveId,
        boxId,
        items: linkRows,
        idempotencyKey: idempotencyKey ? `${idempotencyKey}-links` : undefined,
        dryRun,
      })
    : undefined;

  const contentPhotoResults = [];
  if (!dryRun) {
    for (const [index, content] of contents.entries()) {
      const images = Array.isArray(content.images) ? content.images : [];
      const itemId = content.itemId ?? contentItemIds[index];
      if (!images.length || !itemId) continue;
      contentPhotoResults.push(
        await uploadEvidenceImages(config, {
          ...input.photoDefaults,
          moveId: input.moveId,
          itemId,
          boxId,
          room: input.photoDefaults?.room ?? content.room ?? boxInput.room,
          photoType: input.photoDefaults?.photoType ?? "item",
          source: input.photoDefaults?.source ?? "mcp",
          exifHandlingStatus: input.photoDefaults?.exifHandlingStatus ?? "pending",
          images,
          continueOnError: input.continueOnImageError ?? true,
          idempotencyKey: idempotencyKey
            ? `${idempotencyKey}-content-${index + 1}-photos`
            : undefined,
        })
      );
    }
  }

  return {
    dryRun,
    boxId,
    box: boxResult,
    boxPhotos: boxPhotoResult,
    contents: contentResult,
    linkedItems: linkResult,
    contentPhotos: contentPhotoResults,
    summary: {
      boxAction: boxInput.boxId ? "update" : "create",
      describedContentCount: contents.length,
      linkedExistingItemCount: linkedItems.length,
      boxPhotoCount: boxPhotos.length,
      uploadedBoxPhotoCount: boxPhotoResult?.uploadedCount ?? 0,
      contentPhotoBatchCount: contentPhotoResults.length,
      note: dryRun
        ? "Dry run only. Live runs create/update the box first, then attach box photos, upsert described contents, link items, and upload content photos."
        : "Saved the box intake workflow in one agent-facing call.",
    },
  };
}

export async function removeItemFromBox(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "DELETE",
        path: `/boxes/${input.boxId}/items/${input.itemId}`,
        query: { moveId: input.moveId },
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "DELETE",
    path: `/boxes/${input.boxId}/items/${input.itemId}`,
    query: { moveId: input.moveId },
  });
}

export async function suggestAssignments(config, input) {
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/assignments/suggest`,
    body: { limit: input.limit },
  });
}

export async function applyAssignments(config, input) {
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/assignments/apply`,
    body: {
      dryRun: input.dryRun,
      assignments: input.assignments,
    },
  });
}

export async function listPlanningSuggestions(config, input) {
  return await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/planning-suggestions`,
    query: {
      limit: input.limit,
      status: input.status,
    },
  });
}

export async function listAiJobs(config, input) {
  return await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/ai-jobs`,
    query: {
      limit: input.limit,
      status: input.status,
    },
  });
}

export async function listQueueItems(config, input) {
  return await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/queue`,
    query: {
      state: input.state,
      ownerUserId: input.ownerUserId,
      limit: input.limit,
      cursor: input.cursor,
    },
  });
}

export async function getQueueItem(config, input) {
  return await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/queue/${input.queueItemId}`,
  });
}

async function queueCommand(config, input, action, body) {
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/queue/${input.queueItemId}/${action}`,
    idempotencyKey: input.idempotencyKey,
    body: { expectedVersion: input.expectedVersion, ...body },
  });
}

export async function claimQueueItem(config, input) {
  return await queueCommand(config, input, "claim", { nextStep: input.nextStep });
}

export async function releaseQueueItem(config, input) {
  return await queueCommand(config, input, "release", { reason: input.reason });
}

export async function requestQueueInput(config, input) {
  return await queueCommand(config, input, "needs-you", {
    requiredAction: input.requiredAction,
  });
}

export async function completeQueueItem(config, input) {
  return await queueCommand(config, input, "complete", {
    resultSummary: input.resultSummary,
    resultRefs: input.resultRefs,
  });
}

export async function reportQueueFailure(config, input) {
  return await queueCommand(config, input, "failure", {
    code: input.code,
    message: input.message,
    retryable: input.retryable,
    retryAfterMs: input.retryAfterMs,
  });
}

export async function getAiProviderStatus(config, input) {
  const response = await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/ai-jobs/provider-status`,
  });
  return response.data;
}

export async function listAiTextSuggestions(config, input) {
  return await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/ai-text-suggestions`,
    query: {
      limit: input.limit,
      status: input.status,
    },
  });
}

export async function listAiPhotoSuggestions(config, input) {
  return await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/ai-photo-suggestions`,
    query: {
      limit: input.limit,
      status: input.status,
    },
  });
}

export async function generateAiTextSuggestions(config, input) {
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/ai-text-suggestions/generate`,
    body: {
      sourceText: input.sourceText,
    },
  });
}

export async function generateAiPhotoSuggestions(config, input) {
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/ai-photo-suggestions/generate`,
    body: input.photoId
      ? { photoId: input.photoId }
      : {
          photoIds: input.photoIds,
        },
  });
}

export async function approveAiTextSuggestions(config, input) {
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/ai-text-suggestions/approve`,
    body: {
      dryRun: input.dryRun,
      approvals: input.approvals,
    },
  });
}

export async function rejectAiTextSuggestions(config, input) {
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/ai-text-suggestions/reject`,
    body: {
      suggestionIds: input.suggestionIds,
    },
  });
}

export async function approveAiPhotoSuggestions(config, input) {
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/ai-photo-suggestions/approve`,
    body: {
      dryRun: input.dryRun,
      approvals: input.approvals,
    },
  });
}

export async function rejectAiPhotoSuggestions(config, input) {
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/ai-photo-suggestions/reject`,
    body: {
      suggestionIds: input.suggestionIds,
    },
  });
}

export async function generatePlanningSuggestions(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "POST",
        path: `/moves/${input.moveId}/planning-suggestions/generate`,
        body: {},
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/planning-suggestions/generate`,
    body: {},
  });
}

export async function approvePlanningSuggestions(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "POST",
        path: `/moves/${input.moveId}/planning-suggestions/approve`,
        body: {
          approvals: input.approvals,
        },
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/planning-suggestions/approve`,
    body: {
      approvals: input.approvals,
    },
  });
}

export async function rejectPlanningSuggestions(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "POST",
        path: `/moves/${input.moveId}/planning-suggestions/reject`,
        body: {
          suggestionIds: input.suggestionIds,
        },
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/planning-suggestions/reject`,
    body: {
      suggestionIds: input.suggestionIds,
    },
  });
}

function createItemWithImagesAgentReview({ input, itemId, item, imageResult }) {
  const quantity = input.quantity ?? 1;
  return removeUndefined({
    userFacingSummary: `Created "${input.name}" with quantity ${quantity} and uploaded ${imageResult.uploadedCount} image${imageResult.uploadedCount === 1 ? "" : "s"} attached to the item.`,
    item: removeUndefined({
      itemId,
      name: input.name,
      room: input.room,
      category: input.category,
      quantity,
      quantityDefaulted: input.quantity === undefined,
      disposition: input.disposition,
      condition: input.condition,
      fragility: input.fragility,
    }),
    photoIds: imageResult.results
      .filter((result) => result.ok && result.photoId)
      .map((result) => result.photoId),
    failedImageCount: imageResult.failedCount,
    photoDefaults: input.photoDefaults,
    correctionPrompt:
      "Tell the user the item quantity, caption/photo assumptions, and any failed uploads so they can correct only the parts that look wrong.",
    createdItem: item,
  });
}

export async function listTransportResources(config, input) {
  const [resources, zones] = await Promise.all([
    assistWithMovingRequest(config, { path: `/moves/${input.moveId}/resources` }),
    assistWithMovingRequest(config, { path: `/moves/${input.moveId}/zones` }),
  ]);
  return { resources, zones };
}

export async function listMovePeople(config, input) {
  return await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/people`,
    query: {
      limit: input.limit,
      includeArchived: input.includeArchived,
    },
  });
}

export async function createMovePerson(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "POST",
        path: `/moves/${input.moveId}/people`,
        body: input,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/people`,
    body: {
      name: input.name,
      role: input.role,
      email: input.email,
      phone: input.phone,
      notes: input.notes,
      sortOrder: input.sortOrder,
    },
  });
}

export async function updateMovePerson(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "PATCH",
        path: `/moves/${input.moveId}/people/${input.personId}`,
        body: input,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "PATCH",
    path: `/moves/${input.moveId}/people/${input.personId}`,
    body: {
      name: input.name,
      role: input.role,
      email: input.email,
      phone: input.phone,
      notes: input.notes,
      sortOrder: input.sortOrder,
      archivedAt: input.archivedAt,
    },
  });
}

export async function archiveMovePerson(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "DELETE",
        path: `/moves/${input.moveId}/people/${input.personId}`,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "DELETE",
    path: `/moves/${input.moveId}/people/${input.personId}`,
  });
}

export async function createTransportResource(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "POST",
        path: `/moves/${input.moveId}/resources`,
        body: input,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/resources`,
    body: input,
  });
}

export async function updateTransportResource(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "PATCH",
        path: `/moves/${input.moveId}/resources/${input.resourceId}`,
        body: input,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "PATCH",
    path: `/moves/${input.moveId}/resources/${input.resourceId}`,
    body: input,
  });
}

export async function createTransportZone(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: { method: "POST", path: `/moves/${input.moveId}/zones`, body: input },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/zones`,
    body: input,
  });
}

export async function updateTransportZone(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "PATCH",
        path: `/moves/${input.moveId}/zones/${input.zoneId}`,
        body: input,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "PATCH",
    path: `/moves/${input.moveId}/zones/${input.zoneId}`,
    body: input,
  });
}

export async function getCapacityReport(config, input) {
  const response = await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/capacity-report`,
  });
  return response.data;
}

export async function listDocumentationProfiles(config, input) {
  return await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/documentation-profiles`,
    query: { limit: input.limit, status: input.status },
  });
}

export async function createDocumentationProfile(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "POST",
        path: `/moves/${input.moveId}/documentation-profiles`,
        body: input,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/documentation-profiles`,
    body: {
      type: input.type,
      status: input.status,
      name: input.name,
      includedFields: input.includedFields,
      imageRule: input.imageRule,
      filters: input.filters,
      allowedActions: input.allowedActions,
      disclaimer: input.disclaimer,
      ownerNotes: input.ownerNotes,
    },
  });
}

export async function updateDocumentationProfile(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "PATCH",
        path: `/moves/${input.moveId}/documentation-profiles/${input.documentationProfileId}`,
        body: input,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "PATCH",
    path: `/moves/${input.moveId}/documentation-profiles/${input.documentationProfileId}`,
    body: {
      type: input.type,
      status: input.status,
      name: input.name,
      includedFields: input.includedFields,
      imageRule: input.imageRule,
      filters: input.filters,
      allowedActions: input.allowedActions,
      disclaimer: input.disclaimer,
      ownerNotes: input.ownerNotes,
    },
  });
}

export async function archiveDocumentationProfile(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "DELETE",
        path: `/moves/${input.moveId}/documentation-profiles/${input.documentationProfileId}`,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "DELETE",
    path: `/moves/${input.moveId}/documentation-profiles/${input.documentationProfileId}`,
  });
}

export async function createExport(config, input) {
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/exports`,
    body: {
      type: input.type,
      documentationProfileId: input.documentationProfileId,
    },
  });
}

export async function listExports(config, input) {
  return await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/exports`,
    query: { limit: input.limit },
  });
}

export async function downloadExport(config, input) {
  return await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/exports/${input.exportJobId}/download`,
  });
}

export async function listShareLinks(config, input) {
  return await assistWithMovingRequest(config, {
    path: `/moves/${input.moveId}/share-links`,
    query: { limit: input.limit, status: input.status },
  });
}

export async function listShareLinkComments(config, input) {
  return await assistWithMovingRequest(config, {
    path: input.shareLinkId
      ? `/moves/${input.moveId}/share-links/${input.shareLinkId}/comments`
      : `/moves/${input.moveId}/share-links/comments`,
    query: {
      limit: input.limit,
      documentationProfileId: input.documentationProfileId,
    },
  });
}

export async function createShareLink(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "POST",
        path: `/moves/${input.moveId}/share-links`,
        body: input,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/moves/${input.moveId}/share-links`,
    body: {
      documentationProfileId: input.documentationProfileId,
      scope: input.scope,
      label: input.label,
      acknowledgeContactDetails: input.acknowledgeContactDetails,
      role: input.role,
      allowedActions: input.allowedActions,
      expiresAt: input.expiresAt,
    },
  });
}

export async function revokeShareLink(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: {
        method: "DELETE",
        path: `/moves/${input.moveId}/share-links/${input.shareLinkId}`,
      },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "DELETE",
    path: `/moves/${input.moveId}/share-links/${input.shareLinkId}`,
  });
}

function validateBoxIntake(input) {
  if (!input?.moveId) {
    throw new Error("moveId is required.");
  }
  const box = input.box ?? {};
  if (!input.dryRun && !box.boxId && !input.idempotencyKey) {
    throw new Error(
      "idempotencyKey is required when save_box_intake creates a new box."
    );
  }

  validateImageSources(input.photos ?? [], "photos");
  for (const [index, content] of (input.contents ?? []).entries()) {
    if (!content.itemId && !content.name) {
      throw new Error(`contents[${index}].name is required when creating an item.`);
    }
    validateImageSources(content.images ?? [], `contents[${index}].images`);
  }
  for (const [index, item] of (input.linkedItems ?? []).entries()) {
    if (!item.itemId) {
      throw new Error(`linkedItems[${index}].itemId is required.`);
    }
  }
}

function validateImageSources(images, label) {
  for (const [index, image] of images.entries()) {
    const sourceCount = [
      image.filePath,
      image.sourceUrl,
      image.dataUrl,
      image.fileBase64,
    ].filter(Boolean).length;
    if (sourceCount !== 1) {
      throw new Error(
        `${label}[${index}] must provide exactly one of filePath, sourceUrl, dataUrl, or fileBase64.`
      );
    }
  }
}

function removeUndefined(value) {
  if (Array.isArray(value)) return value.map(removeUndefined);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .map(([key, entry]) => [key, removeUndefined(entry)])
  );
}

export async function listArchivedAssignments(config, input) {
  return assistWithMovingRequest(config, { path: `/moves/${input.moveId}/assignments`, query: { archived: "true", cursor: input.cursor } });
}
export async function restoreArchivedAssignment(config, input) {
  if (input.dryRun) return { dryRun: true, archiveId: input.archiveId };
  return assistWithMovingRequest(config, { method: "POST", path: `/moves/${input.moveId}/assignments/${input.archiveId}/restore` });
}

export function addQueueItem(config,input){return assistWithMovingRequest(config,{method:"POST",path:`/moves/${input.moveId}/queue`,body:input,idempotencyKey:input.operationId});}
export function listQueueSuggestions(config,input){return assistWithMovingRequest(config,{method:"GET",path:`/moves/${input.moveId}/queue/suggestions`,query:{archived:input.archived?"true":undefined,cursor:input.cursor,limit:input.limit}});}
export function withdrawQueueSuggestion(config,input){return assistWithMovingRequest(config,{method:"POST",path:`/moves/${input.moveId}/queue/${input.queueItemId}/withdraw`,body:input,idempotencyKey:input.operationId});}
