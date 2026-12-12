"use client";

import { useState } from "react";
import { Check, Layers, Star, Trash2, ZoomIn } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { clock, frameLabel, timeLeft, walkedAt } from "./format";

export type GalleryFrame = {
  frameNumber: number;
  timestampSec: number;
  chapterNumber: number;
  isManualSnap: boolean;
  hasDetailCrop: boolean;
  width: number | null;
  height: number | null;
  status: "staged" | "kept" | "dismissed";
  segmentIndexes: number[];
  stillUrl: string | null;
  cropUrl: string | null;
  kept: { recordId: string | null; kind: string | null; photoId: string | null; by: string | null } | null;
};

export type GalleryWalkthrough = {
  walkthroughId: string;
  source: "live" | "import";
  state: "uploading" | "ready" | "expired";
  createdAt: number;
  expiresAt: number;
  durationSec: number;
  retainVideoClip: boolean;
  audioUnavailableReason: string | null;
  transcript: { startSec: number; endSec: number; text: string }[];
  chapters: { number: number; startSec: number; label: string }[];
  stagedCount: number;
  keptCount: number;
  expectedFrames: number;
  sheets: { sheetNumber: number; width: number; height: number; url: string; tiles: { frameNumber: number; label: string }[] }[];
  audioUrl: string | null;
  hasClip: boolean;
  frames: GalleryFrame[];
};

export type GallerySelection = { walkthroughId: string; frameNumbers: number[] } | null;

type Props = {
  walkthroughs: GalleryWalkthrough[];
  now: number;
  selection: GallerySelection;
  busy: boolean;
  onSelectionChange: (selection: GallerySelection) => void;
  onKeep: (walkthroughId: string, frameNumbers: number[]) => void;
  onDrop: (walkthroughId: string, frameNumbers: number[]) => void;
  onCleanUp: () => void;
};

/**
 * Seven-day staging, laid out like a contact sheet you can act on: frames by
 * room, numbered the way an AI refers to them, deliberate snaps starred.
 */
export function RescueGalleryView({ walkthroughs, now, selection, busy, onSelectionChange, onKeep, onDrop, onCleanUp }: Props) {
  const [closer, setCloser] = useState<{ walkthrough: GalleryWalkthrough; frame: GalleryFrame } | null>(null);
  const anyStaged = walkthroughs.some((walkthrough) => walkthrough.stagedCount > 0 && walkthrough.state === "ready");
  const selected = selection?.frameNumbers ?? [];

  function toggle(walkthroughId: string, frameNumber: number) {
    const current = selection?.walkthroughId === walkthroughId ? selection.frameNumbers : [];
    const next = current.includes(frameNumber) ? current.filter((n) => n !== frameNumber) : [...current, frameNumber].sort((a, b) => a - b);
    onSelectionChange(next.length ? { walkthroughId, frameNumbers: next } : null);
  }

  return (
    <section aria-labelledby="rescue-gallery-title" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="rescue-gallery-title" className="text-base font-semibold tracking-tight">Rescue Gallery</h2>
          <p className="mt-0.5 max-w-prose text-sm text-muted-foreground">
            Frames wait here for seven days. Keep the ones worth having; anything you leave is cleared on its own.
          </p>
        </div>
        {anyStaged ? (
          <Button variant="outline" size="touch" disabled={busy} onClick={onCleanUp}>
            <Trash2 aria-hidden /> Clean up unpicked now
          </Button>
        ) : null}
      </div>

      {walkthroughs.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          Nothing waiting. Walk a room and the frames land here.
        </p>
      ) : null}

      <ol className="space-y-4">
        {walkthroughs.map((walkthrough) => (
          <li key={walkthrough.walkthroughId}>
            <WalkthroughCard
              walkthrough={walkthrough}
              now={now}
              selected={selection?.walkthroughId === walkthrough.walkthroughId ? selected : []}
              onToggle={(frameNumber) => toggle(walkthrough.walkthroughId, frameNumber)}
              onSelectSnaps={() => {
                const snaps = walkthrough.frames.filter((frame) => frame.status === "staged" && frame.isManualSnap).map((frame) => frame.frameNumber);
                onSelectionChange(snaps.length ? { walkthroughId: walkthrough.walkthroughId, frameNumbers: snaps } : null);
              }}
              onLookCloser={(frame) => setCloser({ walkthrough, frame })}
            />
          </li>
        ))}
      </ol>

      {selection && selected.length ? (
        <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 shadow-md">
          <p className="text-sm">
            <span className="font-medium tabular-nums">{selected.length}</span> {selected.length === 1 ? "frame" : "frames"} picked
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" size="touch" disabled={busy} onClick={() => onSelectionChange(null)}>Clear</Button>
            <Button variant="destructive" size="touch" disabled={busy} onClick={() => onDrop(selection.walkthroughId, selected)}>Drop</Button>
            <Button size="touch" disabled={busy} onClick={() => onKeep(selection.walkthroughId, selected)}>
              <Check aria-hidden /> Keep…
            </Button>
          </div>
        </div>
      ) : null}

      <LookCloserDialog
        value={closer}
        busy={busy}
        onClose={() => setCloser(null)}
        onKeep={(walkthroughId, frameNumber) => { setCloser(null); onKeep(walkthroughId, [frameNumber]); }}
        onDrop={(walkthroughId, frameNumber) => { setCloser(null); onDrop(walkthroughId, [frameNumber]); }}
      />
    </section>
  );
}

function WalkthroughCard({ walkthrough, now, selected, onToggle, onSelectSnaps, onLookCloser }: {
  walkthrough: GalleryWalkthrough;
  now: number;
  selected: number[];
  onToggle: (frameNumber: number) => void;
  onSelectSnaps: () => void;
  onLookCloser: (frame: GalleryFrame) => void;
}) {
  const staged = walkthrough.frames.filter((frame) => frame.status === "staged");
  // Group by the frames themselves so a walk without room markers (most
  // imported videos) still shows every frame, under one unlabelled group.
  const hasRooms = walkthrough.chapters.length > 1;
  const rooms: { number: number; label: string; frames: GalleryFrame[] }[] = [];
  for (const frame of staged) {
    const number = hasRooms ? frame.chapterNumber : 0;
    let room = rooms.find((entry) => entry.number === number);
    if (!room) {
      const chapter = walkthrough.chapters.find((entry) => entry.number === number);
      room = { number, label: chapter?.label ?? "", frames: [] };
      rooms.push(room);
    }
    room.frames.push(frame);
  }
  rooms.sort((a, b) => a.number - b.number);
  const snapCount = staged.filter((frame) => frame.isManualSnap).length;
  const lastDay = walkthrough.expiresAt - now < 86_400_000;
  const open = walkthrough.state === "ready" && staged.length > 0;

  return (
    <article className="rounded-lg border border-border bg-card">
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-sm font-medium">{walkthrough.source === "live" ? "Walk" : "Imported video"} · {walkedAt(walkthrough.createdAt)}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
            {clock(walkthrough.durationSec)}{hasRooms ? ` · ${walkthrough.chapters.length} rooms` : ""} · {staged.length} waiting
            {walkthrough.keptCount ? ` · ${walkthrough.keptCount} kept` : ""}
            {walkthrough.hasClip ? " · original clip kept" : ""}
          </p>
        </div>
        {open ? (
          <span className={cn(
            "shrink-0 rounded-full border px-2 py-0.5 text-xs tabular-nums",
            lastDay ? "border-status-warn/40 bg-status-warn/10 text-foreground" : "border-border text-muted-foreground",
          )}>
            {timeLeft(walkthrough.expiresAt, now)}
          </span>
        ) : null}
      </header>

      {walkthrough.state === "uploading" ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">Still saving from your device…</p>
      ) : !open ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">
          {walkthrough.keptCount ? "Everything you picked is on the move. The rest has been cleared." : "Cleared."}
        </p>
      ) : (
        <div className="space-y-4 px-4 py-4">
          {walkthrough.sheets.length ? (
            <div>
              <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Layers aria-hidden className="size-3.5" /> Contact sheets</p>
              <div className="-mx-4 flex snap-x items-start gap-2 overflow-x-auto px-4 pb-1">
                {walkthrough.sheets.map((sheet) => (
                  <a key={sheet.sheetNumber} href={sheet.url} target="_blank" rel="noreferrer"
                    className="relative w-44 shrink-0 snap-start overflow-hidden rounded-md border border-border bg-muted sm:w-56">
                    {/* eslint-disable-next-line @next/next/no-img-element -- private, short-lived relay URL; never optimized or cached */}
                    <img src={sheet.url} alt={`Contact sheet ${sheet.sheetNumber}`} loading="lazy"
                      className="h-auto w-full" width={sheet.width} height={sheet.height} />
                    <span className="absolute bottom-1 left-1 rounded bg-background/90 px-1.5 py-0.5 font-mono text-[11px]">Sheet {sheet.sheetNumber}</span>
                  </a>
                ))}
              </div>
            </div>
          ) : null}

          {walkthrough.transcript.length || walkthrough.audioUrl ? (
            <details className="group rounded-md border border-border">
              <summary className="cursor-pointer list-none px-3 py-2 text-sm text-muted-foreground marker:hidden">
                <span className="group-open:hidden">Show what you said</span>
                <span className="hidden group-open:inline">Hide what you said</span>
              </summary>
              <div className="space-y-2 border-t border-border px-3 py-3">
                {walkthrough.audioUrl ? <audio controls preload="none" src={walkthrough.audioUrl} className="h-9 w-full" /> : null}
                {walkthrough.transcript.length ? (
                  <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
                    {walkthrough.transcript.map((segment, index) => (
                      <li key={index} className="flex gap-3">
                        <span className="w-10 shrink-0 font-mono text-xs leading-5 text-muted-foreground tabular-nums">{clock(segment.startSec)}</span>
                        <span className="min-w-0 break-words">{segment.text}</span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-muted-foreground">No words were written down for this walk. The recording is above.</p>}
              </div>
            </details>
          ) : null}

          {snapCount ? (
            <button type="button" onClick={onSelectSnaps}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
              <Star aria-hidden className="size-3.5 fill-accent text-accent" /> Pick my {snapCount} {snapCount === 1 ? "snap" : "snaps"}
            </button>
          ) : null}

          {rooms.map((room) => (
            <div key={room.number}>
              {hasRooms ? (
                <h4 className="mb-2 text-xs font-medium text-muted-foreground">
                  Room {room.number}{room.label && room.label !== `Room ${room.number}` ? ` · ${room.label}` : ""}
                </h4>
              ) : null}
              <ul className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-6">
                {room.frames.map((frame) => (
                  <li key={frame.frameNumber}>
                    <FrameTile frame={frame} selected={selected.includes(frame.frameNumber)}
                      onToggle={() => onToggle(frame.frameNumber)} onLookCloser={() => onLookCloser(frame)} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}

function FrameTile({ frame, selected, onToggle, onLookCloser }: { frame: GalleryFrame; selected: boolean; onToggle: () => void; onLookCloser: () => void }) {
  const aspectRatio = frame.width && frame.height ? `${frame.width} / ${frame.height}` : "4 / 3";
  return (
    <div className={cn("relative overflow-hidden rounded-md bg-muted outline-offset-2 transition-[outline-color]", selected ? "outline-2 outline-primary" : "outline-2 outline-transparent")}>
      <button type="button" aria-pressed={selected} onClick={onToggle}
        aria-label={`${selected ? "Unpick" : "Pick"} frame ${frame.frameNumber} at ${clock(frame.timestampSec)}${frame.isManualSnap ? ", your snap" : ""}`}
        className="block w-full" style={{ aspectRatio }}>
        {frame.stillUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- private, short-lived relay URL; never optimized or cached
          <img src={frame.stillUrl} alt="" loading="lazy" width={frame.width ?? undefined} height={frame.height ?? undefined}
            className={cn("h-full w-full object-cover transition-opacity", selected && "opacity-90")} />
        ) : null}
        <span className="absolute left-1 top-1 rounded bg-background/90 px-1 font-mono text-[11px] leading-4 tabular-nums text-foreground">{frameLabel(frame.frameNumber)}</span>
        {frame.isManualSnap ? (
          <Star aria-hidden className="absolute right-1 top-1 size-3.5 fill-accent text-accent drop-shadow-[0_0_1px_rgb(0_0_0/0.6)]" />
        ) : null}
        <span className="absolute bottom-1 left-1 font-mono text-[11px] leading-4 text-white tabular-nums [text-shadow:0_0_2px_rgb(0_0_0/0.8)]">{clock(frame.timestampSec)}</span>
        {selected ? (
          <span className="absolute bottom-1 right-1 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground"><Check aria-hidden className="size-3" /></span>
        ) : null}
      </button>
      {!selected ? (
        <button type="button" onClick={onLookCloser} aria-label={`Look closer at frame ${frame.frameNumber}`}
          className="absolute bottom-0 right-0 grid size-11 place-items-end p-1 text-white/90 hover:text-white">
          <ZoomIn aria-hidden className="size-4 drop-shadow-[0_0_2px_rgb(0_0_0/0.8)]" />
        </button>
      ) : null}
    </div>
  );
}

function LookCloserDialog({ value, busy, onClose, onKeep, onDrop }: {
  value: { walkthrough: GalleryWalkthrough; frame: GalleryFrame } | null;
  busy: boolean;
  onClose: () => void;
  onKeep: (walkthroughId: string, frameNumber: number) => void;
  onDrop: (walkthroughId: string, frameNumber: number) => void;
}) {
  const [detail, setDetail] = useState(false);
  const frame = value?.frame;
  const words = value && frame ? frame.segmentIndexes.map((index) => value.walkthrough.transcript[index]).filter(Boolean) : [];
  const showCrop = detail && frame?.cropUrl;
  return (
    <Dialog open={Boolean(value)} onOpenChange={(open) => { if (!open) { setDetail(false); onClose(); } }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        {value && frame ? (
          <>
            <DialogHeader>
              <DialogTitle className="font-mono tabular-nums">{frameLabel(frame.frameNumber)} · {clock(frame.timestampSec)}</DialogTitle>
              <DialogDescription>
                {value.walkthrough.chapters.find((chapter) => chapter.number === frame.chapterNumber)?.label ?? `Room ${frame.chapterNumber}`}
                {frame.isManualSnap ? " · your snap" : ""}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-3 px-4">
              {frame.cropUrl ? (
                <div role="group" aria-label="View" className="inline-flex w-fit rounded-md border border-border p-0.5 text-sm">
                  {[{ on: false, label: "Whole frame" }, { on: true, label: "Label detail" }].map((option) => (
                    <button key={option.label} type="button" aria-pressed={detail === option.on} onClick={() => setDetail(option.on)}
                      className={cn("min-h-9 rounded px-3", detail === option.on ? "bg-secondary font-medium" : "text-muted-foreground hover:text-foreground")}>
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="overflow-hidden rounded-md bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element -- private, short-lived relay URL; never optimized or cached */}
                <img src={(showCrop ? frame.cropUrl : frame.stillUrl) ?? undefined} alt={showCrop ? "Close-up of the label in this frame" : `Frame ${frame.frameNumber}`}
                  className="max-h-[60dvh] w-full object-contain" />
              </div>
              {words.length ? (
                <blockquote className="border-l-2 border-border pl-3 text-sm text-muted-foreground">
                  {words.map((segment) => segment.text).join(" ")}
                </blockquote>
              ) : null}
            </div>
            <DialogFooter className="sm:flex-row sm:justify-end">
              <Button variant="destructive" size="touch" disabled={busy} onClick={() => onDrop(value.walkthrough.walkthroughId, frame.frameNumber)}>Drop</Button>
              <Button size="touch" disabled={busy} onClick={() => onKeep(value.walkthrough.walkthroughId, frame.frameNumber)}><Check aria-hidden /> Keep…</Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

