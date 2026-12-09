import { formatBytes } from "./usageLimits/core";
import { transportLimits } from "../../shared/media-limits.mjs";
import { imageDimensions, matchesNewEvidenceSignature, sniffNewEvidenceType, allowedPhotoMimeTypes } from "./mediaStorage";

export { imageDimensions };

const allowedDirectImageMimeTypes = new Set<string>(allowedPhotoMimeTypes);
const maxDirectImageUploadBytes = transportLimits.image;
const directImageFileFieldNames = new Set(["file", "image", "photo"]);
const directImageMetadataFields = new Set([
  "moveId",
  "itemId",
  "boxId",
  "spaceId",
  "transportResourceId",
  "transportZoneId",
  "room",
  "caption",
  "photoType",
  "privacyLevel",
  "visibilityScope",
  "source",
  "exifHandlingStatus",
  "confidence",
  "notes",
  "verificationStatus",
  "capturedAt",
  "fileName",
  "mimeType",
  "originalHash",
  "generateAiSuggestions",
]);
const numericDirectImageMetadataFields = new Set(["capturedAt"]);
const booleanDirectImageMetadataFields = new Set(["generateAiSuggestions"]);

export type ParsedDirectImageUpload =
  | {
      kind: "jsonSourceUrl";
      body: Record<string, unknown>;
    }
  | {
      kind: "binary";
      body: Record<string, unknown>;
      bytes: Uint8Array;
      fileName?: string;
      mimeType: string;
    };

export async function parseDirectImageUploadRequest(
  request: Request,
  query: Record<string, string>,
): Promise<ParsedDirectImageUpload> {
  const contentType = normalizeImageHeaderMimeType(
    request.headers.get("content-type"),
  );
  if (contentType === "multipart/form-data") {
    return await parseMultipartDirectImageUpload(request);
  }
  if (contentType && allowedDirectImageMimeTypes.has(contentType)) {
    const body = metadataFromQuery(query);
    const bytes = new Uint8Array(await request.arrayBuffer());
    const fileName =
      stringValue(body.fileName) ??
      request.headers.get("x-assistwithmoving-file-name") ??
      // Legacy name for the same header: an older local MCP server still sends
      // it, and those installs upgrade independently of this deployment.
      request.headers.get("x-movingmanifest-file-name") ??
      request.headers.get("x-file-name") ??
      fileNameFromContentDisposition(request.headers.get("content-disposition"));
    return finalizeDirectImageUploadBody({
      body,
      bytes,
      fileName,
      mimeType: contentType,
    });
  }
  if (contentType === "application/json") {
    let body;
    try {
      body = bodyRecord(await request.json());
    } catch {
      throw new Error("Could not read JSON upload body.");
    }
    if (stringValue(body.sourceUrl)) {
      return { kind: "jsonSourceUrl" as const, body };
    }
    const dataUrl = stringValue(body.dataUrl);
    const fileBase64 = stringValue(body.fileBase64);
    const sourceCount = [dataUrl, fileBase64].filter(Boolean).length;
    if (sourceCount !== 1) {
      throw new Error("Provide exactly one of sourceUrl, dataUrl, or fileBase64.");
    }
    const parsed = dataUrl
      ? parseDirectUploadImageDataUrl(dataUrl)
      : {
          bytes: decodeDirectUploadBase64Image(fileBase64 ?? ""),
          mimeType: undefined,
        };
    return finalizeDirectImageUploadBody({
      body,
      bytes: parsed.bytes,
      fileName: stringValue(body.fileName),
      mimeType:
        normalizeImageHeaderMimeType(stringValue(body.mimeType)) ??
        parsed.mimeType ??
        sniffDirectUploadImageMimeType(parsed.bytes) ??
        mimeTypeForImageFilename(stringValue(body.fileName) ?? ""),
    });
  }

  throw new Error(
    "Use raw JPEG, PNG, WebP, HEIC, HEIF, or PDF bytes, multipart form data, or JSON with exactly one of sourceUrl, dataUrl, or fileBase64.",
  );
}

async function parseMultipartDirectImageUpload(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new Error("Could not read multipart upload body.");
  }

  const body = metadataFromFormData(form);
  const file = uploadFileFromFormData(form);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const fileName = stringValue(body.fileName) ?? file.name;
  const mimeType =
    normalizeImageHeaderMimeType(stringValue(body.mimeType)) ??
    normalizeImageHeaderMimeType(file.type) ??
    sniffDirectUploadImageMimeType(bytes) ??
    mimeTypeForImageFilename(fileName ?? "");

  return finalizeDirectImageUploadBody({
    body,
    bytes,
    fileName,
    mimeType,
  });
}

function finalizeDirectImageUploadBody({
  body,
  bytes,
  fileName,
  mimeType,
}: {
  body: Record<string, unknown>;
  bytes: Uint8Array;
  fileName?: string;
  mimeType?: string;
}): Extract<ParsedDirectImageUpload, { kind: "binary" }> {
  if (bytes.byteLength <= 0) {
    throw new Error("Image upload body was empty.");
  }
  if (bytes.byteLength > maxDirectImageUploadBytes) {
    throw new Error(
      `Images must be under ${formatBytes(maxDirectImageUploadBytes)} for this transport.`,
    );
  }
  if (!mimeType || !allowedDirectImageMimeTypes.has(mimeType)) {
    throw new Error("Direct evidence upload accepts JPEG, PNG, WebP, HEIC, HEIF, or PDF.");
  }

  if (!matchesNewEvidenceSignature(bytes, mimeType)) throw new Error("The original does not match its declared type.");

  return {
    kind: "binary" as const,
    body: {
      ...body,
      fileName,
      mimeType,
    },
    bytes,
    fileName,
    mimeType,
  };
}

function uploadFileFromFormData(form: FormData) {
  const fileEntries = [...form.entries()].filter(
    ([name, value]) => directImageFileFieldNames.has(name) && isFileLike(value),
  );
  if (fileEntries.length !== 1) {
    throw new Error(
      "Multipart photo upload must include exactly one file field named file, image, or photo.",
    );
  }
  return fileEntries[0][1] as FileLike;
}

function metadataFromFormData(form: FormData) {
  const metadata: Record<string, string | number | boolean> = {};
  for (const [key, value] of form.entries()) {
    if (!directImageMetadataFields.has(key) || typeof value !== "string") {
      continue;
    }
    applyMetadataValue(metadata, key, value);
  }
  return metadata;
}

function metadataFromQuery(query: Record<string, string>) {
  const metadata: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(query)) {
    if (!directImageMetadataFields.has(key)) {
      continue;
    }
    applyMetadataValue(metadata, key, value);
  }
  return metadata;
}

function applyMetadataValue(
  metadata: Record<string, string | number | boolean>,
  key: string,
  value: string,
) {
  const trimmed = value.trim();
  if (!trimmed) return;
  if (numericDirectImageMetadataFields.has(key)) {
    const numberValue = Number(trimmed);
    if (Number.isFinite(numberValue)) {
      metadata[key] = numberValue;
    }
    return;
  }
  if (booleanDirectImageMetadataFields.has(key)) {
    const normalized = trimmed.toLowerCase();
    if (["1", "true", "yes", "on"].includes(normalized)) {
      metadata[key] = true;
    } else if (["0", "false", "no", "off"].includes(normalized)) {
      metadata[key] = false;
    }
    return;
  }
  metadata[key] = trimmed;
}

export async function sha256Hex(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", bytesToArrayBuffer(bytes));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Direct-upload HTTP door data-URL parser (Web `atob` / `Uint8Array`). */
export function parseDirectUploadImageDataUrl(dataUrl: string) {
  const match = dataUrl.match(/^data:([^;,]+)?(?:;[^,]*)?;base64,([\s\S]+)$/i);
  if (!match) {
    throw new Error("dataUrl must be a base64 image data URL.");
  }
  return {
    mimeType: normalizeImageHeaderMimeType(match[1]),
    bytes: decodeDirectUploadBase64Image(match[2]),
  };
}

/** Direct-upload HTTP door base64 decoder (Web `atob` / strict padding). */
export function decodeDirectUploadBase64Image(value: string) {
  const normalized = value.replace(/\s/g, "");
  if (!normalized || !/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) {
    throw new Error("fileBase64 must contain base64 image data.");
  }
  const binary = atob(normalized);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** Direct-upload HTTP door MIME sniffer (exact 8-bit `String.fromCharCode` comparison). */
export function sniffDirectUploadImageMimeType(bytes: Uint8Array) {
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    ascii(bytes, 0, 4) === "RIFF" &&
    ascii(bytes, 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return sniffNewEvidenceType(bytes);
}

/** Shared by direct-upload HTTP and REST action upload doors (proven equivalent). */
export function normalizeImageHeaderMimeType(value: string | null | undefined) {
  return value?.trim().toLowerCase().split(";")[0] || undefined;
}

/** Shared by direct-upload HTTP and REST action upload doors (proven equivalent). */
export function mimeTypeForImageFilename(filename: string | undefined) {
  const extension = filename?.split(".").pop()?.toLowerCase();
  switch (extension) {
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    case "heic":
      return "image/heic";
    case "heif":
      return "image/heif";
    case "pdf":
      return "application/pdf";
    default:
      return undefined;
  }
}

function fileNameFromContentDisposition(value: string | null) {
  if (!value) return undefined;

  const encoded = value.match(/filename\*=UTF-8''([^;]+)/i);
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1].trim().replace(/^"|"$/g, ""));
    } catch {
      return encoded[1].trim().replace(/^"|"$/g, "");
    }
  }

  return value.match(/filename="?([^";]+)"?/i)?.[1]?.trim();
}

export function bodyRecord(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {};
  }
  return body as Record<string, unknown>;
}

export function stringValue(value: unknown) {
  return typeof value === "string" && value ? value : undefined;
}

export function stringRecord(value: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

export function hasBearer(authorization: string | undefined) {
  return /^Bearer\s+.+$/i.test(authorization ?? "");
}

export function bytesToArrayBuffer(bytes: Uint8Array) {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function isFileLike(value: unknown): value is FileLike {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as FileLike).arrayBuffer === "function" &&
    typeof (value as FileLike).size === "number"
  );
}

type FileLike = {
  name?: string;
  type?: string;
  size: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
};

function ascii(bytes: Uint8Array, start: number, end: number) {
  return String.fromCharCode(...bytes.slice(start, end));
}
