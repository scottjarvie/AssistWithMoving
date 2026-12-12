// assist-walkthrough-v2-core v2.1.0 sha256:6b974c87967775a8a147d697f804fed25c2a9440d915e89812227e22304cd268
// Synced from assistwithlife shared/walkthrough-v2/core.ts. Do not edit here; change it upstream and re-sync.
export const WALKTHROUGH_V2_VERSION = "2.1.0";
export const WALKTHROUGH_DEFAULT_SECONDS = { free: 15, pro: 120 } as const;
export const WALKTHROUGH_HARD_MAX_SECONDS = 300;
export const WALKTHROUGH_MAX_CANDIDATES = 60;
export const WALKTHROUGH_STAGING_TTL_MS = 7 * 86_400_000;
export const WALKTHROUGH_AUDIO_SAMPLE_RATE = 16_000;

export function toGray(rgba: ArrayLike<number>, width: number, height: number): Uint8Array {
  const gray = new Uint8Array(width * height);
  for (let i = 0, pixel = 0; i < gray.length; i += 1, pixel += 4) {
    gray[i] = (299 * rgba[pixel] + 587 * rgba[pixel + 1] + 114 * rgba[pixel + 2]) / 1_000;
  }
  return gray;
}

export function laplacianVariance(gray: ArrayLike<number>, width: number, height: number): number {
  if (width < 3 || height < 3 || gray.length < width * height) return 0;
  let sum = 0;
  let squares = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const value = gray[i - width] + gray[i + width] + gray[i - 1] + gray[i + 1] - 4 * gray[i];
      sum += value;
      squares += value * value;
    }
  }
  const count = (width - 2) * (height - 2);
  return Math.max(0, squares / count - (sum / count) ** 2);
}

/** Mean-normalized exposure changes contribute less than a change in spatial contrast. */
export function frameDifference(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (!a.length || a.length !== b.length) throw new RangeError("Compare equally sized luminance grids.");
  let shift = 0;
  let delta = 0;
  for (let i = 0; i < a.length; i += 1) {
    shift += a[i] - b[i];
    delta += Math.abs(a[i] - b[i]);
  }
  return (delta - Math.abs(shift) * 0.5) / (255 * a.length);
}

/** Interior silences flanked by speech, measured at the center of each pause. PCM is in [-1, 1]. */
export function detectSpeechPauses(pcm: ArrayLike<number>): number[] {
  const windowSize = 320; // 20 ms at 16 kHz
  const rms: number[] = [];
  for (let start = 0; start + windowSize <= pcm.length; start += windowSize) {
    let squares = 0;
    for (let i = start; i < start + windowSize; i += 1) squares += pcm[i] ** 2;
    rms.push(Math.sqrt(squares / windowSize));
  }
  const ordered = [...rms].sort((a, b) => a - b);
  const floor = ordered[Math.floor(ordered.length * 0.15)] ?? 0;
  const peak = Math.max(ordered[Math.floor(ordered.length * 0.9)] ?? 0, (ordered.at(-1) ?? 0) * 0.35);
  if (peak < 0.003) return [];
  const quiet = Math.min(peak * 0.5, Math.max(0.002, floor * 1.6, peak * 0.12));
  const marks: number[] = [];
  let silenceStart = -1;
  let speechWindows = 0;
  for (let i = 0; i < rms.length; i += 1) {
    if (rms[i] <= quiet) {
      if (silenceStart === -1) silenceStart = i;
      continue;
    }
    if (silenceStart >= 0 && i - silenceStart >= 15) {
      if (speechWindows >= 4 && rms.slice(i, i + 6).filter((value) => value > quiet).length >= 4) {
        marks.push((silenceStart + i) / 100);
      }
      speechWindows = 0;
    }
    silenceStart = -1;
    speechWindows += 1;
  }
  return marks;
}

export type WalkthroughFrameSample = {
  timestampSec: number;
  sharpnessScore: number;
  /** Small, identically sized luminance grid for clip-wide comparison. */
  luma: Uint8Array;
  /** Columns in `luma`. Inferred (4:3 first) when omitted. */
  lumaWidth?: number;
  isManualSnap?: boolean;
};

export type AdaptiveKeyframeOptions = {
  durationSec: number;
  voicePauseMarksSec?: readonly number[];
  chapterMarksSec?: readonly number[];
  /** Overrides `walkthroughFrameTarget(durationSec)` for automatic picks. */
  targetFrames?: number;
};

/** Typical 15–120 second walkthroughs keep this many distinct automatic views. */
export const WALKTHROUGH_TARGET_FRAMES = { min: 10, max: 25 } as const;

/** How many photos a clip of this length should keep, before manual snaps add to it. */
export function walkthroughFrameTarget(durationSec: number): number {
  const { min, max } = WALKTHROUGH_TARGET_FRAMES;
  if (!Number.isFinite(durationSec) || durationSec <= 0) return min;
  return Math.max(min, Math.min(max, Math.round(8 + durationSec * 0.15)));
}

function gridWidth(length: number, width?: number): number {
  if (width && Number.isSafeInteger(width) && width > 0 && length % width === 0) return width;
  const guess = Math.max(1, Math.round(Math.sqrt(length * 4 / 3)));
  for (let offset = 0; offset < length; offset += 1) {
    for (const candidate of [guess + offset, guess - offset]) {
      if (candidate >= 1 && candidate <= length && length % candidate === 0) return candidate;
    }
  }
  return length;
}

const POPCOUNT = Uint8Array.from({ length: 256 }, (_, value) => {
  let bits = 0;
  for (let rest = value; rest; rest >>= 1) bits += rest & 1;
  return bits;
});

/**
 * A 64-bit difference hash (8 bytes) of a luminance grid. It ignores overall exposure and small
 * camera drift, so two shots of the same view land a few bits apart.
 */
export function perceptualHash(luma: ArrayLike<number>, width?: number): Uint8Array {
  const hash = new Uint8Array(8);
  if (!luma.length) return hash;
  const columns = gridWidth(luma.length, width);
  const rows = Math.max(1, Math.floor(luma.length / columns));
  const cells = new Float64Array(72);
  for (let cy = 0; cy < 8; cy += 1) {
    const y0 = Math.floor(cy * rows / 8);
    const y1 = Math.max(y0 + 1, Math.floor((cy + 1) * rows / 8));
    for (let cx = 0; cx < 9; cx += 1) {
      const x0 = Math.floor(cx * columns / 9);
      const x1 = Math.max(x0 + 1, Math.floor((cx + 1) * columns / 9));
      let sum = 0;
      let count = 0;
      for (let y = y0; y < Math.min(y1, rows); y += 1) {
        for (let x = x0; x < Math.min(x1, columns); x += 1) {
          sum += luma[y * columns + x];
          count += 1;
        }
      }
      cells[cy * 9 + cx] = count ? sum / count : 0;
    }
  }
  for (let bit = 0; bit < 64; bit += 1) {
    const row = Math.floor(bit / 8);
    const column = bit % 8;
    // A small dead band keeps flat areas from flipping bits on sensor noise.
    if (cells[row * 9 + column] + 1.5 < cells[row * 9 + column + 1]) hash[bit >> 3] |= 1 << (bit & 7);
  }
  return hash;
}

/** Differing bits between two perceptual hashes (0–64). */
export function hashDistance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) throw new RangeError("Compare equally sized hashes.");
  let bits = 0;
  for (let i = 0; i < a.length; i += 1) bits += POPCOUNT[(a[i] ^ b[i]) & 255];
  return bits;
}

const SCENE_DELTA = 0.075;
const SHARPNESS_FLOOR = 2;
/** Far apart in time, two views must be this close (out of 64 bits) and nearly identical to repeat. */
const HASH_DUPLICATE_BITS = 8;
/** Within `LOCAL_WINDOW_SEC`, views this close count as the same stop. */
const HASH_LOCAL_BITS = 12;
const LOCAL_WINDOW_SEC = 4;
/** Two stops repeat only below this luma difference (and within 3 hash bits). */
const STOP_REPEAT_DELTA = 0.015;
/** A new shot starts once the view has drifted this far from where the current one began. */
const HASH_SCENE_BITS = 14;

/**
 * Choose a small set of sharp, visually distinct keyframes: about `walkthroughFrameTarget` views
 * (10–25 for typical clips), never near-duplicates of one another. Every manual snap is kept
 * as-is, and each chapter keeps a sharp opening frame. Speech pauses favour the shot they fall in.
 */
export function selectAdaptiveKeyframes<T extends WalkthroughFrameSample>(
  samples: readonly T[],
  { durationSec, voicePauseMarksSec = [], chapterMarksSec = [], targetFrames }: AdaptiveKeyframeOptions,
): T[] {
  const ordered = samples.filter((frame) => Number.isFinite(frame.timestampSec) &&
    frame.timestampSec >= 0 && frame.timestampSec <= durationSec &&
    Number.isFinite(frame.sharpnessScore) && frame.sharpnessScore >= 0 && frame.luma.length > 0)
    .sort((a, b) => a.timestampSec - b.timestampSec);
  const chosen = new Set(ordered.filter((frame) => frame.isManualSnap));
  if (chosen.size > WALKTHROUGH_MAX_CANDIDATES) throw new RangeError("A walkthrough can have up to 60 snaps.");
  const target = Math.min(WALKTHROUGH_MAX_CANDIDATES, Math.max(1, Math.round(
    targetFrames !== undefined && Number.isFinite(targetFrames) ? targetFrames : walkthroughFrameTarget(durationSec),
  )));
  const hashes = new Map<T, Uint8Array>(ordered.map((frame) => [frame, perceptualHash(frame.luma, frame.lumaWidth)]));
  const hashOf = (frame: T) => hashes.get(frame)!;
  const automatic = ordered.filter((frame) => !frame.isManualSnap);
  const sharpness = automatic.map((frame) => frame.sharpnessScore).sort((a, b) => a - b);
  const maxSharpness = sharpness.at(-1) ?? 0;
  const threshold = Math.max(
    SHARPNESS_FLOOR, (sharpness[Math.floor(sharpness.length * 0.75)] ?? 0) * 0.3, maxSharpness * 0.05,
  );
  const sharp = automatic.filter((frame) => frame.sharpnessScore >= threshold);
  const add = (frame: T) => {
    if (chosen.size < WALKTHROUGH_MAX_CANDIDATES) chosen.add(frame);
  };
  const chapterOf = (frame: T) => chapterNumberAt(frame.timestampSec, chapterMarksSec);
  // Within a few seconds, two similar frames are the same stop: compare loosely. Across the clip,
  // a garden row or a hallway repeats its layout, so only a near-exact match is a true revisit.
  const sameView = (a: T, b: T) => {
    const difference = frameDifference(a.luma, b.luma);
    const bits = hashDistance(hashOf(a), hashOf(b));
    if (Math.abs(a.timestampSec - b.timestampSec) <= LOCAL_WINDOW_SEC) return difference < SCENE_DELTA || bits <= HASH_LOCAL_BITS;
    return difference < SCENE_DELTA * 0.5 && bits <= HASH_DUPLICATE_BITS;
  };
  // A chapter opener only suppresses repeats inside its own chapter.
  const anchors = new Set<T>();

  // Each chapter opens on a sharp frame unless a snap already shows that moment.
  for (const time of chapterMarksSec) {
    if (time < 0 || time > durationSec || !Number.isFinite(time)) continue;
    const anchor = sharp.filter((frame) => frame.timestampSec >= time && frame.timestampSec - time <= 1.25 &&
      chapterOf(frame) === chapterNumberAt(time, chapterMarksSec))
      .sort((a, b) => Math.abs(a.timestampSec - time - 0.12) - Math.abs(b.timestampSec - time - 0.12) ||
        b.sharpnessScore - a.sharpnessScore)[0];
    const covered = anchor && [...chosen].some((other) => chapterOf(other) === chapterOf(anchor) &&
      Math.abs(other.timestampSec - anchor.timestampSec) <= 0.4 && frameDifference(anchor.luma, other.luma) < SCENE_DELTA);
    if (anchor && !covered && chosen.size < WALKTHROUGH_MAX_CANDIDATES) {
      anchors.add(anchor);
      add(anchor);
    }
  }

  // Stops: stretches where the camera holds still. Each is something the person chose to look at,
  // so a stop is kept even when its layout resembles another stop (a row of similar plants).
  const motion = new Map<T, number>();
  for (let i = 0; i < automatic.length; i += 1) {
    const frame = automatic[i];
    const near = [automatic[i - 1], automatic[i + 1]].filter((other) => other &&
      Math.abs(other.timestampSec - frame.timestampSec) <= 1.5 && chapterOf(other) === chapterOf(frame));
    motion.set(frame, near.length ? Math.min(...near.map((other) => frameDifference(frame.luma, other.luma))) : 1);
  }
  const motions = [...motion.values()].sort((a, b) => a - b);
  const steadyLimit = Math.min(SCENE_DELTA * 0.5, Math.max(0.012, (motions[Math.floor(motions.length * 0.2)] ?? 0) * 2));
  type Shot = { best: T; start: number; end: number; change: number; stop: boolean };
  const shots: Shot[] = [];
  const inStop = new Set<T>();
  let run: T[] = [];
  const closeRun = () => {
    const steady = run.filter((frame) => frame.sharpnessScore >= threshold);
    if (run.length >= 2 && run.at(-1)!.timestampSec - run[0].timestampSec >= 0.3 && steady.length) {
      const best = steady.reduce((top, frame) => frame.sharpnessScore > top.sharpnessScore ? frame : top);
      shots.push({ best, start: run[0].timestampSec, end: run.at(-1)!.timestampSec, change: 1, stop: true });
      for (const frame of run) inStop.add(frame);
    }
    run = [];
  };
  for (const frame of automatic) {
    const previous = run.at(-1);
    if ((motion.get(frame) ?? 1) >= steadyLimit || (previous && (chapterOf(previous) !== chapterOf(frame) ||
      frame.timestampSec - previous.timestampSec > 1.5 || frameDifference(run[0].luma, frame.luma) >= SCENE_DELTA))) closeRun();
    if ((motion.get(frame) ?? 1) < steadyLimit) run.push(frame);
  }
  closeRun();

  // Movement between stops: a new shot starts once the view drifts far from where it began.
  let first: T | undefined;
  let moving: Shot | undefined;
  for (const frame of sharp) {
    if (inStop.has(frame)) {
      first = moving = undefined;
      continue;
    }
    const change = first ? frameDifference(first.luma, frame.luma) : 1;
    const drift = first ? hashDistance(hashOf(first), hashOf(frame)) : 64;
    if (!first || !moving || chapterOf(first) !== chapterOf(frame) ||
      (change >= SCENE_DELTA && drift >= HASH_SCENE_BITS) || change >= SCENE_DELTA * 3) {
      first = frame;
      moving = { best: frame, start: frame.timestampSec, end: frame.timestampSec, change, stop: false };
      shots.push(moving);
    } else {
      moving.end = frame.timestampSec;
      if (frame.sharpnessScore > moving.best.sharpnessScore) moving.best = frame;
    }
  }

  const stopFrames = new Set(shots.filter((shot) => shot.stop).map((shot) => shot.best));
  // Two stops only repeat when they show practically the same picture.
  const duplicates = (frame: T, other: T) => stopFrames.has(frame) && stopFrames.has(other)
    ? frameDifference(frame.luma, other.luma) < STOP_REPEAT_DELTA && hashDistance(hashOf(frame), hashOf(other)) <= 3
    : sameView(frame, other);
  const repeatsChosen = (frame: T) => [...chosen].some((other) =>
    (!anchors.has(other) || chapterOf(other) === chapterOf(frame)) && duplicates(frame, other));

  const spacing = sharp.length > 1 ? durationSec / sharp.length : 0;
  const voice = voicePauseMarksSec.filter((mark) => Number.isFinite(mark) && mark >= 0 && mark <= durationSec);
  // Stopping on a view, lingering, a pause in speech and a crisp frame all make a shot worth keeping.
  const score = (shot: Shot) => {
    const dwell = Math.min(6, shot.end - shot.start + spacing);
    const paused = voice.some((mark) => mark >= shot.start - 0.6 && mark <= shot.end + 0.6);
    const crisp = maxSharpness > 0 ? Math.sqrt(shot.best.sharpnessScore / maxSharpness) : 1;
    return (0.4 + dwell / 6) * (0.35 + 0.65 * crisp) * (paused ? 1.5 : 1) * (shot.stop ? 2 : 0.8 + 0.2 * Math.min(1, shot.change / 0.3));
  };
  const budget = Math.max(0, target - chosen.size);
  let picked = 0;
  for (const shot of [...shots].sort((a, b) => score(b) - score(a) || a.start - b.start)) {
    if (picked >= budget) break;
    if (repeatsChosen(shot.best)) continue;
    add(shot.best);
    picked += 1;
  }

  // A shot can drift into a second distinct view before the cut. Fill toward the minimum only with
  // frames that pass the same distinctness test, and stop short when the clip has little to show:
  // a short clip of four plants should give four photos, not ten near-copies.
  const floor = Math.min(WALKTHROUGH_TARGET_FRAMES.min, target);
  if (chosen.size < floor) {
    const gap = Math.max(0.5, durationSec / (target * 3));
    for (const frame of [...sharp].sort((a, b) => b.sharpnessScore - a.sharpnessScore)) {
      if (chosen.size >= floor) break;
      if ([...chosen].every((other) => !sameView(frame, other) &&
        (other.isManualSnap || Math.abs(other.timestampSec - frame.timestampSec) >= gap))) add(frame);
    }
  }
  if (!chosen.size && automatic.length) {
    add(automatic.reduce((best, frame) => frame.sharpnessScore > best.sharpnessScore ? frame : best));
  }
  return [...chosen].sort((a, b) => a.timestampSec - b.timestampSec);
}

export type WalkthroughOrientation = "portrait" | "landscape" | "square";

/** Orientation from displayed pixel size (`videoWidth`/`videoHeight`, `naturalWidth`/`naturalHeight`). */
export function walkthroughOrientation(width: number, height: number): WalkthroughOrientation {
  if (!(width > 0) || !(height > 0)) return "landscape";
  const ratio = width / height;
  return ratio < 0.97 ? "portrait" : ratio > 1.03 ? "landscape" : "square";
}

/** Scale a frame to fit `edge` on its longest side while keeping its exact aspect ratio. */
export function fitWalkthroughFrame(width: number, height: number, edge: number): { width: number; height: number } {
  if (!(width > 0) || !(height > 0) || !(edge > 0)) return { width: 1, height: 1 };
  const scale = Math.min(1, edge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export type WalkthroughFrameNumber = number;
export type WalkthroughCandidate = {
  frameNumber: WalkthroughFrameNumber;
  timestampSec: number;
  sharpnessScore: number;
  isManualSnap: boolean;
  chapterNumber: number;
  hasDetailCrop: boolean;
};
export type CropBox = { x: number; y: number; width: number; height: number };

export type ContactSheetTile = CropBox & { frameNumber: WalkthroughFrameNumber; label: string };
export type ContactSheetPlan = { sheetNumber: number; width: number; height: number; tiles: ContactSheetTile[] };
export type ContactSheetManifest = ContactSheetPlan & { url: string };

export type ContactSheetOptions = {
  /** Frame width ÷ height. Tiles take this exact shape, so portrait frames fill portrait tiles. */
  aspectRatio?: number;
};

/** Tile size for a frame shape: 360×270 for the classic 4:3 sheet, otherwise the frame's own shape. */
export function contactSheetTileSize(aspectRatio?: number): { width: number; height: number } {
  if (aspectRatio === undefined || !Number.isFinite(aspectRatio) || aspectRatio <= 0) return { width: 360, height: 270 };
  const ratio = Math.min(21 / 9, Math.max(9 / 21, aspectRatio));
  return ratio >= 1 ? { width: 360, height: Math.round(360 / ratio) } : { width: Math.round(480 * ratio), height: 480 };
}

export function computeContactSheetPlan(
  candidates: readonly Pick<WalkthroughCandidate, "frameNumber" | "timestampSec" | "isManualSnap" | "chapterNumber">[],
  { aspectRatio }: ContactSheetOptions = {},
): ContactSheetPlan[] {
  if (candidates.length > WALKTHROUGH_MAX_CANDIDATES) throw new RangeError("A walkthrough can have up to 60 frames.");
  const tileSize = contactSheetTileSize(aspectRatio);
  const sheets: ContactSheetPlan[] = [];
  let lastChapter = 1;
  for (let i = 0; i < candidates.length; i += 1) {
    const frame = candidates[i];
    const tile = i % 20;
    if (!tile) sheets.push({ sheetNumber: sheets.length + 1, width: tileSize.width * 5, height: tileSize.height * 4, tiles: [] });
    const seconds = Math.floor(frame.timestampSec);
    let label = `#${String(frame.frameNumber).padStart(2, "0")} · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    if (frame.isManualSnap) label += "  ★";
    if (frame.chapterNumber > lastChapter) label += `  CH${frame.chapterNumber}`;
    lastChapter = Math.max(lastChapter, frame.chapterNumber);
    sheets[sheets.length - 1].tiles.push({
      frameNumber: frame.frameNumber,
      x: (tile % 5) * tileSize.width, y: Math.floor(tile / 5) * tileSize.height,
      width: tileSize.width, height: tileSize.height, label,
    });
  }
  return sheets;
}

/** Number frames 1…n in time order, as a fresh capture does. Ties keep their given order. */
export function renumberWalkthroughFrames<T extends { frameNumber: number; timestampSec: number }>(frames: readonly T[]): T[] {
  return frames.map((frame, index) => ({ frame, index }))
    .sort((a, b) => a.frame.timestampSec - b.frame.timestampSec || a.index - b.index)
    .map(({ frame }, index) => ({ ...frame, frameNumber: index + 1 }));
}

export type LuminanceImage = { gray: ArrayLike<number>; width: number; height: number };

/** A square cut from source pixels, optionally centered on the most edge-rich quadrant. */
export function computeDetailCrop(width: number, height: number, analysis?: LuminanceImage): CropBox | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
    Math.min(width, height) < 1 || Math.max(width, height) <= 1920) return null;
  const size = Math.min(1200, width, height);
  let centerX = width / 2;
  let centerY = height / 2;
  if (analysis && analysis.width >= 3 && analysis.height >= 3 && analysis.gray.length >= analysis.width * analysis.height) {
    const energy = [0, 0, 0, 0];
    const count = [0, 0, 0, 0];
    const { gray, width: columns, height: rows } = analysis;
    for (let y = 0; y < rows - 1; y += 1) {
      for (let x = 0; x < columns - 1; x += 1) {
        const pixel = y * columns + x;
        const quadrant = Number(x >= (columns - 1) / 2) + 2 * Number(y >= (rows - 1) / 2);
        energy[quadrant] += Math.abs(gray[pixel] - gray[pixel + 1]) + Math.abs(gray[pixel] - gray[pixel + columns]);
        count[quadrant] += 1;
      }
    }
    const means = energy.map((value, i) => value / count[i]);
    const best = means.indexOf(Math.max(...means));
    if (means[best] > Math.min(...means) * 1.25 && means[best] > 2) {
      centerX = width * (best % 2 ? 0.75 : 0.25);
      centerY = height * (best >= 2 ? 0.75 : 0.25);
    }
  }
  return {
    x: Math.round(Math.max(0, Math.min(width - size, centerX - size / 2))),
    y: Math.round(Math.max(0, Math.min(height - size, centerY - size / 2))),
    width: size,
    height: size,
  };
}

export type TranscriptSegment = { startSec: number; endSec: number; text: string };

export function chapterNumberAt(timestampSec: number, chapterMarksSec: readonly number[]): number {
  return 1 + chapterMarksSec.filter((mark) => mark <= timestampSec).length;
}

/** Return transcript indexes overlapping each frame's time window within its chapter. */
export function alignTranscriptToCandidates<T extends { timestampSec: number; chapterNumber?: number }>(
  candidates: readonly T[], transcript: readonly TranscriptSegment[], chapterMarksSec: readonly number[] = [],
): (T & { chapterNumber: number; segmentIndexes: number[] })[] {
  const marks = [...chapterMarksSec].filter((mark) => mark >= 0 && Number.isFinite(mark)).sort((a, b) => a - b);
  const chaptered = candidates.map((frame) => ({
    ...frame, chapterNumber: frame.chapterNumber ?? chapterNumberAt(frame.timestampSec, marks),
  }));
  return chaptered.map((frame) => {
    const { timestampSec: time, chapterNumber } = frame;
    const chapterStart = marks[chapterNumber - 2] ?? 0;
    const chapterEnd = marks[chapterNumber - 1] ?? Infinity;
    let start = chapterStart;
    let end = chapterEnd;
    for (const neighbor of chaptered) {
      if (neighbor.chapterNumber !== chapterNumber) continue;
      const midpoint = (neighbor.timestampSec + time) / 2;
      if (neighbor.timestampSec < time) start = Math.max(start, midpoint);
      if (neighbor.timestampSec > time) end = Math.min(end, midpoint);
    }
    const segmentIndexes = transcript.flatMap((segment, i) => {
      if (!Number.isFinite(segment.startSec) || !Number.isFinite(segment.endSec) ||
        segment.startSec < 0 || segment.endSec < segment.startSec) return [];
      const overlaps = segment.startSec < end && (segment.endSec > start || segment.startSec >= start);
      return overlaps ? [i] : [];
    });
    return { ...frame, segmentIndexes };
  });
}

export type WalkthroughStagingState =
  | { status: "staged"; expiresAt: number }
  | { status: "kept"; expiresAt: null; recordId: string }
  | { status: "dismissed"; expiresAt: null };

export type StagingAsset = { id: string; storageKeys: readonly string[] } & WalkthroughStagingState;
export type StagedWalkthroughCandidate = WalkthroughCandidate & StagingAsset & { walkthroughId: string };

export function walkthroughStagingExpiry(now: number): number {
  return now + WALKTHROUGH_STAGING_TTL_MS;
}

export type WalkthroughPage<T> = { items: T[]; nextCursor: string | null; totalCount: number };

export type WalkthroughTriagePayload = {
  walkthroughId: string;
  durationSec: number;
  transcript: readonly TranscriptSegment[];
  chapterMarksSec: readonly number[];
  contactSheets: readonly ContactSheetManifest[];
  candidates: WalkthroughPage<WalkthroughCandidate & {
    status: WalkthroughStagingState["status"];
    expiresAt: number | null;
    segmentIndexes: number[];
  }>;
};

export type WalkthroughFrameDetail = WalkthroughCandidate & { url: string; detailCropUrl?: string };
export type WalkthroughFramesPayload = WalkthroughPage<WalkthroughFrameDetail> & {
  unavailableFrameNumbers: WalkthroughFrameNumber[];
};
export type WalkthroughPromotionRequest = {
  walkthroughId: string;
  keepers: readonly { frameNumber: WalkthroughFrameNumber; recordId: string }[];
  dismissRemaining?: boolean;
};

export function planStagingSweep<T extends StagingAsset>(assets: readonly T[], now: number): T[] {
  return assets.filter((asset) => asset.status === "staged" && asset.expiresAt <= now);
}

export function planKeeperPromotions(
  candidates: readonly StagedWalkthroughCandidate[], request: WalkthroughPromotionRequest, now: number,
) {
  if (!Number.isFinite(now) || candidates.some((frame) => frame.walkthroughId !== request.walkthroughId)) {
    throw new Error("Promotion requires a valid timestamp and candidates from the requested walkthrough.");
  }
  const byNumber = new Map(candidates.map((frame) => [frame.frameNumber, frame]));
  if (byNumber.size !== candidates.length || byNumber.size > WALKTHROUGH_MAX_CANDIDATES) {
    throw new Error("The walkthrough has invalid frame numbering.");
  }
  const keepers = new Set<WalkthroughFrameNumber>();
  const promote: { asset: StagedWalkthroughCandidate; recordId: string }[] = [];
  const alreadyKept: WalkthroughFrameNumber[] = [];
  for (const { frameNumber, recordId } of request.keepers) {
    if (keepers.has(frameNumber)) throw new Error(`Frame #${frameNumber} was requested more than once.`);
    keepers.add(frameNumber);
    const asset = byNumber.get(frameNumber);
    if (asset?.status === "kept" && asset.recordId === recordId) {
      alreadyKept.push(frameNumber);
    } else if (asset?.status === "staged" && asset.expiresAt > now) {
      promote.push({ asset, recordId });
    } else {
      throw new Error(`Frame #${frameNumber} is unavailable for promotion to that record.`);
    }
  }
  const dismiss = request.dismissRemaining
    ? candidates.filter((frame) => frame.status === "staged" && !keepers.has(frame.frameNumber))
    : [];
  return { promote, alreadyKept, dismiss };
}
