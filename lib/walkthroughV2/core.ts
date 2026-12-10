// assist-walkthrough-v2-core v2.0.0 sha256:cc9c1bbad7eea73c75638509606c629d9365974f1bb093615e7dbbb4cb5d1175
// Synced from assistwithlife shared/walkthrough-v2/core.ts. Do not edit here; change it upstream and re-sync.
export const WALKTHROUGH_V2_VERSION = "2.0.0";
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
  isManualSnap?: boolean;
};

export type AdaptiveKeyframeOptions = {
  durationSec: number;
  voicePauseMarksSec?: readonly number[];
  chapterMarksSec?: readonly number[];
};

const SCENE_DELTA = 0.075;
const VARIATION_DELTA = 0.026;
const SHARPNESS_FLOOR = 2;

/** Choose sharp representatives of visual changes, with voice/chapter anchors and room for every snap. */
export function selectAdaptiveKeyframes<T extends WalkthroughFrameSample>(
  samples: readonly T[],
  { durationSec, voicePauseMarksSec = [], chapterMarksSec = [] }: AdaptiveKeyframeOptions,
): T[] {
  const ordered = samples.filter((frame) => Number.isFinite(frame.timestampSec) &&
    frame.timestampSec >= 0 && frame.timestampSec <= durationSec &&
    Number.isFinite(frame.sharpnessScore) && frame.sharpnessScore >= 0 && frame.luma.length > 0)
    .sort((a, b) => a.timestampSec - b.timestampSec);
  const chosen = new Set(ordered.filter((frame) => frame.isManualSnap));
  if (chosen.size > WALKTHROUGH_MAX_CANDIDATES) throw new RangeError("A walkthrough can have up to 60 snaps.");
  const automatic = ordered.filter((frame) => !frame.isManualSnap);
  const sharpness = automatic.map((frame) => frame.sharpnessScore).sort((a, b) => a - b);
  const threshold = Math.max(
    SHARPNESS_FLOOR, (sharpness[Math.floor(sharpness.length * 0.85)] ?? 0) * 0.18, (sharpness.at(-1) ?? 0) * 0.04,
  );
  const sharp = automatic.filter((frame) => frame.sharpnessScore >= threshold);
  const add = (frame: T) => {
    if (chosen.size < WALKTHROUGH_MAX_CANDIDATES) chosen.add(frame);
  };
  const nearby = (a: T, b: T) => Math.abs(a.timestampSec - b.timestampSec) <= 0.4;
  const hasNearbyMatch = (frame: T, delta: number, inChapter = false) => [...chosen].some(
    (other) => (!inChapter || chapterNumberAt(frame.timestampSec, chapterMarksSec) === chapterNumberAt(other.timestampSec, chapterMarksSec))
      && nearby(frame, other) && frameDifference(frame.luma, other.luma) < delta,
  );

  // Resolve anchors against sharp frames. A chapter gets priority over a speech pause.
  for (const [marks, isChapter] of [[chapterMarksSec, true], [voicePauseMarksSec, false]] as const) {
    const anchors = new Set<T>();
    for (const time of marks) {
      if (time < 0 || time > durationSec || !Number.isFinite(time)) continue;
      const target = time + (isChapter ? 0.12 : 0);
      const anchor = sharp.filter((frame) => Math.abs(frame.timestampSec - time) <= 1.25 &&
        (!isChapter || (frame.timestampSec >= time &&
          chapterNumberAt(frame.timestampSec, chapterMarksSec) === chapterNumberAt(time, chapterMarksSec))))
        .sort((a, b) => Math.abs(a.timestampSec - target) - Math.abs(b.timestampSec - target) ||
          b.sharpnessScore - a.sharpnessScore)[0];
      if (anchor && !hasNearbyMatch(anchor, SCENE_DELTA, isChapter)) anchors.add(anchor);
    }
    // Frequent speech pauses share the available space across the clip.
    const available = isChapter ? WALKTHROUGH_MAX_CANDIDATES - chosen.size
      : Math.min(15, Math.max(0, Math.floor((WALKTHROUGH_MAX_CANDIDATES - chosen.size) / 3)));
    const spread = [...anchors].sort((a, b) => a.timestampSec - b.timestampSec);
    for (let i = 0; i < Math.min(available, spread.length); i += 1) {
      const frame = spread[Math.floor((i + 0.5) * spread.length / Math.min(available, spread.length))];
      if (!hasNearbyMatch(frame, SCENE_DELTA, isChapter)) add(frame);
    }
  }

  const scenes: { frame: T; change: number }[] = [];
  let reference: T | undefined;
  for (const frame of sharp) {
    const change = reference ? frameDifference(reference.luma, frame.luma) : 1;
    if (change >= SCENE_DELTA) {
      scenes.push({ frame, change });
      reference = frame;
    } else {
      const best = scenes.at(-1)!;
      if (frame.sharpnessScore > best.frame.sharpnessScore) best.frame = frame;
    }
  }
  for (const { frame } of scenes.sort((a, b) => b.change - a.change)) {
    if (!hasNearbyMatch(frame, SCENE_DELTA)) add(frame);
  }

  // A quiet clip can still have useful small changes. Skip duplicate views and
  // leave room below the usual eight-frame target when the clip has little to show.
  if (chosen.size < 8) {
    for (const frame of [...sharp].sort((a, b) => b.sharpnessScore - a.sharpnessScore)) {
      if ([...chosen].every((other) => frameDifference(frame.luma, other.luma) >= VARIATION_DELTA)) {
        add(frame);
        if (chosen.size === 8) break;
      }
    }
  }
  if (!chosen.size && automatic.length) {
    add(automatic.reduce((best, frame) => frame.sharpnessScore > best.sharpnessScore ? frame : best));
  }
  return [...chosen].sort((a, b) => a.timestampSec - b.timestampSec);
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

export function computeContactSheetPlan(
  candidates: readonly Pick<WalkthroughCandidate, "frameNumber" | "timestampSec" | "isManualSnap" | "chapterNumber">[],
): ContactSheetPlan[] {
  if (candidates.length > WALKTHROUGH_MAX_CANDIDATES) throw new RangeError("A walkthrough can have up to 60 frames.");
  const sheets: ContactSheetPlan[] = [];
  let lastChapter = 1;
  for (let i = 0; i < candidates.length; i += 1) {
    const frame = candidates[i];
    const tile = i % 20;
    if (!tile) sheets.push({ sheetNumber: sheets.length + 1, width: 1800, height: 1080, tiles: [] });
    const seconds = Math.floor(frame.timestampSec);
    let label = `#${String(frame.frameNumber).padStart(2, "0")} · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    if (frame.isManualSnap) label += "  ★";
    if (frame.chapterNumber > lastChapter) label += `  CH${frame.chapterNumber}`;
    lastChapter = Math.max(lastChapter, frame.chapterNumber);
    sheets[sheets.length - 1].tiles.push({
      frameNumber: frame.frameNumber,
      x: (tile % 5) * 360, y: Math.floor(tile / 5) * 270, width: 360, height: 270, label,
    });
  }
  return sheets;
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
