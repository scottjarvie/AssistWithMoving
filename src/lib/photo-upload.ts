import { checkFileSize, formatBytes } from "../../convex/lib/usageLimits/core";
import {
  allowedPhotoMimeTypes,
  imageDimensions as dimensionsFromBytes,
  siteDefaults,
  usesServerEvidenceDimensions,
} from "../../convex/lib/mediaStorage";
export { allowedPhotoMimeTypes };

export function photoFileMimeType(file: Pick<File, "type"> & { name?: string }) {
  if (file.type && file.type !== "application/octet-stream") return file.type.toLowerCase();
  switch (file.name?.split(".").pop()?.toLowerCase()) {
    case "heic": return "image/heic";
    case "heif": return "image/heif";
    case "pdf": return "application/pdf";
    default: return file.type;
  }
}

export const allowedAudioMimeTypes = [
  "audio/mpeg",
  "audio/mp4",
  "audio/aac",
  "audio/wav",
  "audio/webm",
  "audio/ogg",
] as const;

export const allowedVideoMimeTypes = [
  "video/mp4",
  "video/quicktime",
  "video/webm",
] as const;

export const allowedMediaMimeTypes = [
  ...allowedPhotoMimeTypes,
  ...allowedAudioMimeTypes,
  ...allowedVideoMimeTypes,
] as const;

export const maxPhotoUploadBytes = siteDefaults.image;
export const maxAudioUploadBytes = siteDefaults.audio;
export const maxVideoUploadBytes = siteDefaults.video;

export const photoDerivativeSpecs = [
  { variant: "thumb", width: 200, height: 200, fit: "cover", quality: 0.78 },
  { variant: "card", width: 600, height: 600, fit: "inside", quality: 0.82 },
  { variant: "detail", width: 1200, height: 1200, fit: "inside", quality: 0.86 },
  { variant: "full", width: 2400, height: 2400, fit: "inside", quality: 0.9 },
] as const;

export type PhotoUploadValidation = {
  ok: boolean;
  message?: string;
};

export type MediaKind = "image" | "audio" | "video";

export type PhotoDerivativeUpload = {
  variant: (typeof photoDerivativeSpecs)[number]["variant"];
  blob: Blob;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
};

export function validatePhotoUploadFile(file: Pick<File, "type" | "size"> & { name?: string }, cap = maxPhotoUploadBytes) {
  if (
    !allowedPhotoMimeTypes.includes(
      photoFileMimeType(file) as (typeof allowedPhotoMimeTypes)[number]
    )
  ) {
    return {
      ok: false,
      message: "Use a JPEG, PNG, WebP, HEIC, HEIF, or PDF file.",
    } satisfies PhotoUploadValidation;
  }

  if (file.size <= 0 || file.size > cap) {
    return {
      ok: false,
      message: file.size <= 0 ? "Choose a file that is not empty." : checkFileSize("image", file.size, cap)!.message,
    } satisfies PhotoUploadValidation;
  }

  return { ok: true } satisfies PhotoUploadValidation;
}

export function validateMediaUploadFile(file: Pick<File, "type" | "size"> & { name?: string }, cap?: number) {
  const mediaKind = mediaKindForMimeType(photoFileMimeType(file));
  if (!mediaKind) {
    return {
      ok: false,
      message:
        "Use JPEG, PNG, WebP, HEIC, HEIF, PDF, MP3, M4A, AAC, WAV, WebM, OGG, MP4, or MOV.",
    } satisfies PhotoUploadValidation;
  }

  const maxBytes = cap ?? maxUploadBytesForMediaKind(mediaKind);
  if (file.size <= 0 || file.size > maxBytes) {
    return {
      ok: false,
      message: file.size <= 0 ? "Choose a file that is not empty." : checkFileSize(mediaKind, file.size, maxBytes)!.message,
    } satisfies PhotoUploadValidation;
  }

  return { ok: true } satisfies PhotoUploadValidation;
}

export function mediaKindForMimeType(mimeType: string): MediaKind | null {
  const normalized = mimeType.trim().toLowerCase().split(";")[0] ?? "";
  if (
    allowedPhotoMimeTypes.includes(
      normalized as (typeof allowedPhotoMimeTypes)[number]
    )
  ) {
    return "image";
  }
  if (
    allowedAudioMimeTypes.includes(
      normalized as (typeof allowedAudioMimeTypes)[number]
    )
  ) {
    return "audio";
  }
  if (
    allowedVideoMimeTypes.includes(
      normalized as (typeof allowedVideoMimeTypes)[number]
    )
  ) {
    return "video";
  }
  return null;
}

export function maxUploadBytesForMediaKind(mediaKind: MediaKind) {
  switch (mediaKind) {
    case "image":
      return maxPhotoUploadBytes;
    case "audio":
      return maxAudioUploadBytes;
    case "video":
      return maxVideoUploadBytes;
  }
}

export function sizeLimitMessage(mediaKind: MediaKind, cap = maxUploadBytesForMediaKind(mediaKind)) {
  return `Use a ${mediaKind} file under ${formatBytes(cap)}.`;
}

export async function fileSha256Hex(file: File) {
  const buffer = await file.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hash))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function imageDimensions(file: File) {
  const type = photoFileMimeType(file);
  if (usesServerEvidenceDimensions(type)) return undefined;
  // Read just the container headers. JPEG can place its size after EXIF or ICC
  // segments, so grow the read only when the initial header is insufficient.
  let length = Math.min(file.size, 64 * 1024);
  while (length > 0) {
    const dimensions = dimensionsFromBytes(new Uint8Array(await file.slice(0, length).arrayBuffer()), type);
    if (dimensions?.width && dimensions.height) return dimensions;
    if (type !== "image/jpeg" || length === file.size) break;
    length = Math.min(length * 2, file.size);
  }
  throw new Error("Could not read image dimensions.");
}

export function fitWithin({
  width,
  height,
  maxWidth,
  maxHeight,
}: {
  width: number;
  height: number;
  maxWidth: number;
  maxHeight: number;
}) {
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function coverDimensions({
  width,
  height,
  targetWidth,
  targetHeight,
}: {
  width: number;
  height: number;
  targetWidth: number;
  targetHeight: number;
}) {
  const scale = Math.max(targetWidth / width, targetHeight / height);
  const scaledWidth = width * scale;
  const scaledHeight = height * scale;
  return {
    sourceX: Math.max(0, Math.round((scaledWidth - targetWidth) / 2 / scale)),
    sourceY: Math.max(0, Math.round((scaledHeight - targetHeight) / 2 / scale)),
    sourceWidth: Math.max(1, Math.round(targetWidth / scale)),
    sourceHeight: Math.max(1, Math.round(targetHeight / scale)),
    width: targetWidth,
    height: targetHeight,
  };
}

// Idle ceiling for a single PUT to B2. XHR's native timeout caps total request
// time, which breaks large files on slow-but-progressing links. Instead, retry
// only when no upload progress arrives for this window.
export const UPLOAD_STALL_TIMEOUT_MS = 45_000;

export function uploadFileWithProgress({
  file,
  uploadUrl,
  contentType,
  onProgress,
  signal,
}: {
  file: Blob;
  uploadUrl: string;
  contentType: string;
  onProgress: (progress: number) => void;
  signal: AbortSignal;
}) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    let stallTimer: ReturnType<typeof setTimeout> | undefined;

    function clearStallTimer() {
      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = undefined;
      }
    }

    function armStallTimer() {
      clearStallTimer();
      stallTimer = setTimeout(() => {
        signal.removeEventListener("abort", abortUpload);
        reject(new Error("Upload timed out. Check your connection."));
        request.abort();
      }, UPLOAD_STALL_TIMEOUT_MS);
    }

    function abortUpload() {
      clearStallTimer();
      signal.removeEventListener("abort", abortUpload);
      request.abort();
      reject(new DOMException("Upload cancelled.", "AbortError"));
    }

    if (signal.aborted) {
      abortUpload();
      return;
    }

    signal.addEventListener("abort", abortUpload, { once: true });

    request.upload.onprogress = (event) => {
      armStallTimer();
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    request.onload = () => {
      clearStallTimer();
      signal.removeEventListener("abort", abortUpload);
      if (request.status >= 200 && request.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error(`Upload failed with status ${request.status}.`));
      }
    };
    request.onerror = () => {
      clearStallTimer();
      signal.removeEventListener("abort", abortUpload);
      reject(new Error("Upload failed."));
    };
    request.onabort = () => {
      clearStallTimer();
      signal.removeEventListener("abort", abortUpload);
      reject(new DOMException("Upload cancelled.", "AbortError"));
    };
    request.open("PUT", uploadUrl);
    request.setRequestHeader("Content-Type", contentType);
    request.send(file);
    armStallTimer();
  });
}
