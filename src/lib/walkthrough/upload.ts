import type { Id } from "../../../convex/_generated/dataModel";
import type { WalkthroughCaptureBundle } from "../../../lib/walkthroughV2/browserCapture";
import type { TranscriptSegment } from "../../../lib/walkthroughV2/core";

/** The Convex calls the pipeline needs, injected so it stays testable without React. */
export type WalkthroughUploadApi = {
  beginStaging(args: {
    householdId: Id<"households">; moveId: Id<"moves">; source: "live" | "import";
    durationSec: number; measuredDurationSec?: number; chapterMarksSec: number[]; chapterLabels: string[];
    voicePauseMarksSec: number[]; transcript: TranscriptSegment[]; audioUnavailableReason?: string;
    retainVideoClip: boolean; expectedFrames: number; expectedSheets: number;
  }): Promise<{ walkthroughId: Id<"walkthroughs">; expiresAt: number; maxSeconds: number }>;
  generateUploadUrls(args: { walkthroughId: Id<"walkthroughs">; count: number }): Promise<string[]>;
  stageFrame(args: {
    walkthroughId: Id<"walkthroughs">; frameNumber: number; timestampSec: number; sharpnessScore: number;
    isManualSnap: boolean; chapterNumber: number; width: number; height: number; storageId: Id<"_storage">;
    sizeBytes: number; sha256: string;
    cropStorageId?: Id<"_storage">; cropSizeBytes?: number; cropSha256?: string;
    cropBox?: { x: number; y: number; width: number; height: number };
  }): Promise<unknown>;
  stageSheet(args: {
    walkthroughId: Id<"walkthroughs">; sheetNumber: number; width: number; height: number; storageId: Id<"_storage">;
    sizeBytes: number; sha256: string;
    tiles: { frameNumber: number; x: number; y: number; width: number; height: number; label: string }[];
  }): Promise<unknown>;
  stageAudio(args: { walkthroughId: Id<"walkthroughs">; storageId: Id<"_storage">; sizeBytes: number; sha256: string }): Promise<unknown>;
  stageClip(args: { walkthroughId: Id<"walkthroughs">; storageId: Id<"_storage">; sizeBytes: number; sha256?: string }): Promise<unknown>;
  finishStaging(args: { walkthroughId: Id<"walkthroughs"> }): Promise<{ frames: number; sheets: number; complete: boolean; expiresAt: number }>;
  abandon?(args: { walkthroughId: Id<"walkthroughs"> }): Promise<unknown>;
};

export type WalkthroughUploadInput = {
  householdId: Id<"households">;
  moveId: Id<"moves">;
  source: "live" | "import";
  bundle: WalkthroughCaptureBundle;
  chapterLabels: string[];
  transcript: TranscriptSegment[];
  retainVideoClip: boolean;
  measuredDurationSec?: number;
};

export type UploadProgress = { done: number; total: number };

const PARALLEL = 3;
const URLS_PER_CALL = 12;
/** Larger originals are size-checked only: hashing one means holding all of it in phone memory. */
const CLIP_HASH_LIMIT_BYTES = 64 * 1024 * 1024;

/** The server compares this with the stored blob, so a swapped or truncated upload is refused. */
async function fingerprint(blob: Blob) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  return { sizeBytes: blob.size, sha256: Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("") };
}

async function post(url: string, blob: Blob, type: string, signal?: AbortSignal): Promise<Id<"_storage">> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": type }, body: blob, signal });
  if (!response.ok) throw new Error("A frame did not upload. Check the connection and try again.");
  const { storageId } = (await response.json()) as { storageId: Id<"_storage"> };
  return storageId;
}

async function dimensions(blob: Blob) {
  const bitmap = await createImageBitmap(blob);
  try { return { width: bitmap.width, height: bitmap.height }; } finally { bitmap.close(); }
}

async function inPool<T>(items: readonly T[], work: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, async () => {
    while (next < items.length) await work(items[next++]);
  }));
}

/**
 * Send one finished on-device capture into 7-day private staging. Nothing here
 * is public: blobs go to one-time upload slots and only the relay can read them.
 * The original video is sent only when the person turned "Keep the original
 * clip" on for this walkthrough.
 */
export async function uploadWalkthrough(
  api: WalkthroughUploadApi,
  input: WalkthroughUploadInput,
  onProgress?: (progress: UploadProgress) => void,
  signal?: AbortSignal,
) {
  const { bundle } = input;
  const clip = input.retainVideoClip ? bundle.videoClip : undefined;
  const total = bundle.candidates.reduce((sum, frame) => sum + (frame.detailCrop ? 2 : 1), 0)
    + bundle.contactSheets.length + (bundle.audio ? 1 : 0) + (clip ? 1 : 0);
  let done = 0;
  const tick = () => onProgress?.({ done: ++done, total });
  onProgress?.({ done, total });

  const { walkthroughId } = await api.beginStaging({
    householdId: input.householdId,
    moveId: input.moveId,
    source: input.source,
    durationSec: bundle.durationSec,
    ...(input.measuredDurationSec !== undefined ? { measuredDurationSec: input.measuredDurationSec } : {}),
    chapterMarksSec: bundle.chapterMarksSec,
    chapterLabels: input.chapterLabels,
    voicePauseMarksSec: bundle.voicePauseMarksSec,
    transcript: input.transcript,
    ...(bundle.audioUnavailableReason ? { audioUnavailableReason: bundle.audioUnavailableReason } : {}),
    retainVideoClip: Boolean(clip),
    expectedFrames: bundle.candidates.length,
    expectedSheets: bundle.contactSheets.length,
  });

  try {
    const urls: string[] = [];
    const slot = async () => {
      if (!urls.length) urls.push(...await api.generateUploadUrls({ walkthroughId, count: URLS_PER_CALL }));
      return urls.shift()!;
    };
    // Slots are handed out one at a time so parallel workers never share one.
    let queue = Promise.resolve();
    const nextSlot = () => { const taken = queue.then(slot); queue = taken.then(() => undefined); return taken; };

    await inPool(bundle.candidates, async (frame) => {
      signal?.throwIfAborted();
      const { width, height } = await dimensions(frame.blob);
      const storageId = await post(await nextSlot(), frame.blob, "image/jpeg", signal);
      tick();
      let crop: {
        cropStorageId: Id<"_storage">; cropSizeBytes: number; cropSha256: string;
        cropBox: { x: number; y: number; width: number; height: number };
      } | null = null;
      if (frame.detailCrop) {
        const cropPrint = await fingerprint(frame.detailCrop.blob);
        crop = {
          cropStorageId: await post(await nextSlot(), frame.detailCrop.blob, "image/jpeg", signal),
          cropSizeBytes: cropPrint.sizeBytes, cropSha256: cropPrint.sha256, cropBox: frame.detailCrop.box,
        };
        tick();
      }
      await api.stageFrame({
        walkthroughId, frameNumber: frame.frameNumber, timestampSec: frame.timestampSec, sharpnessScore: frame.sharpnessScore,
        isManualSnap: frame.isManualSnap, chapterNumber: frame.chapterNumber, width, height, storageId,
        ...await fingerprint(frame.blob), ...(crop ?? {}),
      });
    });
    await inPool(bundle.contactSheets, async (sheet) => {
      signal?.throwIfAborted();
      const storageId = await post(await nextSlot(), sheet.blob, "image/jpeg", signal);
      await api.stageSheet({
        walkthroughId, sheetNumber: sheet.sheetNumber, width: sheet.width, height: sheet.height, tiles: sheet.tiles, storageId,
        ...await fingerprint(sheet.blob),
      });
      tick();
    });
    if (bundle.audio) {
      signal?.throwIfAborted();
      const storageId = await post(await nextSlot(), bundle.audio.blob, "audio/wav", signal);
      await api.stageAudio({ walkthroughId, storageId, ...await fingerprint(bundle.audio.blob) });
      tick();
    }
    if (clip) {
      signal?.throwIfAborted();
      const type = clip.type.split(";")[0] || "video/mp4";
      const storageId = await post(await nextSlot(), clip, type, signal);
      await api.stageClip({
        walkthroughId, storageId,
        ...(clip.size <= CLIP_HASH_LIMIT_BYTES ? await fingerprint(clip) : { sizeBytes: clip.size }),
      });
      tick();
    }
    return { walkthroughId, ...await api.finishStaging({ walkthroughId }) };
  } catch (error) {
    await api.abandon?.({ walkthroughId }).catch(() => undefined);
    throw error;
  }
}
