// assist-walkthrough-v2-review v2.1.0 sha256:bafc38040c34a5b1e9a2e3a13c5693db0bdf301555a2d4d08f99d9a94193f9c3
// Synced from assistwithlife shared/walkthrough-v2/review.ts. Do not edit here; change it upstream and re-sync.
import { WALKTHROUGH_MAX_CANDIDATES, chapterNumberAt, renumberWalkthroughFrames, walkthroughOrientation } from "./core";

export const WALKTHROUGH_V2_REVIEW_VERSION = "2.1.0";

/** One frame step at 30 fps, for the "Pick a frame" scrubber's nudge buttons. */
export const WALKTHROUGH_SCRUB_STEP_SEC = 1 / 30;

export type ReviewableWalkthroughFrame = {
  frameNumber: number;
  timestampSec: number;
  isManualSnap: boolean;
  chapterNumber: number;
  width?: number;
  height?: number;
};

/** `auto`: chosen by the picker. `snap`: Tap-to-Snap while recording. `pick`: added during review. */
export type WalkthroughReviewOrigin = "auto" | "snap" | "pick";

export type WalkthroughReviewItem<T extends ReviewableWalkthroughFrame> = {
  key: string;
  frame: T;
  origin: WalkthroughReviewOrigin;
  removed: boolean;
};

export type WalkthroughReviewState<T extends ReviewableWalkthroughFrame> = {
  items: WalkthroughReviewItem<T>[];
  picks: number;
};

const byTime = <T extends ReviewableWalkthroughFrame>(a: WalkthroughReviewItem<T>, b: WalkthroughReviewItem<T>) =>
  a.frame.timestampSec - b.frame.timestampSec || a.key.localeCompare(b.key);

/** Start a review with every captured frame kept. Keys use the captured frame numbers. */
export function createWalkthroughReview<T extends ReviewableWalkthroughFrame>(frames: readonly T[]): WalkthroughReviewState<T> {
  const keys = new Set<string>();
  const items = frames.map((frame) => {
    const key = `frame-${frame.frameNumber}`;
    if (keys.has(key)) throw new Error(`Frame #${frame.frameNumber} appears more than once.`);
    keys.add(key);
    return { key, frame, origin: frame.isManualSnap ? "snap" as const : "auto" as const, removed: false };
  });
  return { items: items.sort(byTime), picks: 0 };
}

export function keptWalkthroughItems<T extends ReviewableWalkthroughFrame>(state: WalkthroughReviewState<T>) {
  return state.items.filter((item) => !item.removed);
}

/** The frames to save, in time order, with the review's picks tagged as manual snaps. */
export function keptWalkthroughFrames<T extends ReviewableWalkthroughFrame>(state: WalkthroughReviewState<T>): T[] {
  return keptWalkthroughItems(state).map((item) => item.frame);
}

export function walkthroughReviewCounts<T extends ReviewableWalkthroughFrame>(state: WalkthroughReviewState<T>) {
  const kept = keptWalkthroughItems(state);
  return {
    total: state.items.length,
    kept: kept.length,
    removed: state.items.length - kept.length,
    picks: kept.filter((item) => item.origin === "pick").length,
    canAdd: kept.length < WALKTHROUGH_MAX_CANDIDATES,
  };
}

/** Remove or restore one frame. Restoring is refused once 60 frames are kept. */
export function setWalkthroughFrameRemoved<T extends ReviewableWalkthroughFrame>(
  state: WalkthroughReviewState<T>, key: string, removed: boolean,
): WalkthroughReviewState<T> {
  const item = state.items.find((entry) => entry.key === key);
  if (!item) throw new Error("That frame is not in this review.");
  if (item.removed === removed) return state;
  if (!removed && !walkthroughReviewCounts(state).canAdd) throw new RangeError("A walkthrough can keep up to 60 frames.");
  return { ...state, items: state.items.map((entry) => entry === item ? { ...entry, removed } : entry) };
}

/**
 * Add a frame the person picked from the video. It is always kept as a manual snap and never
 * merged with a similar frame: the person chose it on purpose.
 */
export function addWalkthroughPick<T extends ReviewableWalkthroughFrame>(
  state: WalkthroughReviewState<T>,
  pick: Omit<T, "frameNumber" | "chapterNumber" | "isManualSnap"> & { timestampSec: number },
  chapterMarksSec: readonly number[] = [],
): WalkthroughReviewState<T> {
  if (!walkthroughReviewCounts(state).canAdd) throw new RangeError("A walkthrough can keep up to 60 frames.");
  if (!Number.isFinite(pick.timestampSec) || pick.timestampSec < 0) throw new RangeError("Pick a time inside the video.");
  const frameNumber = state.items.reduce((max, item) => Math.max(max, item.frame.frameNumber), 0) + 1;
  const frame = {
    ...pick, frameNumber, isManualSnap: true, chapterNumber: chapterNumberAt(pick.timestampSec, chapterMarksSec),
  } as unknown as T;
  const item: WalkthroughReviewItem<T> = { key: `pick-${state.picks + 1}`, frame, origin: "pick", removed: false };
  return { items: [...state.items, item].sort(byTime), picks: state.picks + 1 };
}

/** The number each kept frame will be saved with (1…n in time order); null for removed frames. */
export function walkthroughSaveNumbers<T extends ReviewableWalkthroughFrame>(state: WalkthroughReviewState<T>): Map<string, number | null> {
  const kept = keptWalkthroughItems(state);
  const numbered = renumberWalkthroughFrames(kept.map((item) => ({ ...item.frame, key: item.key })));
  const numbers = new Map<string, number | null>(state.items.map((item) => [item.key, null]));
  for (const frame of numbered) numbers.set(frame.key, frame.frameNumber);
  return numbers;
}

/** Wrap-around step for lightbox previous/next. */
export function stepWalkthroughIndex(index: number, delta: number, length: number): number {
  if (length <= 0) return -1;
  return ((index + delta) % length + length) % length;
}

/** `m:ss`, or `m:ss.s` with tenths for precise scrubbing. */
export function formatWalkthroughTime(seconds: number, tenths = false): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const whole = Math.floor(safe);
  const base = `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
  return tenths ? `${base}.${Math.floor((safe - whole) * 10)}` : base;
}

export function clampWalkthroughTime(seconds: number, durationSec: number): number {
  if (!Number.isFinite(seconds)) return 0;
  const end = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  return Math.min(end, Math.max(0, seconds));
}

/** A CSS `aspect-ratio` value for a frame, so portrait frames render portrait with no bars. */
export function walkthroughAspectRatio(width: number | undefined, height: number | undefined, fallback = "4 / 3"): string {
  return width && height && width > 0 && height > 0 ? `${Math.round(width)} / ${Math.round(height)}` : fallback;
}

export function walkthroughFrameOrientation(frame: { width?: number; height?: number }) {
  return walkthroughOrientation(frame.width ?? 0, frame.height ?? 0);
}
