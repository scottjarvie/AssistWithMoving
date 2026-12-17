// assist-walkthrough-v2-review-ui v2.1.1 sha256:4b1cc5b23487b72bebfac82e66bce0f725e01fab93fd850329393b72c902da26
// Synced from assistwithlife shared/walkthrough-v2/WalkthroughReview.tsx. Do not edit here; change it upstream and re-sync.
"use client";

import {
  useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode,
} from "react";
import {
  captureWalkthroughFrame, finalizeWalkthroughReview, type CapturedWalkthroughCandidate, type WalkthroughCaptureBundle,
} from "./browserCapture";
import {
  WALKTHROUGH_SCRUB_STEP_SEC, addWalkthroughPick, clampWalkthroughTime, createWalkthroughReview, formatWalkthroughTime,
  keptWalkthroughFrames, setWalkthroughFrameRemoved, stepWalkthroughIndex, walkthroughAspectRatio, walkthroughReviewCounts,
  walkthroughSaveNumbers, type WalkthroughReviewItem, type WalkthroughReviewState,
} from "./review";
import "./walkthrough-review.css";

export const WALKTHROUGH_V2_REVIEW_UI_VERSION = "2.1.1";

export type WalkthroughReviewProps = {
  capture: WalkthroughCaptureBundle;
  /** Video to pick extra frames from. Defaults to `capture.videoClip`. Without one, picking is unavailable. */
  video?: Blob;
  /** Receives the reviewed bundle: kept frames numbered 1…n with redrawn contact sheets. */
  onSave(capture: WalkthroughCaptureBundle): void | Promise<void>;
  onDiscard?(): void;
  /** Host progress text while saving; disables editing. */
  saving?: string | null;
  heading?: string;
  saveLabel?: (kept: number) => string;
  discardLabel?: string;
  /** Host fields (title, keep clip …) shown above the actions. */
  children?: ReactNode;
};

type Item = WalkthroughReviewItem<CapturedWalkthroughCandidate>;

function useBlobUrls(blobs: readonly Blob[]) {
  const cache = useRef(new Map<Blob, string>());
  const [urls, setUrls] = useState<ReadonlyMap<Blob, string>>(() => new Map());
  useEffect(() => {
    const live = new Set(blobs);
    for (const [blob, url] of cache.current) {
      if (!live.has(blob)) {
        URL.revokeObjectURL(url);
        cache.current.delete(blob);
      }
    }
    for (const blob of blobs) if (!cache.current.has(blob)) cache.current.set(blob, URL.createObjectURL(blob));
    setUrls(new Map(cache.current));
  }, [blobs]);
  useEffect(() => {
    const owned = cache.current;
    return () => {
      for (const url of owned.values()) URL.revokeObjectURL(url);
      owned.clear();
    };
  }, []);
  return urls;
}

function describe(item: Item, number: number | null) {
  const at = formatWalkthroughTime(item.frame.timestampSec);
  const kind = item.origin === "pick" ? "your pick" : item.origin === "snap" ? "snap" : "photo";
  return number === null ? `Removed ${kind} at ${at}` : `${kind[0].toUpperCase()}${kind.slice(1)} ${number} at ${at}`;
}

function originTag(item: Item) {
  if (item.origin === "pick") return "Your pick";
  if (item.origin === "snap") return "Snap";
  return null;
}

export function WalkthroughReview({
  capture, video = capture.videoClip, onSave, onDiscard, saving = null, heading = "Review photos",
  saveLabel = (kept) => `Save ${kept} ${kept === 1 ? "photo" : "photos"}`, discardLabel = "Discard", children,
}: WalkthroughReviewProps) {
  const headingId = useId();
  const [review, setReview] = useState<WalkthroughReviewState<CapturedWalkthroughCandidate>>(
    () => createWalkthroughReview(capture.candidates),
  );
  const [open, setOpen] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const tileButtons = useRef(new Map<string, HTMLButtonElement>());
  const pickButton = useRef<HTMLButtonElement>(null);
  const blobs = useMemo(() => review.items.map((item) => item.frame.blob), [review.items]);
  const urls = useBlobUrls(blobs);
  const numbers = useMemo(() => walkthroughSaveNumbers(review), [review]);
  const counts = walkthroughReviewCounts(review);
  const busy = Boolean(saving) || finishing;
  const fallbackRatio = walkthroughAspectRatio(capture.frameWidth, capture.frameHeight);

  /** Apply a review change; a refused change (such as a 61st frame) leaves the review as it was. */
  function change(update: (state: WalkthroughReviewState<CapturedWalkthroughCandidate>) => WalkthroughReviewState<CapturedWalkthroughCandidate>) {
    setReview((state) => {
      try {
        return update(state);
      } catch {
        return state;
      }
    });
  }

  function toggle(item: Item) {
    if (item.removed && !counts.canAdd) {
      setError("A walkthrough can keep up to 60 photos. Remove one first.");
      return;
    }
    change((state) => setWalkthroughFrameRemoved(state, item.key, !item.removed));
    setAnnouncement(`${item.removed ? "Restored" : "Removed"} the ${originTag(item)?.toLowerCase() ?? "photo"} at ${formatWalkthroughTime(item.frame.timestampSec)}.`);
    setError(null);
  }

  function closeLightbox() {
    const item = open === null ? undefined : review.items[open];
    setOpen(null);
    if (item) requestAnimationFrame(() => tileButtons.current.get(item.key)?.focus());
  }

  async function save() {
    setError(null);
    setFinishing(true);
    try {
      const reviewed = await finalizeWalkthroughReview(capture, keptWalkthroughFrames(review));
      await onSave(reviewed);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The photos could not be prepared.");
    } finally {
      setFinishing(false);
    }
  }

  return (
    <section className="wtr" aria-labelledby={headingId} data-orientation={capture.orientation ?? "landscape"}>
      <header className="wtr-head">
        <h2 id={headingId}>{heading}</h2>
        <p>
          {counts.kept} of {counts.total} kept
          {counts.removed ? ` · ${counts.removed} removed` : ""}
          {counts.picks ? ` · ${counts.picks} ${counts.picks === 1 ? "pick" : "picks"}` : ""}
          {` · ${formatWalkthroughTime(capture.durationSec)}`}
        </p>
        <p className="wtr-hint">Tap a photo to see it full size. Remove any you don’t need before saving.</p>
      </header>

      <ul className="wtr-grid" aria-label="Photos to save">
        {review.items.map((item, index) => {
          const number = numbers.get(item.key) ?? null;
          const tag = originTag(item);
          const url = urls.get(item.frame.blob);
          const ratio = walkthroughAspectRatio(item.frame.width, item.frame.height, fallbackRatio);
          return (
            <li key={item.key} className="wtr-tile" data-removed={item.removed || undefined} data-origin={item.origin}>
              <button
                ref={(node) => { if (node) tileButtons.current.set(item.key, node); else tileButtons.current.delete(item.key); }}
                type="button" className="wtr-open" style={{ "--wtr-ratio": ratio } as CSSProperties}
                aria-label={`Open ${describe(item, number).toLowerCase()}`} onClick={() => setOpen(index)}
              >
                {url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- Local Blob preview, not a remote asset.
                  <img src={url} alt="" width={item.frame.width} height={item.frame.height} decoding="async" draggable={false} />
                ) : null}
                <span className="wtr-badge">
                  {number === null ? "Removed" : `#${String(number).padStart(2, "0")}`} · {formatWalkthroughTime(item.frame.timestampSec)}
                </span>
                {tag || item.frame.chapterNumber > 1 ? (
                  <span className="wtr-tag">{[tag, item.frame.chapterNumber > 1 ? `CH${item.frame.chapterNumber}` : null].filter(Boolean).join(" · ")}</span>
                ) : null}
              </button>
              <button
                type="button" className="wtr-toggle" disabled={busy || (item.removed && !counts.canAdd)}
                aria-label={`${item.removed ? "Restore" : "Remove"} ${describe(item, number).toLowerCase()}`}
                onKeyDown={(event) => { if (event.key === "Enter" && event.repeat) event.preventDefault(); }}
                onClick={() => toggle(item)}
              >
                {item.removed ? "Restore" : "Remove"}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="wtr-pickbar">
        <button
          ref={pickButton} type="button" className="wtr-button" aria-expanded={picking}
          disabled={!video || busy || !counts.canAdd} onClick={() => setPicking((value) => !value)}
        >
          <span aria-hidden="true">+</span> Pick a frame
        </button>
        {!video ? <p className="wtr-hint">Keep the video clip to pick extra frames from it.</p> : null}
      </div>

      {picking && video ? (
        <FramePicker
          video={video} durationSec={capture.durationSec} disabled={busy || !counts.canAdd}
          onCancel={() => { setPicking(false); requestAnimationFrame(() => pickButton.current?.focus()); }}
          onPick={(pick) => {
            change((state) => addWalkthroughPick(state, { ...pick, hasDetailCrop: pick.detailCrop !== undefined }, capture.chapterMarksSec));
            setAnnouncement(`Added your pick at ${formatWalkthroughTime(pick.timestampSec)}.`);
            setError(null);
          }}
          onError={setError}
        />
      ) : null}

      {children}

      <p className="wtr-status" role="status" aria-live="polite">{saving ?? (finishing ? "Preparing photos…" : announcement)}</p>
      {error ? <p className="wtr-error" role="alert">{error}</p> : null}

      <div className="wtr-actions">
        <button type="button" className="wtr-button wtr-primary" disabled={busy || !counts.kept} onClick={() => void save()}>
          {saveLabel(counts.kept)}
        </button>
        {onDiscard ? <button type="button" className="wtr-button" onClick={onDiscard}>{saving ? "Cancel" : discardLabel}</button> : null}
      </div>

      {open !== null && review.items[open] ? (
        <Lightbox
          items={review.items} index={open} urls={urls} numbers={numbers} fallbackRatio={fallbackRatio}
          busy={busy} canRestore={counts.canAdd}
          onNavigate={setOpen} onToggle={toggle} onClose={closeLightbox}
        />
      ) : null}
    </section>
  );
}

function Lightbox({ items, index, urls, numbers, fallbackRatio, busy, canRestore, onNavigate, onToggle, onClose }: {
  items: readonly Item[]; index: number; urls: ReadonlyMap<Blob, string>; numbers: ReadonlyMap<string, number | null>;
  fallbackRatio: string; busy: boolean; canRestore: boolean;
  onNavigate(index: number): void; onToggle(item: Item): void; onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [zoomed, setZoomed] = useState(false);
  const item = items[index];
  const number = numbers.get(item.key) ?? null;
  const url = urls.get(item.frame.blob);
  const tag = originTag(item);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
      if (element.open) element.close();
    };
  }, []);

  const go = (delta: number) => {
    setZoomed(false);
    onNavigate(stepWalkthroughIndex(index, delta, items.length));
  };

  function keys(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      if ((event.target as HTMLElement).closest?.("input, textarea")) return;
      event.preventDefault();
      go(event.key === "ArrowLeft" ? -1 : 1);
    }
  }

  function backdrop(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === event.currentTarget) onClose();
  }

  return (
    <dialog
      ref={dialog} className="wtr-lightbox" aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose(); }} onKeyDown={keys} onClick={backdrop}
    >
      <div className="wtr-lightbox-bar">
        <p id={titleId}>
          <strong>{number === null ? "Removed" : `#${String(number).padStart(2, "0")}`}</strong>
          {` · ${formatWalkthroughTime(item.frame.timestampSec)}`}{tag ? ` · ${tag}` : ""}
          <span className="wtr-count">{index + 1} of {items.length}</span>
        </p>
        <button type="button" className="wtr-icon" aria-label="Close" autoFocus onClick={onClose}>
          <span aria-hidden="true">×</span>
        </button>
      </div>
      <div className="wtr-stage" data-zoomed={zoomed || undefined} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
        {url ? (
          <button
            type="button" className="wtr-zoom" aria-pressed={zoomed}
            aria-label={zoomed ? "Fit photo to screen" : "Zoom to full size"} onClick={() => setZoomed((value) => !value)}
            style={{ "--wtr-ratio": walkthroughAspectRatio(item.frame.width, item.frame.height, fallbackRatio) } as CSSProperties}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- Local Blob preview, not a remote asset. */}
            <img src={url} alt={describe(item, number)} width={item.frame.width} height={item.frame.height} draggable={false} />
          </button>
        ) : null}
      </div>
      <div className="wtr-lightbox-actions">
        <button type="button" className="wtr-icon" aria-label="Previous photo" disabled={items.length < 2} onClick={() => go(-1)}>
          <span aria-hidden="true">‹</span>
        </button>
        <button
          type="button" className="wtr-button" disabled={busy || (item.removed && !canRestore)}
          onKeyDown={(event) => { if (event.key === "Enter" && event.repeat) event.preventDefault(); }}
          onClick={() => onToggle(item)}
        >
          {item.removed ? "Restore photo" : "Remove photo"}
        </button>
        <button type="button" className="wtr-icon" aria-label="Next photo" disabled={items.length < 2} onClick={() => go(1)}>
          <span aria-hidden="true">›</span>
        </button>
      </div>
    </dialog>
  );
}

function FramePicker({ video, durationSec, disabled, onPick, onCancel, onError }: {
  video: Blob; durationSec: number; disabled: boolean;
  onPick(pick: Awaited<ReturnType<typeof captureWalkthroughFrame>>): void; onCancel(): void; onError(message: string): void;
}) {
  const player = useRef<HTMLVideoElement>(null);
  const labelId = useId();
  const [url, setUrl] = useState<string>();
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(durationSec);
  const [ready, setReady] = useState(false);
  const [adding, setAdding] = useState(false);
  const [shape, setShape] = useState<{ width: number; height: number }>();

  useEffect(() => {
    const next = URL.createObjectURL(video);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- The URL is a disposable browser resource.
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [video]);

  function seekTo(seconds: number) {
    const element = player.current;
    const next = clampWalkthroughTime(seconds, duration);
    setTime(next);
    if (!element) return;
    setReady(false);
    element.currentTime = next;
  }

  async function add() {
    const element = player.current;
    if (!element) return;
    setAdding(true);
    try {
      element.pause();
      onPick(await captureWalkthroughFrame(element));
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "That frame could not be captured.");
    } finally {
      setAdding(false);
    }
  }

  const ratio = shape ? walkthroughAspectRatio(shape.width, shape.height) : undefined;
  return (
    <div className="wtr-picker" role="group" aria-labelledby={labelId}>
      <p id={labelId} className="wtr-picker-title">Pick a frame</p>
      <div className="wtr-player" data-orientation={shape && shape.height > shape.width ? "portrait" : "landscape"}
        style={ratio ? { "--wtr-ratio": ratio } as CSSProperties : undefined}>
        <video
          ref={player} src={url} muted playsInline preload="auto" aria-label="Video frame preview"
          onLoadedMetadata={(event) => {
            const element = event.currentTarget;
            setShape({ width: element.videoWidth, height: element.videoHeight });
            if (Number.isFinite(element.duration) && element.duration > 0) setDuration(Math.min(element.duration, durationSec || element.duration));
          }}
          onLoadedData={() => setReady(true)}
          onSeeked={(event) => { setReady(true); setTime(event.currentTarget.currentTime); }}
        />
      </div>
      <label className="wtr-scrub">
        <span className="wtr-visually-hidden">Video position</span>
        <input
          type="range" min={0} max={Math.max(duration, 0.01)} step={0.01} value={time}
          aria-valuetext={formatWalkthroughTime(time, true)} disabled={disabled}
          onChange={(event) => seekTo(Number(event.target.value))}
        />
      </label>
      <div className="wtr-picker-row">
        <button type="button" className="wtr-icon" aria-label="Back one frame" disabled={disabled} onClick={() => seekTo(time - WALKTHROUGH_SCRUB_STEP_SEC)}>
          <span aria-hidden="true">‹</span>
        </button>
        <output className="wtr-time" aria-live="off">{formatWalkthroughTime(time, true)} / {formatWalkthroughTime(duration)}</output>
        <button type="button" className="wtr-icon" aria-label="Forward one frame" disabled={disabled} onClick={() => seekTo(time + WALKTHROUGH_SCRUB_STEP_SEC)}>
          <span aria-hidden="true">›</span>
        </button>
      </div>
      <div className="wtr-picker-row">
        <button type="button" className="wtr-button wtr-primary" disabled={disabled || !ready || adding} onClick={() => void add()}>
          {adding ? "Adding…" : "Add this frame"}
        </button>
        <button type="button" className="wtr-button" onClick={onCancel}>Done</button>
      </div>
    </div>
  );
}
