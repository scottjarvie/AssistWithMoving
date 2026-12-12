"use client";

import { useId, useRef } from "react";
import { Camera, Film, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { allowanceLabel } from "./format";

export type StartStatus = { tone: "working" | "error"; label: string; done?: number; total?: number };

export function WalkthroughStartPanel({
  allowance, atCapacity, keepClip, onKeepClipChange, transcribe, transcribeSupported, onTranscribeChange,
  status, disabled, onStartLive, onPickFile, onDismissStatus,
}: {
  allowance: { plan: "free" | "pro"; maxSeconds: number } | null;
  atCapacity: boolean;
  keepClip: boolean;
  onKeepClipChange: (value: boolean) => void;
  transcribe: boolean;
  transcribeSupported: boolean;
  onTranscribeChange: (value: boolean) => void;
  status: StartStatus | null;
  disabled: boolean;
  onStartLive: () => void;
  onPickFile: (file: File) => void;
  onDismissStatus: () => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const clipId = useId();
  const wordsId = useId();
  const blocked = disabled || atCapacity;
  const percent = status?.total ? Math.round(((status.done ?? 0) / status.total) * 100) : null;

  return (
    <section aria-labelledby="walk-start-title" className="rounded-lg border border-border bg-card p-4 sm:p-5">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <div className="min-w-0 space-y-2">
          <h2 id="walk-start-title" className="text-base font-semibold tracking-tight">Walk the place and talk</h2>
          <ol className="space-y-1 text-sm text-muted-foreground">
            <li><span className="font-mono text-xs text-foreground">1</span>&ensp;Start in one room and say what you see.</li>
            <li><span className="font-mono text-xs text-foreground">2</span>&ensp;Pause between rooms. Each resume starts the next room.</li>
            <li><span className="font-mono text-xs text-foreground">3</span>&ensp;Tap the shutter for anything you want sharp, like a label or serial number.</li>
          </ol>
          <p className="text-xs text-muted-foreground">
            {allowance
              ? allowance.plan === "pro"
                ? `Up to ${allowanceLabel(allowance.maxSeconds)} per walk.`
                : `Up to ${allowanceLabel(allowance.maxSeconds)} per walk on Free. Pro walks run longer.`
              : "Checking your walk length…"}
            {" "}Frames are picked on this device.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row lg:flex-col">
          <Button size="touch" disabled={blocked} onClick={onStartLive} className="sm:flex-1">
            <Camera aria-hidden /> Start walking
          </Button>
          <Button variant="outline" size="touch" disabled={blocked} onClick={() => fileInput.current?.click()} className="sm:flex-1">
            <Film aria-hidden /> Use a video from this phone
          </Button>
          <input ref={fileInput} type="file" accept="video/*" className="sr-only" tabIndex={-1} aria-hidden
            onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) onPickFile(file); }} />
        </div>
      </div>

      <div className="mt-4 space-y-1 border-t border-border pt-3">
        <label htmlFor={clipId} className="flex min-h-11 items-start gap-2.5 text-sm">
          <input id={clipId} type="checkbox" checked={keepClip} disabled={disabled} onChange={(event) => onKeepClipChange(event.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
          <span>
            Also keep the original video for seven days
            <span className="block text-xs text-muted-foreground">Off by default. Without it, the video never leaves this device; only the frames and the audio do.</span>
          </span>
        </label>
        {transcribeSupported ? (
          <label htmlFor={wordsId} className="flex min-h-11 items-start gap-2.5 text-sm">
            <input id={wordsId} type="checkbox" checked={transcribe} disabled={disabled} onChange={(event) => onTranscribeChange(event.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
            <span>
              Write down what I say as I walk
              <span className="block text-xs text-muted-foreground">Uses this browser&apos;s dictation. The recording is saved either way.</span>
            </span>
          </label>
        ) : null}
      </div>

      {atCapacity ? (
        <p className="mt-3 text-sm text-muted-foreground">You have a full gallery of walks waiting. Keep or clear a few below first.</p>
      ) : null}

      {status ? (
        <div role="status" aria-live="polite"
          className={cn("mt-4 flex items-start justify-between gap-3 rounded-md border px-3 py-2.5 text-sm",
            status.tone === "error" ? "border-destructive/40 bg-destructive/5" : "border-border bg-muted/50")}>
          <div className="min-w-0 flex-1">
            <p>{status.label}{percent !== null && status.tone === "working" ? <span className="ml-1 tabular-nums text-muted-foreground">{percent}%</span> : null}</p>
            {status.tone === "working" ? (
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-border" aria-hidden>
                <div className={cn("h-full bg-primary transition-[width] duration-300", percent === null && "w-1/3 animate-pulse")}
                  style={percent !== null ? { width: `${percent}%` } : undefined} />
              </div>
            ) : null}
          </div>
          {status.tone === "error" ? (
            <button type="button" onClick={onDismissStatus} aria-label="Dismiss" className="-m-2 grid size-11 shrink-0 place-items-center text-muted-foreground hover:text-foreground">
              <X aria-hidden className="size-4" />
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
