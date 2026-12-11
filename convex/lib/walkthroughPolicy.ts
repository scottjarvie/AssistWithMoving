import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { WALKTHROUGH_DEFAULT_SECONDS, WALKTHROUGH_HARD_MAX_SECONDS } from "./walkthroughV2/walkthroughV2Core";

type LimitLayer = { walkthroughFreeMaxSeconds?: number; walkthroughProMaxSeconds?: number } | null | undefined;

export type WalkthroughAllowance = {
  plan: "free" | "pro";
  maxSeconds: number;
  hardMaxSeconds: number;
};

/** Seconds of tolerance between the browser's active clock and the server's allowance. */
export const WALKTHROUGH_DURATION_TOLERANCE_SEC = 0.5;
/** Frames, sheets and crops are JPEG; bound each so a staged walkthrough stays small. */
export const WALKTHROUGH_MAX_IMAGE_BYTES = 6 * 1024 * 1024;
export const WALKTHROUGH_MAX_SHEET_BYTES = 3 * 1024 * 1024;
/** Concurrent unexpired walkthroughs one person may keep in the 7-day staging area. */
export const WALKTHROUGH_MAX_OPEN_PER_PERSON = 12;
export const WALKTHROUGH_MAX_TRANSCRIPT_SEGMENTS = 400;
export const WALKTHROUGH_MAX_SEGMENT_CHARS = 600;
export const WALKTHROUGH_MAX_CHAPTERS = 60;

function usable(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * Free 15 s and Pro/Admin 120 s by default, from the same plan resolution the
 * storage limits use (paid tier, admin, or a live Pro pass). An operator can
 * change either default for everyone in `usageLimitSettings`, or for one owner
 * in `usageLimitOverrides`, and the next read applies it with no deploy. The
 * shared kit clamps every allowance to 300 seconds.
 */
export function resolveWalkthroughAllowance(plan: string | null | undefined, site: LimitLayer, override: LimitLayer): WalkthroughAllowance {
  const tier = plan === "pro" ? "pro" : "free";
  const key = tier === "pro" ? "walkthroughProMaxSeconds" : "walkthroughFreeMaxSeconds";
  const configured = [override?.[key], site?.[key]].find(usable) ?? WALKTHROUGH_DEFAULT_SECONDS[tier];
  return {
    plan: tier,
    maxSeconds: Math.min(WALKTHROUGH_HARD_MAX_SECONDS, configured),
    hardMaxSeconds: WALKTHROUGH_HARD_MAX_SECONDS,
  };
}

export async function walkthroughAllowanceFor(ctx: QueryCtx | MutationCtx, householdId: Id<"households">) {
  const { limitsFor } = await import("../usageLimits");
  const info = await limitsFor(ctx, householdId);
  return resolveWalkthroughAllowance(info.effective.plan, info.site, info.override);
}

/** Bytes a 16 kHz mono 16-bit WAV of `seconds` can occupy, plus a header allowance. */
export function maxWavBytes(seconds: number) {
  return Math.ceil((seconds + WALKTHROUGH_DURATION_TOLERANCE_SEC + 1) * 16_000) * 2 + 4_096;
}

/**
 * `riffEnd` is where the RIFF chunk says the file ends and `dataOffset` is where
 * the samples start, so callers can prove both fit the real file.
 */
export type WavInfo = { sampleRate: number; channels: number; bitsPerSample: number; riffEnd: number; dataOffset: number; dataBytes: number; durationSec: number };

/** Read a RIFF/WAVE header. Returns null for anything that is not PCM WAV. */
export function parseWavHeader(bytes: Uint8Array): WavInfo | null {
  if (bytes.length < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (text(0) !== "RIFF" || text(8) !== "WAVE") return null;
  const riffEnd = 8 + view.getUint32(4, true);
  let offset = 12;
  let format: { channels: number; sampleRate: number; bitsPerSample: number; audioFormat: number } | null = null;
  while (offset + 8 <= bytes.length) {
    const id = text(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt " && body + 16 <= bytes.length) {
      format = {
        audioFormat: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bitsPerSample: view.getUint16(body + 14, true),
      };
    } else if (id === "data") {
      if (!format || format.audioFormat !== 1 || !format.channels || !format.sampleRate || !format.bitsPerSample || format.bitsPerSample % 8) return null;
      const frameBytes = format.channels * (format.bitsPerSample / 8);
      return {
        sampleRate: format.sampleRate,
        channels: format.channels,
        bitsPerSample: format.bitsPerSample,
        riffEnd,
        dataOffset: body,
        dataBytes: size,
        durationSec: size / frameBytes / format.sampleRate,
      };
    }
    offset = body + size + (size % 2);
  }
  return null;
}

/**
 * The audio track may never run longer than the capture was allowed to, and,
 * when the person keeps the original clip, never longer than the clip itself.
 */
export function wavDurationCeiling(args: {
  maxSecondsAtCapture: number;
  declaredDurationSec: number;
  measuredDurationSec?: number;
  retainVideoClip: boolean;
}) {
  const allowance = args.maxSecondsAtCapture + WALKTHROUGH_DURATION_TOLERANCE_SEC;
  if (!args.retainVideoClip) return allowance;
  // Recorder and container clocks drift by a few tenths; allow that drift
  // around the clip, never past the plan allowance.
  const media = Math.max(args.measuredDurationSec ?? args.declaredDurationSec, args.declaredDurationSec);
  return Math.min(allowance, media + WALKTHROUGH_DURATION_TOLERANCE_SEC);
}

/** Lower-case hex for a SHA-256 given as hex or base64 (Convex `_storage` uses base64). */
export function sha256Hex(value: string | undefined | null): string | null {
  if (!value) return null;
  if (/^[0-9a-f]{64}$/i.test(value)) return value.toLowerCase();
  try {
    const binary = atob(value);
    if (binary.length !== 32) return null;
    return Array.from(binary, (char) => char.charCodeAt(0).toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

/** True when the first bytes really are the kind the relay is about to serve. */
export function matchesStagedMagic(contentType: "image/jpeg" | "audio/wav", head: Uint8Array) {
  if (contentType === "image/jpeg") return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  const text = (offset: number) => String.fromCharCode(...head.subarray(offset, offset + 4));
  return head.length >= 12 && text(0) === "RIFF" && text(8) === "WAVE";
}
