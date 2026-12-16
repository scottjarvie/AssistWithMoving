"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { parseWhenMs, safeIsoTimestamp } from "@/lib/safe-timestamp";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

/** Canonical 16px knockout Micro-Jack SVG (`JACK_SMALL[16]`). */
export const MICRO_JACK_16_PATH =
  "M5 0h6a3 3 0 0 1 3 3v1h.7A1.3 1.3 0 0 1 16 5.3v1.4A1.3 1.3 0 0 1 14.7 8H14v1a3 3 0 0 1-3 3H9v3a1 1 0 0 1-2 0v-3H5a3 3 0 0 1-3-3V8h-.7A1.3 1.3 0 0 1 0 6.7V5.3A1.3 1.3 0 0 1 1.3 4H2V3a3 3 0 0 1 3-3ZM5 3.5v2a1 1 0 0 0 2 0v-2a1 1 0 0 0-2 0ZM9 4v1a1 1 0 0 0 2 0V4a1 1 0 0 0-2 0ZM5.1 8h5.8q.6 0 .5.6Q10.9 11 8 11T4.6 8.6Q4.5 8 5.1 8Z";

let clockNow = 0;
let clockInterval: number | undefined;
const clockListeners = new Set<() => void>();

function subscribeClock(listener: () => void) {
  clockListeners.add(listener);
  if (clockInterval === undefined && typeof window !== "undefined") {
    clockNow = Date.now();
    clockInterval = window.setInterval(() => {
      clockNow = Date.now();
      for (const cb of clockListeners) cb();
    }, 60_000);
  }
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0) {
      if (clockInterval !== undefined && typeof window !== "undefined") {
        window.clearInterval(clockInterval);
        clockInterval = undefined;
      }
      clockNow = 0;
    }
  };
}

function getClockSnapshot(): number {
  if (clockNow === 0) {
    clockNow = Date.now();
  }
  return clockNow;
}

function getServerClockSnapshot(): null {
  return null;
}

function useHydrationSafeNow(): number | null {
  return useSyncExternalStore(
    subscribeClock,
    getClockSnapshot,
    getServerClockSnapshot,
  );
}

export function shortTime(time: number, now: number) {
  const safeTime = parseWhenMs(time);
  const safeNow = parseWhenMs(now);
  if (safeTime === null || safeNow === null) return "";
  const minutes = Math.max(0, Math.floor((safeNow - safeTime) / 60000));
  if (minutes < 1) return "now";
  if (minutes < 60) return minutes + "m ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h ago";
  if (minutes < 43200) return Math.floor(minutes / 1440) + "d ago";
  return new Date(safeTime).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year:
      new Date(safeTime).getFullYear() !== new Date(safeNow).getFullYear()
        ? "numeric"
        : undefined,
  });
}

export function AiStamp({ at, source }: { at: number; source: string }) {
  const timer = useRef<number | undefined>(undefined);
  const suppressTipRef = useRef(false);
  const [tip, setTip] = useState(false);
  const [open, setOpen] = useState(false);
  const now = useHydrationSafeNow();

  useEffect(() => {
    return () => {
      window.clearTimeout(timer.current);
    };
  }, []);

  function cancel() {
    window.clearTimeout(timer.current);
    setTip(false);
  }

  const safeAt = parseWhenMs(at);
  const iso = safeIsoTimestamp(safeAt);
  const clock = now === null || safeAt === null ? null : shortTime(safeAt, now);
  const accessibleLabel = clock
    ? `${clock} — AI provenance — ${source}`
    : `AI provenance — ${source}`;

  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        if (!value) suppressTipRef.current = true;
        cancel();
        setOpen(value);
      }}
    >
      <Tooltip
        open={!open && tip}
        onOpenChange={(next) => {
          if (next && (open || suppressTipRef.current)) {
            setTip(false);
            return;
          }
          setTip(next);
        }}
      >
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="relative inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-md px-1.5 text-xs tabular-nums text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              aria-label={accessibleLabel}
              onPointerDown={(event) => {
                if (event.pointerType !== "mouse") {
                  cancel();
                  timer.current = window.setTimeout(() => setTip(true), 400);
                }
              }}
              onPointerCancel={cancel}
              onPointerUp={cancel}
              onPointerLeave={() => {
                suppressTipRef.current = false;
                cancel();
              }}
              onBlur={() => {
                suppressTipRef.current = false;
              }}
              onClick={cancel}
            >
              <svg
                viewBox="0 0 16 16"
                width={16}
                height={16}
                fill="currentColor"
                fillRule="evenodd"
                aria-hidden="true"
                className="shrink-0"
              >
                <path d={MICRO_JACK_16_PATH} />
              </svg>
              {clock !== null ? <time dateTime={iso}>{clock}</time> : null}
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent
          collisionPadding={8}
          className="max-w-[min(18rem,calc(100vw-16px))] wrap-anywhere"
        >
          {source}
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        role="dialog"
        aria-label="Record provenance"
        collisionPadding={8}
        onEscapeKeyDown={() => {
          suppressTipRef.current = true;
          cancel();
        }}
        className="max-h-[var(--radix-popover-content-available-height)] max-w-[calc(100vw-16px)] overflow-auto text-sm wrap-anywhere"
      >
        <p>{source}</p>
        {safeAt !== null ? (
          <p className="mt-1 text-xs text-muted-foreground">
            <time dateTime={iso}>
              {now === null ? iso : new Date(safeAt).toLocaleString()}
            </time>
          </p>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">Unknown time</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
