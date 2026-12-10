"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Check, Pause, Star, X } from "lucide-react";

import { cn } from "@/lib/utils";
import type { LiveWalkthroughRecorder, WalkthroughCaptureBundle } from "../../../lib/walkthroughV2/browserCapture";
import type { TranscriptSegment } from "../../../lib/walkthroughV2/core";
import { createLiveTranscript } from "@/lib/walkthrough/live-transcript";
import { clock } from "./format";

export type CaptureProgress = { phase: "audio" | "sampling" | "stills" | "sheets"; completed: number; total: number };

export type LiveCaptureViewProps = {
  phase: "starting" | "idle" | "recording" | "paused" | "error";
  elapsedSec: number;
  maxSeconds: number;
  roomNumber: number;
  roomLabel: string;
  /** The name being typed for the room about to start. */
  draftLabel: string;
  snapCount: number;
  snapBusy: boolean;
  flash: boolean;
  error: string | null;
  videoRef?: RefObject<HTMLVideoElement | null>;
  onRoomLabelChange: (label: string) => void;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onSnap: () => void;
  onFinish: () => void;
  onClose: () => void;
};

/** The viewfinder. Dark on purpose in every theme: it is a camera. */
export function LiveCaptureView({
  phase, elapsedSec, maxSeconds, roomNumber, roomLabel, draftLabel, snapCount, snapBusy, flash, error, videoRef,
  onRoomLabelChange, onStart, onPause, onResume, onSnap, onFinish, onClose,
}: LiveCaptureViewProps) {
  const remaining = Math.max(0, maxSeconds - elapsedSec);
  const used = Math.min(1, elapsedSec / maxSeconds);
  const live = phase === "recording";
  const ending = live && remaining <= 10;

  return (
    <div role="dialog" aria-modal="true" aria-label="Walkthrough camera" className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      <video ref={videoRef} muted playsInline autoPlay aria-hidden className="absolute inset-0 size-full object-cover" />
      <div aria-hidden className={cn("pointer-events-none absolute inset-0 bg-white transition-opacity duration-150", flash ? "opacity-60" : "opacity-0")} />

      {/* Time used, as a hairline across the top. */}
      <div className="relative h-1 w-full bg-white/15" aria-hidden>
        <div className={cn("h-full transition-[width] duration-300 ease-linear", ending ? "bg-amber-300" : "bg-white")} style={{ width: `${used * 100}%` }} />
      </div>

      <div className="relative flex items-center justify-between gap-2 px-3 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <button type="button" onClick={onClose} aria-label="Close without saving"
          className="grid size-11 place-items-center rounded-full bg-black/40 backdrop-blur-sm">
          <X aria-hidden className="size-5" />
        </button>
        <div className="min-w-0 rounded-full bg-black/40 px-3 py-1.5 text-center text-sm backdrop-blur-sm">
          <span className="font-medium">Room {roomNumber}</span>
          {roomLabel ? <span className="text-white/75"> · {roomLabel}</span> : null}
        </div>
        <div className="rounded-full bg-black/40 px-3 py-1.5 font-mono text-sm tabular-nums backdrop-blur-sm" aria-live="off">
          {live ? <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full bg-red-500 align-middle" /> : null}
          {clock(elapsedSec)}<span className="text-white/60"> / {clock(maxSeconds)}</span>
        </div>
      </div>

      <div className="relative flex-1" />

      {phase === "idle" || phase === "paused" ? (
        <div className="relative mx-3 mb-3 rounded-xl bg-black/65 p-4 backdrop-blur-md">
          <p className="text-sm text-white/80">
            {phase === "idle"
              ? "Point at the first room. Talk about what you see as you walk."
              : `Paused · ${clock(remaining)} left. Walk to the next room, then resume.`}
          </p>
          <label className="mt-3 block text-xs text-white/70" htmlFor="walkthrough-room">
            {phase === "idle" ? "This room (optional)" : `Room ${roomNumber + 1} (optional)`}
          </label>
          <input id="walkthrough-room" value={draftLabel} onChange={(event) => onRoomLabelChange(event.target.value)}
            placeholder="Kitchen, garage, kids' room…" maxLength={80} autoComplete="off" enterKeyHint="done"
            className="mt-1 h-11 w-full rounded-md border border-white/20 bg-white/10 px-3 text-base text-white placeholder:text-white/45 outline-none focus:border-white/60" />
          <div className="mt-3 flex gap-2">
            {phase === "paused" ? (
              <button type="button" onClick={onFinish} className="h-12 flex-1 rounded-md border border-white/30 text-sm font-medium">Finish walk</button>
            ) : null}
            <button type="button" onClick={phase === "idle" ? onStart : onResume}
              className="h-12 flex-[2] rounded-md bg-white text-sm font-semibold text-black">
              {phase === "idle" ? "Start walking" : "Resume in next room"}
            </button>
          </div>
        </div>
      ) : null}

      {phase === "starting" ? <p className="relative mb-24 text-center text-sm text-white/80">Opening the camera…</p> : null}
      {phase === "error" ? (
        <div role="alert" className="relative mx-3 mb-6 rounded-xl bg-black/70 p-4 text-sm">
          <p>{error ?? "The camera could not start."}</p>
          <button type="button" onClick={onClose} className="mt-3 h-11 w-full rounded-md bg-white font-medium text-black">Close</button>
        </div>
      ) : null}

      {live ? (
        <div className="relative grid grid-cols-3 items-center px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-4">
          <button type="button" onClick={onPause} className="flex flex-col items-center gap-1 justify-self-start text-xs">
            <span className="grid size-12 place-items-center rounded-full bg-black/45 backdrop-blur-sm"><Pause aria-hidden className="size-5" /></span>
            Next room
          </button>
          <button type="button" onClick={onSnap} disabled={snapBusy} aria-label="Snap a sharp photo"
            className="relative grid size-[76px] place-items-center justify-self-center rounded-full border-4 border-white/90 transition-transform active:scale-95 disabled:opacity-60">
            <span className={cn("size-[60px] rounded-full bg-white transition-transform", snapBusy && "scale-90")} />
            {snapCount ? (
              <span className="absolute -right-2 -top-1 flex items-center gap-0.5 rounded-full bg-amber-300 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-black tabular-nums">
                <Star aria-hidden className="size-3 fill-black" />{snapCount}
              </span>
            ) : null}
          </button>
          <button type="button" onClick={onFinish} className="flex flex-col items-center gap-1 justify-self-end text-xs">
            <span className="grid size-12 place-items-center rounded-full bg-white text-black"><Check aria-hidden className="size-5" /></span>
            Done
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Camera, recorder and live transcript, driving the view above. */
export function LiveCapture({ maxSeconds, keepVideoClip, transcribe, onProgress, onStopped, onFailed, onFinished, onClose }: {
  maxSeconds: number;
  keepVideoClip: boolean;
  transcribe: boolean;
  onProgress: (progress: CaptureProgress | null) => void;
  /** Recording has ended; frames are still being picked on the device. */
  onStopped: () => void;
  onFailed: (message: string) => void;
  onFinished: (result: { bundle: WalkthroughCaptureBundle; chapterLabels: string[]; transcript: TranscriptSegment[] }) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<LiveWalkthroughRecorder | null>(null);
  const transcriptRef = useRef<ReturnType<typeof createLiveTranscript> | null>(null);
  const labelsRef = useRef<string[]>([""]);
  const [phase, setPhase] = useState<LiveCaptureViewProps["phase"]>("starting");
  const [error, setError] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [roomNumber, setRoomNumber] = useState(1);
  const [roomLabel, setRoomLabel] = useState("");
  const [currentLabel, setCurrentLabel] = useState("");
  const [snapCount, setSnapCount] = useState(0);
  const [snapBusy, setSnapBusy] = useState(false);
  const [flash, setFlash] = useState(false);
  const finishing = useRef(false);

  const release = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const deliver = useCallback(async (bundlePromise: Promise<WalkthroughCaptureBundle>) => {
    if (finishing.current) return;
    finishing.current = true;
    const transcript = transcriptRef.current?.stop() ?? [];
    onProgress({ phase: "sampling", completed: 0, total: 1 });
    release();
    onStopped();
    try {
      const bundle = await bundlePromise;
      onFinished({ bundle, chapterLabels: labelsRef.current.slice(0, bundle.chapterMarksSec.length + 1), transcript });
    } catch (cause) {
      onProgress(null);
      onFailed(cause instanceof Error ? cause.message : "The walkthrough could not be finished.");
    }
  }, [onFinished, onFailed, onProgress, onStopped, release]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } },
          audio: { echoCancellation: true, noiseSuppression: true },
        });
        if (cancelled) { stream.getTracks().forEach((track) => track.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        const { createLiveWalkthroughRecorder } = await import("../../../lib/walkthroughV2/browserCapture");
        const recorder = await createLiveWalkthroughRecorder(stream, { maxSeconds, keepVideoClip, onProgress });
        if (cancelled) { recorder.cancel(); return; }
        recorderRef.current = recorder;
        // The recorder stops itself at the allowance; finish the same way as "Done".
        void recorder.finished.then(() => undefined, () => undefined);
        setPhase("idle");
      } catch (cause) {
        // The camera may already be on when the recorder fails to start.
        release();
        const denied = cause instanceof DOMException && (cause.name === "NotAllowedError" || cause.name === "SecurityError");
        setError(denied
          ? "Camera or microphone access is off. Allow both for this site in your browser settings, then try again."
          : cause instanceof Error ? cause.message : "The camera could not start.");
        setPhase("error");
      }
    })();
    return () => {
      cancelled = true;
      if (!finishing.current) recorderRef.current?.cancel();
      transcriptRef.current?.cancel();
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, [maxSeconds, keepVideoClip, onProgress, release]);

  useEffect(() => {
    if (phase !== "recording") return;
    const tick = setInterval(() => {
      const recorder = recorderRef.current;
      if (!recorder) return;
      setElapsedSec(recorder.getActiveDurationSec());
      if (recorder.getState() === "stopped") void deliver(recorder.finished);
    }, 200);
    return () => clearInterval(tick);
  }, [phase, deliver]);

  function start() {
    const recorder = recorderRef.current;
    if (!recorder) return;
    labelsRef.current[0] = roomLabel.trim();
    setCurrentLabel(roomLabel.trim());
    if (transcribe) {
      transcriptRef.current = createLiveTranscript(() => recorder.getActiveDurationSec());
      transcriptRef.current.start();
    }
    recorder.start();
    setPhase("recording");
  }

  function pause() {
    recorderRef.current?.pause();
    transcriptRef.current?.pause();
    if (recorderRef.current?.getState() === "stopped") { void deliver(recorderRef.current.finished); return; }
    setRoomLabel("");
    setPhase("paused");
  }

  function resume() {
    const next = roomNumber + 1;
    labelsRef.current[next - 1] = roomLabel.trim();
    setCurrentLabel(roomLabel.trim());
    setRoomNumber(next);
    recorderRef.current?.resume();
    transcriptRef.current?.resume();
    setPhase("recording");
  }

  async function snap() {
    const recorder = recorderRef.current;
    if (!recorder || snapBusy) return;
    setSnapBusy(true);
    setFlash(true);
    setTimeout(() => setFlash(false), 140);
    try {
      await recorder.snap();
      setSnapCount((count) => count + 1);
    } catch {
      // A snap that cannot be taken (time is up, still saving) is simply skipped.
    } finally {
      setSnapBusy(false);
    }
  }

  function finish() {
    const recorder = recorderRef.current;
    if (!recorder) return;
    void deliver(recorder.stop());
  }

  return (
    <LiveCaptureView
      phase={phase} elapsedSec={elapsedSec} maxSeconds={maxSeconds} roomNumber={roomNumber}
      roomLabel={phase === "idle" ? roomLabel : currentLabel} draftLabel={roomLabel}
      snapCount={snapCount} snapBusy={snapBusy} flash={flash} error={error} videoRef={videoRef}
      onRoomLabelChange={setRoomLabel} onStart={start} onPause={pause} onResume={resume}
      onSnap={() => void snap()} onFinish={finish}
      onClose={() => { recorderRef.current?.cancel(); transcriptRef.current?.cancel(); release(); onClose(); }}
    />
  );
}
