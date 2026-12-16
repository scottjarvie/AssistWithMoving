"use client";

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { toast } from "sonner";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { MoveOperationsNav } from "@/components/move-operations-nav";
import { MoveWorkspaceHeader } from "@/components/move-workspace-header";
import { useMoveWorkspace } from "@/components/move-workspace-context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { liveTranscriptSupported } from "@/lib/walkthrough/live-transcript";
import { uploadWalkthrough, type WalkthroughUploadApi } from "@/lib/walkthrough/upload";
import type { WalkthroughCaptureBundle } from "../../../lib/walkthroughV2/browserCapture";
import type { TranscriptSegment } from "../../../lib/walkthroughV2/core";
import { KeepSheet } from "./keep-sheet";
import { LiveCapture, type CaptureProgress } from "./live-capture";
import { RescueGalleryView, type GallerySelection } from "./rescue-gallery";
import { WalkthroughStartPanel, type StartStatus } from "./start-panel";

// Half the relay link lifetime, so every link on screen has at least five minutes left.
const URL_EPOCH_MS = 5 * 60_000;
const CLOCK_TICK_MS = 60_000;
const subscribeNever = () => () => undefined;

let walkthroughClockNow: number | null = null;
let walkthroughClockTimer: ReturnType<typeof setInterval> | null = null;
const walkthroughClockListeners = new Set<() => void>();

function refreshWalkthroughClock() {
  const next = Date.now();
  if (walkthroughClockNow === next) return;
  walkthroughClockNow = next;
  for (const cb of walkthroughClockListeners) cb();
}

function handleWalkthroughVisibilityChange() {
  if (typeof document !== "undefined" && document.visibilityState === "visible") {
    refreshWalkthroughClock();
  }
}

function subscribeWalkthroughClock(listener: () => void) {
  walkthroughClockListeners.add(listener);
  walkthroughClockNow = Date.now();
  if (walkthroughClockTimer === null) {
    walkthroughClockTimer = setInterval(refreshWalkthroughClock, CLOCK_TICK_MS);
    if (typeof window !== "undefined") {
      window.addEventListener("focus", refreshWalkthroughClock);
      window.addEventListener("pageshow", refreshWalkthroughClock);
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleWalkthroughVisibilityChange);
    }
  }
  return () => {
    walkthroughClockListeners.delete(listener);
    if (walkthroughClockListeners.size === 0) {
      if (walkthroughClockTimer !== null) {
        clearInterval(walkthroughClockTimer);
        walkthroughClockTimer = null;
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", refreshWalkthroughClock);
        window.removeEventListener("pageshow", refreshWalkthroughClock);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleWalkthroughVisibilityChange);
      }
      walkthroughClockNow = null;
    }
  };
}

function getClientWalkthroughClock(): number {
  if (walkthroughClockNow === null) {
    walkthroughClockNow = Date.now();
  }
  return walkthroughClockNow;
}

function getServerWalkthroughClock(): null {
  return null;
}
const WalkthroughReview = lazy(() => import("../../../lib/walkthroughV2/WalkthroughReview")
  .then(({ WalkthroughReview }) => ({ default: WalkthroughReview })));

type ReviewDraft = {
  source: "live" | "import";
  bundle: WalkthroughCaptureBundle;
  chapterLabels: string[];
  transcript: TranscriptSegment[];
  video?: File;
};

type PendingReview = ReviewDraft & { signal: AbortSignal };

function progressLabel(progress: CaptureProgress) {
  if (progress.phase === "audio") return "Listening back to the audio…";
  if (progress.phase === "sheets") return "Laying out contact sheets…";
  return "Picking the sharpest frames…";
}

export function WalkthroughWorkspacePage() {
  const { householdId, moveId } = useMoveWorkspace();
  const ready = useMemo(() => (householdId && moveId ? { householdId, moveId } : null), [householdId, moveId]);
  const now = useSyncExternalStore(
    subscribeWalkthroughClock,
    getClientWalkthroughClock,
    getServerWalkthroughClock,
  );
  const urlEpoch = now !== null ? Math.floor(now / URL_EPOCH_MS) : null;

  const policy = useQuery(api.walkthroughs.capturePolicy, ready ?? "skip");
  const gallery = useQuery(
    api.walkthroughs.gallery,
    ready && urlEpoch !== null ? { ...ready, urlEpoch } : "skip",
  );
  const [keeping, setKeeping] = useState<{ walkthroughId: string; frameNumbers: number[] } | null>(null);
  const targets = useQuery(api.walkthroughs.keepTargets, ready && keeping ? ready : "skip");

  const beginStaging = useMutation(api.walkthroughs.beginStaging);
  const generateUploadUrls = useMutation(api.walkthroughs.generateUploadUrls);
  const stageFrame = useMutation(api.walkthroughs.stageFrame);
  const stageSheet = useMutation(api.walkthroughs.stageSheet);
  const stageAudio = useAction(api.walkthroughs.stageAudio);
  const stageClip = useMutation(api.walkthroughs.stageClip);
  const finishStaging = useMutation(api.walkthroughs.finishStaging);
  const abandonStaging = useMutation(api.walkthroughs.abandonStaging);
  const keepFrames = useAction(api.walkthroughs.keepFrames);
  const dismissFrames = useMutation(api.walkthroughs.dismissFrames);
  const cleanUpUnpicked = useMutation(api.walkthroughs.cleanUpUnpicked);

  const [keepClip, setKeepClip] = useState(false);
  // Phones share one microphone between recording and dictation, so live
  // words default on only where that is not a concern.
  const transcribeSupported = useSyncExternalStore(subscribeNever, liveTranscriptSupported, () => false);
  const coarsePointer = useSyncExternalStore(subscribeNever, () => window.matchMedia("(pointer: coarse)").matches, () => true);
  const [transcribeChoice, setTranscribe] = useState<boolean | null>(null);
  const transcribe = transcribeChoice ?? (transcribeSupported && !coarsePointer);
  const [capturing, setCapturing] = useState(false);
  const [status, setStatus] = useState<StartStatus | null>(null);
  const [review, setReview] = useState<PendingReview | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [selection, setSelection] = useState<GallerySelection>(null);
  const [busy, setBusy] = useState(false);
  const [confirmCleanUp, setConfirmCleanUp] = useState(false);
  const captureAbort = useRef<AbortController | null>(null);
  // Leaving the page stops reading an imported video or uploading a review.
  useEffect(() => {
    const pending = captureAbort;
    return () => pending.current?.abort();
  }, []);

  const uploadApi = useMemo<WalkthroughUploadApi>(() => ({
    beginStaging, generateUploadUrls, stageFrame, stageSheet, stageAudio, stageClip, finishStaging, abandon: abandonStaging,
  }), [beginStaging, generateUploadUrls, stageFrame, stageSheet, stageAudio, stageClip, finishStaging, abandonStaging]);

  const openReview = useCallback((draft: ReviewDraft, controller = new AbortController()) => {
    if (!draft.bundle.candidates.length && !draft.video && !draft.bundle.videoClip) {
      setStatus({ tone: "error", label: "No clear frames came out of that walk. Try a little slower, with more light." });
      return;
    }
    captureAbort.current = controller;
    setStatus(null);
    setReview({ ...draft, signal: controller.signal });
  }, []);

  function discardReview() {
    captureAbort.current?.abort();
    captureAbort.current = null;
    setReview(null);
  }

  async function saveReview(draft: PendingReview, bundle: WalkthroughCaptureBundle) {
    const { signal } = draft;
    if (signal.aborted) return;
    if (!ready) throw new Error("This move is unavailable. Try again when it is ready.");
    const label = "Saving to your Rescue Gallery…";
    setSaving(label);
    try {
      const result = await uploadWalkthrough(uploadApi, {
        ...ready, source: draft.source, bundle, chapterLabels: draft.chapterLabels, transcript: draft.transcript,
        retainVideoClip: Boolean(bundle.videoClip),
        ...(draft.source === "import" ? { measuredDurationSec: bundle.durationSec } : {}),
      }, ({ done, total }) => {
        if (!signal.aborted) setSaving(`${label} ${done} of ${total}`);
      }, signal);
      if (signal.aborted) return;
      captureAbort.current = null;
      setReview(null);
      toast.success(`${result.frames} frames are waiting below. Keep the ones that matter.`);
    } finally {
      if (!signal.aborted) setSaving(null);
    }
  }

  const focusReview = useCallback((element: HTMLDivElement | null) => {
    element?.focus();
  }, []);

  const onCaptureProgress = useCallback((progress: CaptureProgress | null) => {
    setStatus(progress ? { tone: "working", label: progressLabel(progress), done: progress.completed, total: progress.total } : null);
  }, []);

  async function importVideo(file: File) {
    if (!policy) return;
    captureAbort.current?.abort();
    const controller = new AbortController();
    captureAbort.current = controller;
    setStatus({ tone: "working", label: "Opening the video…" });
    try {
      const { extractWalkthroughFromVideoFile } = await import("../../../lib/walkthroughV2/browserCapture");
      const bundle = await extractWalkthroughFromVideoFile(file, {
        maxSeconds: policy.maxSeconds, keepVideoClip: keepClip, signal: controller.signal, onProgress: onCaptureProgress,
      });
      if (controller.signal.aborted) return;
      openReview({ source: "import", bundle, chapterLabels: [], transcript: [], video: file }, controller);
    } catch (error) {
      if (controller.signal.aborted) return;
      setStatus({ tone: "error", label: error instanceof Error ? error.message : "That video could not be read." });
    }
  }

  async function keep(recordId: string, dismissRemaining: boolean) {
    if (!keeping) return;
    setBusy(true);
    try {
      const keepers = keeping.frameNumbers.map((frameNumber) => ({ frameNumber, recordId }));
      let kept = 0;
      for (let index = 0; index < keepers.length; index += 12) {
        const chunk = keepers.slice(index, index + 12);
        const result = await keepFrames({
          walkthroughId: keeping.walkthroughId as Id<"walkthroughs">, keepers: chunk,
          dismissRemaining: dismissRemaining && index + 12 >= keepers.length,
        });
        kept += result.promoted.length + result.alreadyKept.length;
      }
      toast.success(kept === 1 ? "Kept 1 frame." : `Kept ${kept} frames.`);
      setKeeping(null);
      setSelection(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Those frames could not be kept.");
    } finally {
      setBusy(false);
    }
  }

  async function drop(walkthroughId: string, frameNumbers: number[]) {
    setBusy(true);
    try {
      const result = await dismissFrames({ walkthroughId: walkthroughId as Id<"walkthroughs">, frameNumbers });
      toast(result.dismissed.length === 1 ? "Dropped 1 frame." : `Dropped ${result.dismissed.length} frames.`);
      setSelection(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Those frames could not be dropped.");
    } finally {
      setBusy(false);
    }
  }

  async function cleanUp() {
    if (!ready) return;
    setBusy(true);
    try {
      const result = await cleanUpUnpicked(ready);
      toast(result.dismissedFrames ? `Cleared ${result.dismissedFrames} unpicked frames.` : "Nothing left to clear.");
      setSelection(null);
      setConfirmCleanUp(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not clean up right now.");
    } finally {
      setBusy(false);
    }
  }

  const working = status?.tone === "working";

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <MoveWorkspaceHeader
        title="Talk While You Walk"
        description="Walk room to room and talk. Frames are picked on your phone, wait seven days, and only the ones you keep join the move."
      />
      <MoveOperationsNav />

      <WalkthroughStartPanel
        allowance={policy ? { plan: policy.plan, maxSeconds: policy.maxSeconds } : null}
        atCapacity={policy ? policy.openWalkthroughs >= policy.maxOpenWalkthroughs : false}
        keepClip={keepClip}
        onKeepClipChange={setKeepClip}
        transcribe={transcribe}
        transcribeSupported={transcribeSupported}
        onTranscribeChange={setTranscribe}
        status={status}
        disabled={!policy || working || capturing || Boolean(review)}
        onStartLive={() => { setStatus(null); setCapturing(true); }}
        onPickFile={(file) => void importVideo(file)}
        onDismissStatus={() => setStatus(null)}
      />

      {review ? (
        <div ref={focusReview} tabIndex={-1} role="region" aria-label="Walkthrough review"
          className="rounded-lg border border-border bg-card p-4 outline-none sm:p-5
            [--walkthrough-surface:var(--card)] [--walkthrough-ink:var(--foreground)] [--walkthrough-muted:var(--muted-foreground)]
            [--walkthrough-action:var(--primary)] [--walkthrough-action-ink:var(--primary-foreground)]
            [--walkthrough-danger:var(--destructive)] [--walkthrough-backdrop:color-mix(in_srgb,var(--background)_65%,transparent)]">
          <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Opening photo review…</p>}>
            <WalkthroughReview
              capture={review.bundle}
              video={review.video}
              saving={saving}
              onDiscard={saving ? undefined : discardReview}
              onSave={(bundle) => saveReview(review, bundle)}
            />
          </Suspense>
        </div>
      ) : null}

      {gallery && now !== null ? (
        <RescueGalleryView
          walkthroughs={gallery.walkthroughs}
          now={now}
          selection={selection}
          busy={busy}
          onSelectionChange={setSelection}
          onKeep={(walkthroughId, frameNumbers) => setKeeping({ walkthroughId, frameNumbers })}
          onDrop={(walkthroughId, frameNumbers) => void drop(walkthroughId, frameNumbers)}
          onCleanUp={() => setConfirmCleanUp(true)}
        />
      ) : <p className="text-sm text-muted-foreground">Loading the Rescue Gallery…</p>}

      <KeepSheet
        open={Boolean(keeping)}
        frameCount={keeping?.frameNumbers.length ?? 0}
        targets={targets}
        busy={busy}
        onCancel={() => setKeeping(null)}
        onConfirm={(recordId, dismissRemaining) => void keep(recordId, dismissRemaining)}
      />

      <Dialog open={confirmCleanUp} onOpenChange={setConfirmCleanUp}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Clear every unpicked frame?</DialogTitle>
            <DialogDescription>
              This clears waiting frames, contact sheets and recordings from your walks on this move now, instead of in seven days. Frames you kept stay on the move.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="sm:flex-row sm:justify-end">
            <Button variant="ghost" size="touch" onClick={() => setConfirmCleanUp(false)}>Not now</Button>
            <Button variant="destructive" size="touch" disabled={busy} onClick={() => void cleanUp()}>Clear them</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {capturing && policy ? (
        <LiveCapture
          maxSeconds={policy.maxSeconds}
          keepVideoClip={keepClip}
          transcribe={transcribe}
          onProgress={onCaptureProgress}
          onStopped={() => setCapturing(false)}
          onFailed={(message) => setStatus({ tone: "error", label: message })}
          onFinished={(result) => openReview({ source: "live", ...result })}
          onClose={() => { setCapturing(false); setStatus(null); }}
        />
      ) : null}
    </div>
  );
}
