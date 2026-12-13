"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * Newer / older steps for a list that has no address of its own: history
 * inside a sheet or a disclosure, or one the server only hands out by cursor.
 * Lists that are the page use `UrlPager`.
 */
export function StepPager({
  noun,
  position,
  hasNewer,
  hasOlder,
  onNewer,
  onOlder,
  steps = ["Newer", "Older"],
}: {
  /** "activity", "connections": completes "Newer …" and "Older …". */
  noun: string;
  /** What shows now: "26–50 of 61" or "Page 2". */
  position: string;
  hasNewer: boolean;
  hasOlder: boolean;
  onNewer: () => void;
  onOlder: () => void;
  /** The two words for lists that are not ordered by date. */
  steps?: readonly [string, string];
}) {
  if (!hasNewer && !hasOlder) return null;
  return (
    <div className="flex items-center gap-2 text-sm text-muted-foreground">
      <Button
        type="button"
        variant="outline"
        size="icon-touch"
        aria-label={`${steps[0]} ${noun}`}
        title={`${steps[0]} ${noun}`}
        disabled={!hasNewer}
        onClick={onNewer}
      >
        <ChevronLeft aria-hidden="true" />
      </Button>
      <span className="tabular-nums" role="status">
        {position}
      </span>
      <Button
        type="button"
        variant="outline"
        size="icon-touch"
        aria-label={`${steps[1]} ${noun}`}
        title={`${steps[1]} ${noun}`}
        disabled={!hasOlder}
        onClick={onOlder}
      >
        <ChevronRight aria-hidden="true" />
      </Button>
    </div>
  );
}
