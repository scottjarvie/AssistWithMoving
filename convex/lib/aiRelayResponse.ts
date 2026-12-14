import { ConvexError } from "convex/values";
import { sameImageFamily, sniffImageType, type ImageType } from "./media/uploadContract";
import { matchesNewEvidenceSignature } from "./mediaStorage";

export function matchesRelaySignature(bytes: Uint8Array, expected: string) {
  if (!expected.startsWith("image/")) return matchesNewEvidenceSignature(bytes, expected);
  const actual = sniffImageType(bytes.subarray(0, 4096));
  return actual !== null && sameImageFamily(actual, expected as ImageType);
}

const errors = {
  not_found: [404, "Upload authorization not found."],
  wrong_type: [415, "Send the declared original image or media type."],
  size_mismatch: [400, "Send exactly the declared number of raw bytes."],
  bad_hash: [422, "The original bytes do not match the declared SHA-256."],
  session_expired: [410, "The upload expired. Begin again with the same operationId."],
  session_superseded: [410, "This upload attempt is closed. Check upload_status or begin again."],
  invalid_parts: [400, "Use the chunk plan and send its receipts in order."],
  unavailable: [503, "The upload could not be confirmed. Keep the original and check upload_status before retrying."],
} as const;
type RelayCode = keyof typeof errors;

export function relayError(code: RelayCode): never {
  throw new ConvexError({ code, message: errors[code][1] });
}

export function relayFailure(error: unknown, fallback: RelayCode) {
  const key = error instanceof ConvexError && typeof error.data === "object" && error.data
    ? (error.data as { code?: string }).code : undefined;
  const code = key && Object.hasOwn(errors, key) ? key as RelayCode : fallback;
  const [status, message] = errors[code];
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "private, no-store" } });
}

export function writeMayHaveLanded(error: unknown) {
  if (!(error instanceof ConvexError) || typeof error.data !== "object") return true;
  return !["bad_hash", "wrong_type", "size_mismatch", "invalid_parts", "write_rejected"].includes(error.data?.code ?? "");
}

export function checkRelayType(request: Request, expected: string) {
  const type = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (type && type !== expected && type !== "application/octet-stream" && type !== "application/x-www-form-urlencoded") {
    relayError("wrong_type");
  }
}

export async function readRelayBytes(request: Request, maximum: number, exact = true) {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maximum || (exact && Number(length) !== maximum))) {
    relayError("size_mismatch");
  }
  const reader = request.body?.getReader();
  if (!reader) return relayError("size_mismatch");
  const bytes = new Uint8Array(maximum);
  let offset = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value.length > maximum - offset) relayError("size_mismatch");
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  if (exact && offset !== maximum) relayError("size_mismatch");
  return bytes.subarray(0, offset);
}
