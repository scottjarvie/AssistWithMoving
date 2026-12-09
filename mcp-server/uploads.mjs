import {
  audioVideoTrackError,
  invalidAudioFileError,
  normalizeAudioMime,
  sniffAudioType,
  validateAudioContainer,
} from "../shared/audio.mjs";
import { transportLimits } from "../shared/media-limits.mjs";
import { createHash } from "node:crypto";
import path from "node:path";

import {
  downloadPublicHttpsMedia,
  readAllowedLocalMedia,
} from "./media-ingress.mjs";
import {
  assistWithMovingBinaryRequest,
  assistWithMovingRequest,
} from "./assistwithmoving-api.mjs";

export const assistWithMovingImageDerivativeVariants = [
  {
    variant: "thumb",
    mimeType: "image/webp",
    width: 200,
    height: 200,
    fit: "cover",
  },
  {
    variant: "card",
    mimeType: "image/webp",
    width: 600,
    height: 600,
    fit: "inside",
  },
  {
    variant: "detail",
    mimeType: "image/webp",
    width: 1200,
    height: 1200,
    fit: "inside",
  },
  {
    variant: "full",
    mimeType: "image/webp",
    width: 2400,
    height: 2400,
    fit: "inside",
  },
];

export async function startPhotoUpload(config, input) {
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: "/uploads/init",
    body: { ...input, operationId: input.operationId ?? input.idempotencyKey },
    idempotencyKey: input.idempotencyKey,
  });
}

export async function uploadEvidenceFile(config, input) {
  const media = await loadEvidenceMedia(config, input);
  const requestedMimeType = audioMimeHint(input.mimeType ?? media.mimeType ?? "") ?? normalizeMimeType(input.mimeType ?? media.mimeType);
  if (requestedMimeType?.startsWith("audio/")) {
    const result = await validateAudioContainer(new Uint8Array(media.bytes.buffer, media.bytes.byteOffset, media.bytes.byteLength), requestedMimeType);
    if (!result.valid) {
      const data = result.reason === "video-track" ? audioVideoTrackError("ai") : invalidAudioFileError("ai");
      throw Object.assign(new Error(data.message), { data });
    }
  }
  const detectedMimeType = requestedMimeType?.startsWith("audio/") ? requestedMimeType : sniffMimeType(media.bytes);
  if (!detectedMimeType) {
    throw new Error(
      "Could not verify the media type from its file signature. Use a supported JPEG, PNG, WebP, HEIC, HEIF, PDF, MP3, MP4/MOV, AAC, WAV, WebM, or Ogg file.",
    );
  }
  if (requestedMimeType && !mediaMimeTypesCompatible(requestedMimeType, detectedMimeType)) {
    throw new Error(
      `Media MIME type mismatch: content is ${detectedMimeType}, not ${requestedMimeType}.`,
    );
  }
  const mimeType = requestedMimeType ?? detectedMimeType;

  const dimensions = imageDimensionsFromBuffer(media.bytes, mimeType);
  const width = input.width ?? dimensions?.width;
  const height = input.height ?? dimensions?.height;
  if (mimeType.startsWith("image/") && !isHeif(mimeType) && (!width || !height)) {
    throw new Error(
      "Image uploads require width and height. Pass width and height if they cannot be read from the file."
    );
  }

  const originalHash =
    input.originalHash ?? createHash("sha256").update(media.bytes).digest("hex");
  const sessionBody = {
    audioKind: input.audioKind,
    operationId: input.operationId ?? input.idempotencyKey,
    moveId: input.moveId,
    itemId: input.itemId,
    boxId: input.boxId,
    spaceId: input.spaceId,
    transportResourceId: input.transportResourceId,
    transportZoneId: input.transportZoneId,
    room: input.room,
    mimeType,
    sizeBytes: media.bytes.byteLength,
  };
  const finalizeBody = {
    moveId: input.moveId,
    width,
    height,
    originalHash,
    caption: input.caption,
    photoType: input.photoType,
    privacyLevel: input.privacyLevel,
    visibilityScope: input.visibilityScope,
    source: input.source ?? "mcp",
    exifHandlingStatus: input.exifHandlingStatus ?? "pending",
    confidence: input.confidence,
    notes: input.notes,
    verificationStatus: input.verificationStatus,
    capturedAt: input.capturedAt,
  };

  if (input.dryRun) {
    return {
      dryRun: true,
      media: {
        source: media.source,
        fileName: media.fileName,
        mimeType,
        sizeBytes: media.bytes.byteLength,
        width,
        height,
        originalHash,
      },
      request: {
        start: { method: "POST", path: "/uploads/init", body: sessionBody },
        upload: {
          method: "PUT",
          note: "Dry run does not request a presigned URL or upload bytes.",
        },
        finalize: { method: "POST", path: "/photos/finalize", body: finalizeBody },
      },
      derivativeNote:
        "This helper uploads the original evidence file only. Assist With Moving creates web-ready image derivatives during finalization when the client does not supply them.",
      derivativeVariants: derivativeVariantsForStatus("pending", mimeType),
    };
  }

  const session = await startPhotoUpload(config, sessionBody);
  const data = session.data ?? session;
  if (!data.replayedPhotoId && !data.alreadyUploaded) await putEvidenceBytes({
    uploadUrl: data.uploadUrl,
    contentType: data.headers?.["Content-Type"] ?? mimeType,
    bytes: media.bytes,
    relay: data.relay,
  });

  const finalizeResponse = await finalizePhotoUpload(config, {
    ...finalizeBody,
    uploadSessionId: data.uploadSessionId,
  });
  const finalizedData = finalizeResponse.data ?? finalizeResponse;
  const derivativeStatus =
    finalizedData.derivativeStatus ??
    (isVisualEvidence(mimeType)
      ? data.derivativeUploads && data.derivativeUploads.length > 0
        ? "ready"
        : "pending"
      : undefined);
  const derivativeVariants = normalizedDerivativeVariants({
    data: finalizedData,
    status: derivativeStatus,
    mimeType,
  });

  return {
    photoId: finalizedData.photoId,
    uploadSessionId: data.uploadSessionId,
    media: {
      source: media.source,
      fileName: media.fileName,
      mimeType,
      sizeBytes: media.bytes.byteLength,
      width,
      height,
      originalHash,
    },
    derivativeStatus,
    derivativeError: finalizedData.derivativeError,
    derivativeNote: derivativeNoteForStatus(derivativeStatus),
    derivativeVariants,
  };
}

export async function uploadEvidenceImage(config, input) {
  const sourceCount = [
    input.filePath,
    input.sourceUrl,
    input.dataUrl,
    input.fileBase64,
  ].filter(Boolean).length;
  if (sourceCount !== 1) {
    throw new Error("Provide exactly one of filePath, sourceUrl, dataUrl, or fileBase64.");
  }

  const directImage = input.filePath
    ? await loadLocalImageForDirectUpload(config, input)
    : input.dataUrl
      ? loadDataUrlImageForDirectUpload(input)
      : input.fileBase64
        ? loadBase64ImageForDirectUpload(input)
        : undefined;
  const metadata = {
    moveId: input.moveId,
    fileName: input.fileName ?? directImage?.fileName,
    mimeType: input.mimeType ?? directImage?.mimeType,
    itemId: input.itemId,
    boxId: input.boxId,
    spaceId: input.spaceId,
    transportResourceId: input.transportResourceId,
    transportZoneId: input.transportZoneId,
    room: input.room,
    originalHash: input.originalHash,
    caption: input.caption,
    photoType: input.photoType,
    privacyLevel: input.privacyLevel,
    visibilityScope: input.visibilityScope,
    source: input.source ?? "mcp",
    exifHandlingStatus: input.exifHandlingStatus ?? "pending",
    confidence: input.confidence,
    notes: input.notes,
    verificationStatus: input.verificationStatus,
    capturedAt: input.capturedAt,
    generateAiSuggestions: input.generateAiSuggestions,
  };
  const body = {
    ...metadata,
    sourceUrl: input.sourceUrl,
  };

  if (input.dryRun) {
    const derivativeVariants = derivativeVariantsForStatus("pending");
    return {
      dryRun: true,
      media: directImage
        ? {
            source: directImage.source,
            fileName: directImage.fileName,
            mimeType: directImage.mimeType,
            sizeBytes: directImage.bytes.byteLength,
          }
        : undefined,
      request: directImage
        ? {
            method: "POST",
            path: "/photos/upload",
            query: removeUndefined(metadata),
            headers: removeUndefined({
              "Content-Type": directImage.mimeType,
              "X-AssistWithMoving-File-Name": directImage.fileName,
            }),
            note: "Dry run does not upload image bytes or include them in the transcript.",
          }
        : { method: "POST", path: "/photos/upload", body },
      derivativeNote:
        "Assist With Moving stores the original image and creates web-ready derivatives server-side.",
      derivativeVariants,
      agentReview: imageUploadAgentReview({
        input,
        data: { derivativeVariants },
        media: directImage,
        derivativeNote:
          "Assist With Moving stores the original image and creates web-ready derivatives server-side.",
        dryRun: true,
      }),
    };
  }

  const response = directImage
    ? await assistWithMovingBinaryRequest(config, {
        method: "POST",
        path: "/photos/upload",
        query: removeUndefined(metadata),
        bytes: directImage.bytes,
        mimeType: directImage.mimeType,
        fileName: directImage.fileName,
        idempotencyKey: input.idempotencyKey,
      })
    : await assistWithMovingRequest(config, {
        method: "POST",
        path: "/photos/upload",
        body,
        idempotencyKey: input.idempotencyKey,
      });
  const data = response.data ?? response;
  const derivativeNote = derivativeNoteForStatus(data.derivativeStatus);
  const derivativeVariants = normalizedDerivativeVariants({
    data,
    status: data.derivativeStatus,
    mimeType: data.media?.mimeType ?? input.mimeType ?? directImage?.mimeType,
  });
  return {
    ...data,
    derivativeNote,
    derivativeVariants,
    agentReview: imageUploadAgentReview({
      input,
      data: {
        ...data,
        derivativeVariants,
      },
      media: data.media ?? directImage,
      derivativeNote,
    }),
  };
}

export async function uploadEvidenceImages(config, input) {
  const images = Array.isArray(input.images) ? input.images : [];
  if (!images.length) throw new Error("Provide at least one image.");
  if (images.length === 1) {
    const imageInput = { ...input, ...images[0], idempotencyKey: images[0].idempotencyKey ?? (input.idempotencyKey ? `${input.idempotencyKey}-1` : undefined) };
    delete imageInput.images;
    const results = [];
    try { const result = await uploadEvidenceImage(config, imageInput); results.push({ index: 0, ok: true, ...result, result }); }
    catch (error) { if (error?.payload?.error?.code === "USAGE_LIMIT_REACHED") throw error; results.push({ index: 0, ok: false, error: error instanceof Error ? error.message : "Image upload failed." }); if (!input.continueOnError) { error.partialResults = results; throw error; } }
    return { imageCount: 1, uploadedCount: results.filter(r => r.ok).length, failedCount: results.filter(r => !r.ok).length, results, storage: results[0]?.storage, derivativeNote: "Each image was sent as one original upload. Assist With Moving creates web-ready derivatives server-side for uploaded images.", derivativeVariants: derivativeVariantsForStatus("pending"), agentReview: imageBatchAgentReview({ input, results }) };
  }
  if (input.dryRun) return { imageCount: images.length, dryRun: true, results: images.map((_, index) => ({ index, ok: true, dryRun: true })) };
  const defaults = { ...input }; delete defaults.images; delete defaults.idempotencyKey;
  const prepared = [];
  for (const image of images) {
    if (image.filePath) {
      try { const local = await loadLocalImageForDirectUpload(config, image); prepared.push({ ...defaults, ...image, filePath: undefined, fileBase64: local.bytes.toString("base64"), mimeType: local.mimeType, fileName: local.fileName, source: image.source ?? input.source ?? "mcp", exifHandlingStatus: image.exifHandlingStatus ?? input.exifHandlingStatus ?? "pending" }); }
      catch (error) { prepared.push({ ...image, preparationError: error instanceof Error ? error.message : "Invalid local media." }); if (!input.continueOnError) break; }
    } else prepared.push({ ...defaults, ...image });
  }
  const response = await assistWithMovingRequest(config, { method: "POST", path: "/uploads/batch", body: { ...defaults, images: prepared }, idempotencyKey: input.idempotencyKey });
  const data = response.data ?? response;
  const results = (data.results ?? []).map(row => ({ ...row, ...(row.result ? { photoId: row.result.photoId, uploadSessionId: row.result.uploadSessionId, derivativeStatus: row.result.derivativeStatus, derivativeError: row.result.derivativeError, derivativeVariants: normalizedDerivativeVariants({ data: row.result, status: row.result.derivativeStatus }), media: row.result.media, agentReview: row.result.agentReview ?? imageUploadAgentReview({ input: { ...defaults, ...images[row.index] }, data: row.result, media: row.result.media, derivativeNote: derivativeNoteForStatus(row.result.derivativeStatus) }) } : {}) }));
  return { ...data, results, derivativeNote: "Each image was sent as one original upload. Assist With Moving creates web-ready derivatives server-side for uploaded images.", derivativeVariants: derivativeVariantsForStatus("pending"), agentReview: imageBatchAgentReview({ input, results }) };
}

async function loadLocalImageForDirectUpload(config, input) {
  const { bytes } = await readAllowedLocalMedia({
    filePath: input.filePath,
    transport: config.mediaIngress?.transport,
    allowedFileRoots: config.mediaIngress?.allowedFileRoots,
    maxBytes: transportLimits.image,
  });
  const fileName = input.fileName ?? path.basename(input.filePath);
  const requestedMimeType = normalizeMimeType(
    input.mimeType ?? mimeTypeForFilename(fileName),
  );
  const detectedMimeType = sniffMimeType(bytes);
  if (!detectedMimeType || !isVisualEvidence(detectedMimeType)) {
    throw new Error("filePath content is not a supported JPEG, PNG, WebP, HEIC, HEIF, or PDF file.");
  }
  if (requestedMimeType && !mediaMimeTypesCompatible(requestedMimeType, detectedMimeType)) {
    throw new Error(
      `Image MIME type mismatch: content is ${detectedMimeType}, not ${requestedMimeType}.`,
    );
  }
  return finalizeImageForDirectUpload({
    bytes,
    source: "filePath",
    fileName,
    mimeType: detectedMimeType,
  });
}

function loadDataUrlImageForDirectUpload(input) {
  const match = input.dataUrl.match(/^data:([^;,]+)?(;base64)?,(.*)$/i);
  if (!match || match[2]?.toLowerCase() !== ";base64") {
    throw new Error("dataUrl must be a base64 image data URL.");
  }
  const bytes = Buffer.from(decodeURIComponent(match[3]).replace(/\s/g, ""), "base64");
  return finalizeImageForDirectUpload({
    bytes,
    source: "dataUrl",
    fileName: input.fileName,
    mimeType:
      normalizeMimeType(input.mimeType ?? match[1]) ??
      sniffMimeType(bytes) ??
      mimeTypeForFilename(input.fileName ?? ""),
  });
}

function loadBase64ImageForDirectUpload(input) {
  const bytes = Buffer.from(input.fileBase64.replace(/\s/g, ""), "base64");
  return finalizeImageForDirectUpload({
    bytes,
    source: "fileBase64",
    fileName: input.fileName,
    mimeType:
      normalizeMimeType(input.mimeType ?? "") ??
      sniffMimeType(bytes) ??
      mimeTypeForFilename(input.fileName ?? ""),
  });
}

function finalizeImageForDirectUpload({ bytes, source, fileName, mimeType }) {
  if (!["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"].includes(mimeType ?? "")) {
    throw new Error(
      "upload_evidence_image accepts JPEG, PNG, or WebP files. Use upload_evidence_file for audio, video, or unsupported media."
    );
  }
  if (!bytes.byteLength) {
    throw new Error("Image upload data was empty.");
  }

  return {
    bytes,
    source,
    fileName,
    mimeType,
  };
}

export async function finalizePhotoUpload(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: { method: "POST", path: "/photos/finalize", body: input },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: "/photos/finalize",
    body: input,
  });
}

export async function attachPhoto(config, input) {
  if (input.dryRun) {
    return {
      dryRun: true,
      request: { method: "POST", path: `/photos/${input.photoId}/attach`, body: input },
    };
  }
  return await assistWithMovingRequest(config, {
    method: "POST",
    path: `/photos/${input.photoId}/attach`,
    body: input,
  });
}

function derivativeNoteForStatus(status) {
  switch (status) {
    case "ready":
      return "Original evidence was uploaded and Assist With Moving created web-ready image derivatives for display and AI review.";
    case "failed":
      return "Original evidence was uploaded, but server-side derivative processing failed. The photo record remains available for review and retry.";
    case "pending":
      return "Original evidence was uploaded. Web-ready image derivatives are queued or pending.";
    default:
      return "Original media evidence was uploaded. Audio and video uploads do not use image derivatives.";
  }
}

function derivativeVariantsForStatus(status, mimeType = "image/jpeg") {
  if (!status || !String(mimeType).startsWith("image/")) return undefined;
  return assistWithMovingImageDerivativeVariants.map((variant) => ({
    ...variant,
    status,
  }));
}

function normalizedDerivativeVariants({ data = {}, status, mimeType }) {
  if (Array.isArray(data.derivativeVariants)) {
    return data.derivativeVariants;
  }
  return derivativeVariantsForStatus(status, mimeType);
}

function imageUploadAgentReview({
  input,
  data = {},
  media,
  derivativeNote,
  dryRun = false,
}) {
  const target = evidenceTargetFromInput(input);
  const photoType = input.photoType ?? defaultPhotoTypeForTarget(target);
  const decisions = removeUndefined({
    attachmentTarget: target,
    room: input.room,
    caption: input.caption,
    photoType,
    privacyLevel: input.privacyLevel ?? "normal",
    visibilityScope: input.visibilityScope ?? "moveCollaborators",
    source: input.source ?? "mcp",
    confidence: input.confidence,
    notes: input.notes,
    verificationStatus: input.verificationStatus ?? "unreviewed",
    capturedAt: input.capturedAt,
    generateAiSuggestions: input.generateAiSuggestions,
  });
  const mediaSummary = removeUndefined({
    source: media?.source ?? data.media?.source,
    fileName: media?.fileName ?? data.media?.fileName,
    mimeType: media?.mimeType ?? data.media?.mimeType,
    sizeBytes:
      media?.sizeBytes ?? media?.bytes?.byteLength ?? data.media?.sizeBytes,
    width: data.media?.width,
    height: data.media?.height,
  });
  const aiReviewStatus = data.aiReview?.status;
  const summary = [
    dryRun ? "Prepared image upload" : "Uploaded image evidence",
    `for ${target.label}`,
    input.caption ? `with caption "${input.caption}"` : "without a caption",
    `as ${decisions.photoType} evidence`,
    `with ${decisions.privacyLevel} privacy`,
    dryRun
      ? "without sending bytes"
      : `and derivative status ${data.derivativeStatus ?? "unknown"}`,
    aiReviewStatus ? `AI review ${aiReviewStatus}` : undefined,
  ]
    .filter(Boolean)
    .join(", ");

  return removeUndefined({
    userFacingSummary: `${summary}.`,
    photoId: data.photoId,
    uploadSessionId: data.uploadSessionId,
    decisions,
    media: mediaSummary,
    derivativeStatus: data.derivativeStatus,
    derivativeError: data.derivativeError,
    derivativeNote,
    derivativeVariants: data.derivativeVariants,
    aiReviewStatus,
    aiReview: data.aiReview,
    correctionPrompt:
      "Tell the user these choices were used so they can correct the caption, target, privacy, quantity, or AI suggestions only if something looks wrong.",
  });
}

function imageBatchAgentReview({ input, results }) {
  const uploadedCount = results.filter((result) => result.ok).length;
  const failedCount = results.length - uploadedCount;
  const target = evidenceTargetFromInput(input);
  return removeUndefined({
    userFacingSummary:
      failedCount > 0
        ? `Uploaded ${uploadedCount} of ${results.length} image evidence files; ${failedCount} failed.`
        : `Uploaded ${uploadedCount} image evidence file${uploadedCount === 1 ? "" : "s"}.`,
    defaultDecisions: removeUndefined({
      attachmentTarget: target,
      room: input.room,
      photoType: input.photoType ?? defaultPhotoTypeForTarget(target),
      privacyLevel: input.privacyLevel,
      visibilityScope: input.visibilityScope,
      confidence: input.confidence,
      notes: input.notes,
      generateAiSuggestions: input.generateAiSuggestions,
    }),
    imageCount: results.length,
    uploadedCount,
    failedCount,
    derivativeVariants: derivativeVariantsForStatus("pending"),
    correctionPrompt:
      "For a batch, summarize the shared defaults and mention only failed uploads or choices the user may want to correct.",
  });
}

function evidenceTargetFromInput(input) {
  if (input.itemId) {
    return { type: "item", id: input.itemId, label: `item ${input.itemId}` };
  }
  if (input.boxId) {
    return { type: "box", id: input.boxId, label: `box ${input.boxId}` };
  }
  if (input.spaceId) {
    return { type: "space", id: input.spaceId, label: `space ${input.spaceId}` };
  }
  if (input.transportResourceId) {
    return {
      type: "transportResource",
      id: input.transportResourceId,
      label: `transport resource ${input.transportResourceId}`,
    };
  }
  if (input.transportZoneId) {
    return {
      type: "transportZone",
      id: input.transportZoneId,
      label: `transport zone ${input.transportZoneId}`,
    };
  }
  if (input.room) {
    return { type: "room", label: `room ${input.room}`, room: input.room };
  }
  return { type: "move", label: "the move" };
}

function defaultPhotoTypeForTarget(target) {
  switch (target.type) {
    case "item":
      return "item";
    case "box":
      return "boxContents";
    case "space":
    case "room":
      return "room";
    default:
      return "other";
  }
}

async function loadEvidenceMedia(config, input) {
  if (Boolean(input.filePath) === Boolean(input.sourceUrl)) {
    throw new Error("Provide exactly one of filePath or sourceUrl.");
  }

  const audioHint = audioMimeHint(input.mimeType ?? mimeTypeForFilename(input.fileName ?? input.filePath ?? new URL(input.sourceUrl ?? "https://example.invalid").pathname) ?? "");
  let audioCap = audioHint ? transportLimits.audio : undefined;
  if (audioHint && !input.dryRun && !(input.filePath && config.mediaIngress?.transport === "hosted")) {
    const context = await assistWithMovingRequest(config, { path: "uploads/policy", query: { moveId: input.moveId } });
    audioCap = Math.min(context.data?.maxFileBytes?.[input.audioKind ?? "audio"] ?? transportLimits.audio, transportLimits.audio);
  }
  if (input.filePath) {
    const { bytes } = await readAllowedLocalMedia({
      filePath: input.filePath,
      transport: config.mediaIngress?.transport,
      allowedFileRoots: config.mediaIngress?.allowedFileRoots,
      maxBytes: audioCap === undefined ? transportLimits.video : Math.min(audioCap, transportLimits.video),
      fileKind: audioHint ? (input.audioKind ?? "audio") : undefined,
    });
    return {
      bytes,
      source: "filePath",
      fileName: input.fileName ?? path.basename(input.filePath),
      mimeType:
        input.mimeType ??
        audioHint ??
        sniffMimeType(bytes) ??
        mimeTypeForFilename(input.fileName ?? input.filePath),
    };
  }

  const remote = await downloadPublicHttpsMedia(input.sourceUrl, {
    maxBytes: audioCap === undefined ? transportLimits.image : Math.min(audioCap, transportLimits.image),
    fileKind: audioHint ? (input.audioKind ?? "audio") : undefined,
  });
  const bytes = remote.bytes;
  const url = remote.finalUrl;
  return {
    bytes,
    source: "sourceUrl",
    fileName: input.fileName ?? (path.basename(url.pathname) || "evidence"),
    mimeType:
      input.mimeType ??
      normalizeMimeType(remote.contentType ?? "") ??
      sniffMimeType(bytes) ??
      mimeTypeForFilename(url.pathname),
  };
}

async function putEvidenceBytes({ uploadUrl, contentType, bytes, relay }) {
  const put = async (url, part) => {
    const response = await fetch(url, {
      method: "PUT", redirect: "error",
      headers: { "Content-Type": contentType, "Content-Length": String(part.byteLength) },
      body: part,
    });
    if (!response.ok) throw new Error(`Upload relay returned HTTP ${response.status}.`);
    return response;
  };
  if (!relay) {
    await put(uploadUrl, bytes);
    return;
  }

  const receipts = [];
  let offset = 0;
  for (const [index, chunk] of relay.chunks.entries()) {
    if (chunk.index !== index || chunk.start !== offset || !Number.isSafeInteger(chunk.end) ||
        chunk.end <= offset || chunk.end > bytes.byteLength || chunk.sizeBytes !== chunk.end - offset) {
      throw new Error("The upload relay returned an invalid chunk plan.");
    }
    const url = new URL(uploadUrl);
    url.searchParams.set("chunk", String(index));
    const result = await put(url.href, bytes.subarray(offset, chunk.end));
    const { receipt } = await result.json();
    if (typeof receipt !== "string") throw new Error("The upload relay did not confirm a chunk.");
    receipts.push(receipt);
    offset = chunk.end;
  }
  if (offset !== bytes.byteLength) throw new Error("The upload relay did not cover the entire file.");
  const response = await fetch(uploadUrl, {
    method: "POST", redirect: "error", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ receipts }),
  });
  if (!response.ok) throw new Error(`Upload relay completion returned HTTP ${response.status}.`);
}

function isHeif(mimeType) {
  return mimeType === "image/heic" || mimeType === "image/heif";
}

function isVisualEvidence(mimeType) {
  return mimeType?.startsWith("image/") || mimeType === "application/pdf";
}

function normalizeMimeType(mimeType) {
  return mimeType?.trim().toLowerCase().split(";")[0] || undefined;
}

function mimeTypeForFilename(filename) {
  switch (path.extname(filename).toLowerCase()) {
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".png":
      return "image/png";
    case ".webp":
      return "image/webp";
    case ".heic":
      return "image/heic";
    case ".heif":
      return "image/heif";
    case ".pdf":
      return "application/pdf";
    case ".mp3":
      return "audio/mpeg";
    case ".m4a":
      return "audio/mp4";
    case ".flac":
      return "audio/flac";
    case ".aac":
      return "audio/aac";
    case ".wav":
      return "audio/wav";
    case ".weba":
      return "audio/webm";
    case ".ogg":
      return "audio/ogg";
    case ".mp4":
      return "video/mp4";
    case ".mov":
      return "video/quicktime";
    case ".webm":
      return "video/webm";
    default:
      return undefined;
  }
}

function sniffMimeType(bytes) {
  if (bytes.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
  if (bytes.length >= 12) {
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    ) {
      return "image/png";
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return "image/jpeg";
    }
    if (
      bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP"
    ) {
      return "image/webp";
    }
    if (bytes.toString("ascii", 4, 8) === "ftyp") {
      const majorBrand = bytes.toString("ascii", 8, 12);
      if (["heic", "heix", "hevc", "hevx"].includes(majorBrand)) return "image/heic";
      if (["mif1", "msf1", "heif"].includes(majorBrand)) return "image/heif";
      return majorBrand === "qt  " ? "video/quicktime" : "video/mp4";
    }
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return "video/webm";
  }
  return sniffAudioType(bytes) ?? undefined;
}

function mediaMimeTypesCompatible(requestedMimeType, detectedMimeType) {
  if (requestedMimeType === detectedMimeType || (isHeif(requestedMimeType) && isHeif(detectedMimeType))) return true;
  return (
    (requestedMimeType === "audio/mp4" && detectedMimeType === "video/mp4") ||
    (requestedMimeType === "video/mp4" && detectedMimeType === "audio/mp4") ||
    (requestedMimeType === "audio/webm" && detectedMimeType === "video/webm") ||
    (requestedMimeType === "video/webm" && detectedMimeType === "audio/webm")
  );
}

function imageDimensionsFromBuffer(bytes, mimeType) {
  switch (mimeType) {
    case "image/png":
      return pngDimensions(bytes);
    case "image/jpeg":
      return jpegDimensions(bytes);
    case "image/webp":
      return webpDimensions(bytes);
    default:
      return undefined;
  }
}

function pngDimensions(bytes) {
  if (
    bytes.length < 24 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return undefined;
  }
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  };
}

function jpegDimensions(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return undefined;
  }
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1];
    const segmentLength = bytes.readUInt16BE(offset + 2);
    if (segmentLength < 2) return undefined;
    const isStartOfFrame =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isStartOfFrame) {
      return {
        height: bytes.readUInt16BE(offset + 5),
        width: bytes.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + segmentLength;
  }
  return undefined;
}

function webpDimensions(bytes) {
  if (
    bytes.length < 30 ||
    bytes.toString("ascii", 0, 4) !== "RIFF" ||
    bytes.toString("ascii", 8, 12) !== "WEBP"
  ) {
    return undefined;
  }
  const chunkType = bytes.toString("ascii", 12, 16);
  if (chunkType === "VP8X" && bytes.length >= 30) {
    return {
      width: 1 + bytes.readUIntLE(24, 3),
      height: 1 + bytes.readUIntLE(27, 3),
    };
  }
  if (chunkType === "VP8 " && bytes.length >= 30) {
    return {
      width: bytes.readUInt16LE(26) & 0x3fff,
      height: bytes.readUInt16LE(28) & 0x3fff,
    };
  }
  if (chunkType === "VP8L" && bytes.length >= 25) {
    const bits = bytes.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
    };
  }
  return undefined;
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

function audioMimeHint(value) {
  return String(value).trim().toLowerCase().startsWith("video/")
    ? null
    : normalizeAudioMime(value);
}
