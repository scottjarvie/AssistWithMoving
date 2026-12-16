"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { shortTime } from "@/components/ai-stamp";
import { findSafePortalContainer } from "@/components/ui/portal-container";
import { cn } from "@/lib/utils";

const MAX_DATE_MS = 8.64e15;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const REFRESH_INTERVAL_MS = 60_000;
const VIEWPORT_PADDING = 8;
const POPOVER_GAP = 6;

const utcFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
  year: "numeric",
});

export type WhenInput = number | string | Date | null | undefined;

export function parseWhenMs(at: WhenInput): number | null {
  if (at === null || at === undefined) return null;

  let ms: number;
  if (typeof at === "number") {
    ms = at;
  } else if (at instanceof Date) {
    ms = at.getTime();
  } else if (typeof at === "string") {
    const trimmed = at.trim();
    if (!trimmed) return null;
    ms = Date.parse(trimmed);
  } else {
    return null;
  }

  if (!Number.isFinite(ms) || Math.abs(ms) > MAX_DATE_MS) {
    return null;
  }
  return ms;
}

export function formatWhenUtc(ms: number): string {
  const safe = parseWhenMs(ms);
  if (safe === null) return "";
  return utcFormatter.format(new Date(safe));
}

export function formatWhenExact(ms: number): string {
  const safe = parseWhenMs(ms);
  if (safe === null) return "";
  return new Date(safe).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

type PopoverPosition = {
  top: number;
  left: number;
};

function isZeroRect(rect: DOMRect): boolean {
  return (
    rect.width === 0 &&
    rect.height === 0 &&
    rect.top === 0 &&
    rect.left === 0 &&
    rect.right === 0 &&
    rect.bottom === 0
  );
}

function isRectOffscreen(rect: DOMRect, vw: number, vh: number): boolean {
  if (isZeroRect(rect)) return false;
  return (
    rect.bottom <= 0 ||
    rect.top >= vh ||
    rect.right <= 0 ||
    rect.left >= vw
  );
}

function computePopoverPosition(
  rect: DOMRect,
  popoverEl: HTMLElement | null,
): PopoverPosition {
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  const popWidth = popoverEl?.offsetWidth || 200;
  const popHeight = popoverEl?.offsetHeight || 36;

  const maxLeft = Math.max(VIEWPORT_PADDING, vw - popWidth - VIEWPORT_PADDING);
  const maxTop = Math.max(VIEWPORT_PADDING, vh - popHeight - VIEWPORT_PADDING);

  const preferredLeft = rect.left;
  const preferredTop =
    rect.bottom + POPOVER_GAP + popHeight <= vh - VIEWPORT_PADDING
      ? rect.bottom + POPOVER_GAP
      : rect.top - POPOVER_GAP - popHeight;

  return {
    left: Math.min(Math.max(VIEWPORT_PADDING, preferredLeft), maxLeft),
    top: Math.min(Math.max(VIEWPORT_PADDING, preferredTop), maxTop),
  };
}

/**
 * Taste Law 17: "2d ago" for a month, then the date. Deterministic UTC on SSR
 * and initial paint, upgrading to reader-local relative time after mount. The
 * exact local date/time opens in an accessible portalled popover on hover,
 * focus, or click/tap unless `interactive={false}`.
 */
export function When({
  at,
  prefix,
  fallback = "Undated",
  interactive = true,
  className,
}: {
  at: WhenInput;
  prefix?: string;
  fallback?: string;
  interactive?: boolean;
  className?: string;
}) {
  const ms = parseWhenMs(at);
  const [now, setNow] = useState<number | null>(null);
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [position, setPosition] = useState<PopoverPosition>({
    top: VIEWPORT_PADDING,
    left: VIEWPORT_PADDING,
  });
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(
    null,
  );

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();

  const open = interactive && ms !== null && (pinned || hovered || focused);

  const dismiss = useCallback(() => {
    setPinned(false);
    setHovered(false);
    setFocused(false);
  }, []);

  useEffect(() => {
    if (ms === null) return;
    const current = Date.now();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNow(current);
    if (Math.abs(current - ms) >= THIRTY_DAYS_MS) return;

    const timer = window.setInterval(() => {
      const next = Date.now();
      setNow(next);
      if (Math.abs(next - ms) >= THIRTY_DAYS_MS) {
        window.clearInterval(timer);
      }
    }, REFRESH_INTERVAL_MS);

    return () => {
      window.clearInterval(timer);
    };
  }, [ms]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    if (isRectOffscreen(rect, vw, vh)) {
      dismiss();
      return;
    }
    setPosition(computePopoverPosition(rect, popoverRef.current));
  }, [dismiss]);

  useLayoutEffect(() => {
    if (!open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPortalContainer(null);
      return;
    }
    const nextContainer =
      typeof document !== "undefined"
        ? (findSafePortalContainer(triggerRef.current) ?? document.body)
        : null;
    setPortalContainer(nextContainer);
    updatePosition();
  }, [open, updatePosition]);

  useLayoutEffect(() => {
    if (!open || !portalContainer) return;
    updatePosition();
  }, [open, portalContainer, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const onScrollOrResize = () => updatePosition();
    const onOutsidePointer = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      dismiss();
    };
    const onEscapeCapture = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      dismiss();
    };

    window.addEventListener("scroll", onScrollOrResize, {
      capture: true,
      passive: true,
    });
    window.addEventListener("resize", onScrollOrResize, { passive: true });
    document.addEventListener("pointerdown", onOutsidePointer, true);
    document.addEventListener("mousedown", onOutsidePointer, true);
    window.addEventListener("keydown", onEscapeCapture, true);

    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
      document.removeEventListener("pointerdown", onOutsidePointer, true);
      document.removeEventListener("mousedown", onOutsidePointer, true);
      window.removeEventListener("keydown", onEscapeCapture, true);
    };
  }, [open, updatePosition, dismiss]);

  if (ms === null) {
    return <span className={className}>{fallback}</span>;
  }

  const iso = new Date(ms).toISOString();
  const display = now === null ? formatWhenUtc(ms) : shortTime(ms, now);
  const exact = now === null ? formatWhenUtc(ms) : formatWhenExact(ms);
  const text = prefix ? `${prefix} ${display}` : display;

  if (!interactive) {
    return (
      <time dateTime={iso} title={exact} className={className}>
        {text}
      </time>
    );
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        className={cn(
          "inline cursor-pointer rounded-sm text-inherit underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring",
          className,
        )}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (next instanceof Node && popoverRef.current?.contains(next)) {
            return;
          }
          setFocused(false);
        }}
        onClick={(event) => {
          event.stopPropagation();
          setPinned((prev) => {
            const next = !prev;
            if (!next) {
              setHovered(false);
              setFocused(false);
            }
            return next;
          });
        }}
      >
        <time dateTime={iso}>{text}</time>
      </button>
      {open && portalContainer
        ? createPortal(
            <div
              ref={popoverRef}
              id={popoverId}
              role="tooltip"
              style={{
                position: "fixed",
                top: position.top,
                left: position.left,
                bottom: "auto",
                right: "auto",
              }}
              className="z-50 max-w-[calc(100vw-16px)] rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
              onMouseEnter={() => setHovered(true)}
              onMouseLeave={() => setHovered(false)}
            >
              <time dateTime={iso}>{exact}</time>
            </div>,
            portalContainer,
          )
        : null}
    </>
  );
}
