"use client";

import { useRef, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { useKeyboardReveal } from "./keyboard-reveal";
import "./record-row.css";

/**
 * A filter or saved-view strip that never pushes the page sideways: the chips
 * scroll inside the strip (keyboard focus reveals a chip whole; a pointer press
 * never scrolls), and "Clear all" carries the active count and wraps beneath
 * the chips instead of crushing them.
 */
export function ChipStrip({
  label,
  children,
  clear,
  wrapFrom,
  className,
  railClassName,
}: {
  /** Names the chip group for assistive tech. */
  label?: string;
  children: ReactNode;
  /** Shown only while `count` is above zero. */
  clear?: { count: number; onClear: () => void; label?: string };
  /** From this breakpoint the chips wrap onto more lines instead of scrolling. */
  wrapFrom?: "sm" | "md";
  className?: string;
  railClassName?: string;
}) {
  const rail = useRef<HTMLDivElement>(null);
  useKeyboardReveal(rail);
  const showClear = Boolean(clear && clear.count > 0);
  return (
    <div className={cn("chip-strip", className)} data-chip-strip="">
      <div
        ref={rail}
        role={label ? "group" : undefined}
        aria-label={label}
        data-wrap-from={wrapFrom}
        className={cn("chip-strip-rail", railClassName)}
      >
        {children}
      </div>
      {showClear && clear ? <ClearFiltersButton {...clear} /> : null}
    </div>
  );
}

/** "Clear all" with the number of active filters beside it. */
export function ClearFiltersButton({
  count,
  onClear,
  label = "Clear all",
  className,
}: {
  count: number;
  onClear: () => void;
  label?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={cn("chip-strip-clear", className)}
      onClick={onClear}
    >
      <RotateCcw aria-hidden="true" className="size-4" />
      <span>{label}</span>{" "}
      <span className="chip-strip-count">{count}</span>{" "}
      <span className="sr-only">active</span>
    </button>
  );
}
