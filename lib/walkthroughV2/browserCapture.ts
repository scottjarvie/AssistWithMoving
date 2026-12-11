// assist-walkthrough-v2-browser-capture v2.0.0 sha256:15f537498c66b74567fa6e8a0ee1266f878e9f55cc98fbdefea914cdff24d026
// Synced from assistwithlife shared/walkthrough-v2/browserCapture.ts. Do not edit here; change it upstream and re-sync.
import {
  WALKTHROUGH_DEFAULT_SECONDS, WALKTHROUGH_HARD_MAX_SECONDS, WALKTHROUGH_MAX_CANDIDATES,
  chapterNumberAt, computeContactSheetPlan, computeDetailCrop, laplacianVariance, selectAdaptiveKeyframes, toGray,
  type ContactSheetPlan, type CropBox, type LuminanceImage, type WalkthroughCandidate, type WalkthroughFrameSample,
} from "./core";
import { extractWalkthroughSpeech, unavailableSpeech, withAbort, type SpeechResult } from "./browserAudio";

export const WALKTHROUGH_V2_BROWSER_VERSION = "2.0.0";
const ANALYSIS_EDGE = 192;
const STILL_EDGE = 1600;
const SHEET_TARGET_BYTES = 300_000;
const RECORDED_VIDEO_BYTE_LIMIT = 128 * 1024 * 1024;

type EncodedStill = { blob: Blob; detailCrop?: { blob: Blob; box: CropBox } };
type Sample = WalkthroughFrameSample & { chapterOverride?: number; still?: EncodedStill };
export type CapturedWalkthroughCandidate = WalkthroughCandidate & EncodedStill;
export type CapturedContactSheet = ContactSheetPlan & { blob: Blob };
export type WalkthroughCaptureBundle = SpeechResult & {
  durationSec: number;
  chapterMarksSec: number[];
  candidates: CapturedWalkthroughCandidate[];
  contactSheets: CapturedContactSheet[];
  videoClip?: Blob;
};

export type WalkthroughCaptureOptions = {
  maxSeconds?: number;
  keepVideoClip?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: { phase: "audio" | "sampling" | "stills" | "sheets"; completed: number; total: number }) => void;
};

function captureLimit(value: number = WALKTHROUGH_DEFAULT_SECONDS.free): number {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError("Provide a positive walkthrough allowance.");
  return Math.min(WALKTHROUGH_HARD_MAX_SECONDS, value);
}

function waitForMedia(target: EventTarget, event: string, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      target.removeEventListener(event, ready);
      target.removeEventListener("error", fail);
      signal?.removeEventListener("abort", abort);
    };
    const ready = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error("This browser could not read the walkthrough video.")); };
    const abort = () => { cleanup(); reject(signal?.reason); };
    const timeout = setTimeout(fail, 15_000);
    target.addEventListener(event, ready, { once: true });
    target.addEventListener("error", fail, { once: true });
    signal?.addEventListener("abort", abort, { once: true });
  });
}

function inlineVideo(): HTMLVideoElement {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  return video;
}

async function withVideo<T>(file: Blob, signal: AbortSignal | undefined, read: (video: HTMLVideoElement) => Promise<T>): Promise<T> {
  signal?.throwIfAborted();
  const video = inlineVideo();
  const url = URL.createObjectURL(file);
  video.preload = "auto";
  try {
    const ready = waitForMedia(video, "loadeddata", signal);
    video.src = url;
    await ready;
    return await read(video);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

async function seek(video: HTMLVideoElement, timestampSec: number, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (!video.seeking && video.readyState >= 2 && video.currentTime === timestampSec) return;
  const ready = waitForMedia(video, "seeked", signal);
  video.currentTime = timestampSec;
  await ready;
}

/** A WebM without duration metadata can discover its endpoint by seeking beyond the clip. */
async function measure(video: HTMLVideoElement, signal?: AbortSignal): Promise<number> {
  if (!Number.isFinite(video.duration)) await seek(video, 1e9, signal);
  if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error("The walkthrough's duration could not be measured.");
  return video.duration;
}

function canvas2D(width: number, height: number, read = false): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: read });
  if (!ctx) throw new Error("This browser could not create walkthrough images.");
  return ctx;
}

function scaledCanvas(width: number, height: number, edge: number, read = false) {
  const scale = Math.min(1, edge / Math.max(width, height));
  return canvas2D(width * scale, height * scale, read);
}

function encodeCanvas(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error("The browser could not encode a walkthrough image."));
      else resolve(blob);
    }, mime, quality);
  });
}

async function encodeStill(canvas: HTMLCanvasElement): Promise<Blob> {
  return encodeCanvas(canvas, "image/jpeg", 0.84);
}

function releaseCanvas(ctx: CanvasRenderingContext2D | undefined): void {
  if (!ctx) return;
  ctx.canvas.width = 1;
  ctx.canvas.height = 1;
}

function analyze(video: HTMLVideoElement, ctx: CanvasRenderingContext2D, grid: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas;
  ctx.drawImage(video, 0, 0, width, height);
  const gray = toGray(ctx.getImageData(0, 0, width, height).data, width, height);
  const analysis = { gray, width, height };
  grid.drawImage(ctx.canvas, 0, 0, grid.canvas.width, grid.canvas.height);
  return {
    analysis,
    luma: toGray(grid.getImageData(0, 0, grid.canvas.width, grid.canvas.height).data, grid.canvas.width, grid.canvas.height),
    sharpnessScore: laplacianVariance(gray, width, height),
  };
}

function stillRenderer(video: HTMLVideoElement, edge = STILL_EDGE) {
  const { videoWidth, videoHeight } = video;
  const full = scaledCanvas(videoWidth, videoHeight, edge);
  let detail: CanvasRenderingContext2D | undefined;
  return {
    async render(analysis?: LuminanceImage): Promise<EncodedStill> {
      full.drawImage(video, 0, 0, full.canvas.width, full.canvas.height);
      const box = analysis && computeDetailCrop(videoWidth, videoHeight, analysis);
      if (!box) return { blob: await encodeStill(full.canvas) };
      detail ??= canvas2D(box.width, box.height);
      detail.drawImage(video, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
      const [blob, crop] = await Promise.all([encodeStill(full.canvas), encodeStill(detail.canvas)]);
      return { blob, detailCrop: { blob: crop, box } };
    },
    release() { releaseCanvas(full); releaseCanvas(detail); },
  };
}

function marksWithin(marks: readonly number[], durationSec: number): number[] {
  return marks.filter((mark) => Number.isFinite(mark) && mark >= 0 && mark <= durationSec).sort((a, b) => a - b);
}

function sampleTimes(durationSec: number, voice: readonly number[], chapters: readonly number[]): number[] {
  const count = Math.min(360, Math.max(12, Math.ceil(durationSec * 3)));
  const times = Array.from({ length: count }, (_, i) => (i + 0.5) * durationSec / count);
  for (const marks of [voice, chapters]) {
    const count = Math.min(60, marks.length);
    for (let i = 0; i < count; i += 1) {
      const anchor = marks[Math.floor((i + 0.5) * marks.length / count)];
      times.push(anchor, Math.min(durationSec, anchor + 0.15));
    }
  }
  return [...new Set(times)].sort((a, b) => a - b);
}

async function extractCandidates(
  video: HTMLVideoElement, mediaDurationSec: number, durationSec: number,
  chapters: readonly number[], voice: readonly number[], manual: readonly Sample[], manualTimes: readonly number[],
  options: WalkthroughCaptureOptions,
): Promise<CapturedWalkthroughCandidate[]> {
  const { signal, onProgress } = options;
  if (!video.videoWidth || !video.videoHeight) throw new Error("The walkthrough contains no readable video.");
  const seekAt = (seconds: number) => seek(video, Math.min(seconds, Math.max(0, mediaDurationSec - 0.001)), signal);
  const small = scaledCanvas(video.videoWidth, video.videoHeight, ANALYSIS_EDGE, true);
  const grid = canvas2D(24, 18, true);
  let renderer: ReturnType<typeof stillRenderer> | undefined;
  try {
    const times = sampleTimes(mediaDurationSec, voice, chapters);
    const requests = [
      ...times.map((timestampSec) => ({ timestampSec, isManualSnap: false })),
      ...manualTimes.map((timestampSec) => ({ timestampSec, isManualSnap: true })),
    ].sort((a, b) => a.timestampSec - b.timestampSec);
    const samples = [...manual];
    const allManuallyCaptured = manual.length === WALKTHROUGH_MAX_CANDIDATES;
    if (!allManuallyCaptured) {
      for (const request of requests) {
        await seekAt(request.timestampSec);
        const { luma, sharpnessScore } = analyze(video, small, grid);
        samples.push({ ...request, luma, sharpnessScore });
        onProgress?.({ phase: "sampling", completed: samples.length - manual.length, total: requests.length });
      }
    }

    const selected = selectAdaptiveKeyframes(samples, { durationSec, chapterMarksSec: chapters, voicePauseMarksSec: voice });
    const highDetail = [...selected].filter((frame) => !frame.isManualSnap).sort((a, b) => b.sharpnessScore - a.sharpnessScore);
    const detailThreshold = Math.max(30, (highDetail[0]?.sharpnessScore ?? 0) * 0.65);
    const detailFrames = new Set(highDetail.slice(0, 6).filter((frame) => frame.sharpnessScore >= detailThreshold));
    const candidates: CapturedWalkthroughCandidate[] = [];
    for (const frame of selected) {
      signal?.throwIfAborted();
      let still = frame.still;
      if (!still) {
        await seekAt(frame.timestampSec);
        const includeDetail = Math.max(video.videoWidth, video.videoHeight) > 1920 && (frame.isManualSnap || detailFrames.has(frame));
        renderer ??= stillRenderer(video);
        still = await renderer.render(includeDetail ? analyze(video, small, grid).analysis : undefined);
      }
      candidates.push({
        ...still,
        frameNumber: candidates.length + 1,
        timestampSec: frame.timestampSec,
        sharpnessScore: frame.sharpnessScore,
        isManualSnap: frame.isManualSnap === true,
        chapterNumber: frame.chapterOverride ?? chapterNumberAt(frame.timestampSec, chapters),
        hasDetailCrop: still.detailCrop !== undefined,
      });
      onProgress?.({ phase: "stills", completed: candidates.length, total: selected.length });
    }
    return candidates;
  } finally {
    renderer?.release();
    releaseCanvas(small);
    releaseCanvas(grid);
  }
}

async function drawTile(
  ctx: CanvasRenderingContext2D, tile: ContactSheetPlan["tiles"][number], blob: Blob, signal?: AbortSignal,
): Promise<void> {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  try {
    const ready = waitForMedia(img, "load", signal);
    img.src = url;
    await ready;
    const scale = Math.min(tile.width / img.naturalWidth, tile.height / img.naturalHeight);
    const width = img.naturalWidth * scale;
    const height = img.naturalHeight * scale;
    ctx.drawImage(img, tile.x + (tile.width - width) / 2, tile.y + (tile.height - height) / 2, width, height);
    ctx.strokeStyle = "rgba(255,255,255,0.13)";
    ctx.strokeRect(tile.x + 0.5, tile.y + 0.5, tile.width - 1, tile.height - 1);

    ctx.font = "bold 22px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    const pillWidth = Math.ceil(ctx.measureText(tile.label).width) + 24;
    ctx.fillStyle = "rgba(10,12,16,0.93)";
    ctx.beginPath();
    ctx.roundRect(tile.x + 10, tile.y + 10, pillWidth, 36, 12);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.fillText(tile.label, tile.x + 22, tile.y + 29);
  } finally {
    img.removeAttribute("src");
    URL.revokeObjectURL(url);
  }
}

export async function renderContactSheets(
  candidates: readonly CapturedWalkthroughCandidate[], options: Pick<WalkthroughCaptureOptions, "signal" | "onProgress"> = {},
): Promise<CapturedContactSheet[]> {
  const plans = computeContactSheetPlan(candidates);
  if (!plans.length) return [];
  const byNumber = new Map(candidates.map((frame) => [frame.frameNumber, frame]));
  const ctx = canvas2D(plans[0].width, plans[0].height);
  const sheets: CapturedContactSheet[] = [];
  try {
    for (const plan of plans) {
      ctx.fillStyle = "#141820";
      ctx.fillRect(0, 0, plan.width, plan.height);
      for (const tile of plan.tiles) await drawTile(ctx, tile, byNumber.get(tile.frameNumber)!.blob, options.signal);
      let blob = await encodeCanvas(ctx.canvas, "image/jpeg", 0.72);
      for (const quality of [0.62, 0.50, 0.38, 0.30]) {
        options.signal?.throwIfAborted();
        if (blob.size <= SHEET_TARGET_BYTES) break;
        blob = await encodeCanvas(ctx.canvas, "image/jpeg", quality);
      }
      sheets.push({ ...plan, blob });
      options.onProgress?.({ phase: "sheets", completed: sheets.length, total: plans.length });
    }
    options.signal?.throwIfAborted();
    return sheets;
  } finally {
    releaseCanvas(ctx);
  }
}

export async function extractWalkthroughFromVideoFile(
  file: Blob,
  options: WalkthroughCaptureOptions & { manualSnapMarksSec?: readonly number[]; chapterMarksSec?: readonly number[] } = {},
): Promise<WalkthroughCaptureBundle> {
  const maxSeconds = captureLimit(options.maxSeconds);
  const { signal, onProgress } = options;
  const result = await withVideo(file, signal, async (video) => {
    const durationSec = await measure(video, signal);
    if (durationSec > maxSeconds) throw new RangeError(`This walkthrough can be up to ${maxSeconds} seconds long.`);
    const manual = marksWithin(options.manualSnapMarksSec ?? [], durationSec);
    if (manual.length > WALKTHROUGH_MAX_CANDIDATES) throw new RangeError("A walkthrough can have up to 60 snaps.");
    const chapterMarksSec = marksWithin(options.chapterMarksSec ?? [], durationSec);
    onProgress?.({ phase: "audio", completed: 0, total: 1 });
    const speech = await extractWalkthroughSpeech(file, durationSec, signal);
    onProgress?.({ phase: "audio", completed: 1, total: 1 });
    const candidates = await extractCandidates(video, durationSec, durationSec, chapterMarksSec, speech.voicePauseMarksSec, [], manual, options);
    return { durationSec, ...speech, chapterMarksSec, candidates };
  });
  return {
    ...result,
    contactSheets: await renderContactSheets(result.candidates, options),
    ...(options.keepVideoClip === true ? { videoClip: file } : {}),
  };
}

const VIDEO_MIME_TYPES = ["video/mp4", "video/webm;codecs=vp8,opus", "video/webm;codecs=vp8", "video/webm"];
const AUDIO_MIME_TYPES = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"];

function nativeRecorder(
  stream: MediaStream, choices: string[], bitrates: MediaRecorderOptions, byteLimit: number, onFailure: (error: unknown) => void,
) {
  const mimeType = choices.find((type) => MediaRecorder.isTypeSupported(type));
  const recorder = new MediaRecorder(stream, { ...bitrates, ...(mimeType ? { mimeType } : {}) });
  const chunks: Blob[] = [];
  let size = 0;
  let discard = false;
  const stopped = new Promise<void>((resolve, reject) => {
    function fail(error: Error) {
      chunks.length = 0;
      reject(error);
      onFailure(error);
    }
    recorder.addEventListener("dataavailable", (event) => {
      if (discard || !event.data.size || size > byteLimit) return;
      size += event.data.size;
      if (size > byteLimit) fail(new Error("The walkthrough recording exceeded its size limit."));
      else chunks.push(event.data);
    });
    recorder.addEventListener("error", () => fail(new Error("The browser could not finish recording the walkthrough.")), { once: true });
    recorder.addEventListener("stop", () => resolve(), { once: true });
  });
  // A native failure can precede the caller's stop. Keep the original promise
  // rejectable for anyone awaiting the result.
  void stopped.catch(() => undefined);
  return {
    recorder,
    discard() { discard = true; chunks.length = 0; },
    async take() {
      await stopped;
      const blob = new Blob(chunks, { type: recorder.mimeType.split(";")[0] });
      chunks.length = 0;
      return blob;
    },
  };
}

export type LiveWalkthroughState = "idle" | "recording" | "paused" | "stopped";
export type LiveWalkthroughSnap = EncodedStill & { timestampSec: number; isManualSnap: true };

export type LiveWalkthroughRecorder = {
  start(): void;
  pause(): void;
  resume(): void;
  snap(): Promise<LiveWalkthroughSnap>;
  stop(): Promise<WalkthroughCaptureBundle>;
  cancel(): void;
  getState(): LiveWalkthroughState;
  getActiveDurationSec(): number;
  /** Also resolves if the active-time limit stops recording automatically. */
  finished: Promise<WalkthroughCaptureBundle>;
};

/** Prepare a session from an existing camera stream. Its tracks remain owned by the caller. */
export async function createLiveWalkthroughRecorder(
  stream: MediaStream, options: WalkthroughCaptureOptions = {},
): Promise<LiveWalkthroughRecorder> {
  const maxSeconds = captureLimit(options.maxSeconds);
  options.signal?.throwIfAborted();
  if (typeof MediaRecorder === "undefined") throw new Error("This browser cannot record walkthroughs.");
  const liveVideoTracks = stream.getVideoTracks().filter((track) => track.readyState === "live");
  if (!liveVideoTracks.length) throw new Error("A live camera track is required.");
  const audioTracks = stream.getAudioTracks().filter((track) => track.readyState === "live");
  const preview = inlineVideo();
  preview.srcObject = stream;
  const session = new AbortController();
  const { signal } = session;
  const chapterMarksSec: number[] = [];
  const snaps: Sample[] = [];
  let state: LiveWalkthroughState = "idle";
  let elapsedSec = 0;
  let startedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pendingSnap: Promise<LiveWalkthroughSnap> | undefined;
  let snapCanvas: CanvasRenderingContext2D | undefined;
  let snapGrid: CanvasRenderingContext2D | undefined;
  let snapRenderer: ReturnType<typeof stillRenderer> | undefined;
  let resolveFinished!: (value: WalkthroughCaptureBundle) => void;
  let rejectFinished!: (reason: unknown) => void;
  const finished = new Promise<WalkthroughCaptureBundle>((resolve, reject) => {
    resolveFinished = resolve;
    rejectFinished = reject;
  });
  void finished.catch(() => undefined);

  let settled = false;
  let recordings: ReturnType<typeof nativeRecorder>[] = [];
  function abort(reason: unknown) {
    if (signal.aborted || settled) return;
    session.abort(reason);
    state = "stopped";
    clearTimeout(timer);
    for (const recording of recordings) recording.discard();
    haltRecorders();
    detachPreview();
    rejectFinished(reason);
  }

  const upstreamAbort = () => abort(options.signal?.reason);
  function beginCleanup() {
    settled = true;
    for (const recording of recordings) recording.discard();
    recordings = [];
    snaps.length = 0;
    options.signal?.removeEventListener("abort", upstreamAbort);
    for (const track of liveVideoTracks) track.removeEventListener("ended", cameraEnded);
  }
  function detachPreview() {
    preview.pause();
    preview.srcObject = null;
    const release = () => {
      releaseCanvas(snapCanvas);
      releaseCanvas(snapGrid);
      snapRenderer?.release();
    };
    if (pendingSnap) void pendingSnap.then(release, release);
    else release();
  }
  function haltRecorders() {
    for (const { recorder } of recordings) {
      if (recorder.state !== "inactive") recorder.stop();
    }
  }
  function cameraEnded() {
    if (state === "idle") abort(new Error("The camera stopped before recording began."));
    else if (state !== "stopped") void stop();
  }

  options.signal?.addEventListener("abort", upstreamAbort, { once: true });
  void finished.then(beginCleanup, beginCleanup);
  for (const track of liveVideoTracks) track.addEventListener("ended", cameraEnded, { once: true });

  let video: ReturnType<typeof nativeRecorder>;
  let audio: ReturnType<typeof nativeRecorder> | undefined;
  try {
    await withAbort(preview.play(), signal);
    signal.throwIfAborted();
    const videoTracks = options.keepVideoClip === true ? [...liveVideoTracks, ...audioTracks] : liveVideoTracks;
    video = nativeRecorder(new MediaStream(videoTracks), VIDEO_MIME_TYPES, {
      videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 96_000,
    }, RECORDED_VIDEO_BYTE_LIMIT, abort);
    if (audioTracks.length) {
      audio = nativeRecorder(new MediaStream(audioTracks), AUDIO_MIME_TYPES, { audioBitsPerSecond: 96_000 }, 12 * 1024 * 1024, abort);
    }
    recordings = audio ? [video, audio] : [video];
  } catch (error) {
    abort(error);
    throw error;
  }

  function getActiveDurationSec() {
    const active = state === "recording" ? (performance.now() - startedAt) / 1000 : 0;
    return Math.min(maxSeconds, elapsedSec + active);
  }

  function scheduleStop() {
    clearTimeout(timer);
    timer = setTimeout(() => { void stop(); }, Math.ceil((maxSeconds - getActiveDurationSec()) * 1000));
  }

  async function assemble(durationSec: number, snapshot: typeof pendingSnap): Promise<WalkthroughCaptureBundle> {
    await snapshot?.catch(() => undefined);
    signal.throwIfAborted();
    const file = await video.take();
    signal.throwIfAborted();
    if (!file.size || durationSec <= 0) throw new Error("The walkthrough contains no recorded video.");
    const audioBlob = await audio?.take();
    const { onProgress } = options;
    onProgress?.({ phase: "audio", completed: 0, total: 1 });
    const speech = audioBlob?.size ? await extractWalkthroughSpeech(audioBlob, durationSec, signal) : unavailableSpeech();
    onProgress?.({ phase: "audio", completed: 1, total: 1 });
    const chapters = marksWithin(chapterMarksSec, durationSec);
    const activeOptions = { ...options, signal };
    const candidates = await withVideo(file, signal, (element) => extractCandidates(
      element, Number.isFinite(element.duration) ? Math.min(element.duration, durationSec) : durationSec,
      durationSec, chapters, speech.voicePauseMarksSec, snaps, [], activeOptions,
    ));
    return {
      durationSec, ...speech, chapterMarksSec: chapters, candidates,
      contactSheets: await renderContactSheets(candidates, activeOptions),
      ...(options.keepVideoClip === true ? { videoClip: file } : {}),
    };
  }

  function stop(): Promise<WalkthroughCaptureBundle> {
    if (state === "idle") return Promise.reject(new Error("Start recording before stopping."));
    if (state === "stopped") return finished;
    elapsedSec = getActiveDurationSec();
    state = "stopped";
    clearTimeout(timer);
    try {
      haltRecorders();
      detachPreview();
      void assemble(elapsedSec, pendingSnap).then(resolveFinished, rejectFinished);
    } catch (error) {
      abort(error);
    }
    return finished;
  }

  return {
    start() {
      if (state !== "idle") throw new Error("This walkthrough session has already started or stopped.");
      try {
        startedAt = performance.now();
        for (const { recorder } of recordings) recorder.start(250);
        state = "recording";
        scheduleStop();
      } catch (error) {
        abort(error);
        throw error;
      }
    },
    pause() {
      if (state !== "recording") return;
      elapsedSec = getActiveDurationSec();
      if (elapsedSec >= maxSeconds) { void stop(); return; }
      clearTimeout(timer);
      try {
        for (const { recorder } of recordings) recorder.pause();
        state = "paused";
      } catch (error) {
        abort(error);
        throw error;
      }
    },
    resume() {
      if (state !== "paused") return;
      try {
        startedAt = performance.now();
        for (const { recorder } of recordings) recorder.resume();
        chapterMarksSec.push(elapsedSec);
        state = "recording";
        scheduleStop();
      } catch (error) {
        abort(error);
        throw error;
      }
    },
    async snap() {
      const timestampSec = getActiveDurationSec();
      if (state !== "recording" || timestampSec >= maxSeconds || !preview.videoWidth || preview.readyState < 2) {
        throw new Error("Start live recording before taking a snap.");
      }
      if (pendingSnap) throw new Error("The previous snap is still saving.");
      if (snaps.length >= WALKTHROUGH_MAX_CANDIDATES) throw new RangeError("A walkthrough can have up to 60 snaps.");
      const chapterOverride = chapterMarksSec.length + 1;
      snapCanvas ??= scaledCanvas(preview.videoWidth, preview.videoHeight, ANALYSIS_EDGE, true);
      snapGrid ??= canvas2D(24, 18, true);
      snapRenderer ??= stillRenderer(preview, 1920);
      const { analysis, luma, sharpnessScore } = analyze(preview, snapCanvas, snapGrid);
      pendingSnap = snapRenderer.render(analysis).then((still) => {
        signal.throwIfAborted();
        snaps.push({ timestampSec, luma, sharpnessScore, chapterOverride, isManualSnap: true, still });
        return { timestampSec, isManualSnap: true, ...still };
      });
      try {
        return await pendingSnap;
      } finally {
        pendingSnap = undefined;
      }
    },
    stop,
    cancel() { abort(new DOMException("Walkthrough canceled.", "AbortError")); },
    getState: () => state,
    getActiveDurationSec,
    finished,
  };
}
