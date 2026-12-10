"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ClipboardPaste } from "lucide-react";

import {
  createDynamicAttempts,
  LazyChunkBoundary,
  LazyChunkFallback,
  preloadChunk,
} from "@/components/lazy-chunk-retry";
import type { RoughMovableUnitIntakeProps } from "@/components/load-planner-types";
import { Button } from "@/components/ui/button";

// Lazy seam: the bulk/assistant-assisted paste intake (parser, preview table,
// handoff builder and save batch) is absent from default planning, so it is
// split into its own chunk and only fetched once the person opens it. A failed
// load shows a local retry; each retry gets a fresh dynamic loader because
// React.lazy caches a rejected load.
function RoughMovableUnitIntakeFallback() {
  return <LazyChunkFallback label="rough unit intake" className="h-40" />;
}

const roughIntakeAttempts = createDynamicAttempts(() =>
  dynamic(() => import("@/components/load-planner-rough-intake"), {
    loading: RoughMovableUnitIntakeFallback,
  }),
);

function preloadRoughMovableUnitIntake() {
  preloadChunk(() => import("@/components/load-planner-rough-intake"));
}

export function RoughMovableUnitIntakeLauncher({
  open,
  onOpen,
  ...props
}: RoughMovableUnitIntakeProps & { open: boolean; onOpen: () => void }) {
  // Focus handoff: the trigger button disappears when the intake opens, so
  // focus moves to a stable anchor while the chunk loads, then the intake
  // moves it into its paste box once it mounts.
  const anchorRef = useRef<HTMLDivElement>(null);
  const [focusOnOpen, setFocusOnOpen] = useState(false);

  useEffect(() => {
    const anchor = anchorRef.current;
    // Child effects run first: if the intake already took focus, keep it.
    if (open && focusOnOpen && anchor && !anchor.contains(document.activeElement)) {
      anchor.focus();
    }
  }, [focusOnOpen, open]);

  if (open) {
    return (
      <div
        ref={anchorRef}
        tabIndex={-1}
        data-rough-intake-anchor=""
        role="region"
        aria-label="Rough unit intake"
        className="outline-none"
      >
        <LazyChunkBoundary label="rough unit intake">
          {(attempt) => {
            const RoughMovableUnitIntake = roughIntakeAttempts(attempt);
            return (
              <RoughMovableUnitIntake
                {...props}
                focusOnMount={focusOnOpen}
              />
            );
          }}
        </LazyChunkBoundary>
      </div>
    );
  }

  return (
    <div className="rounded-md border border-border bg-muted/15 p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-medium">
            <ClipboardPaste
              className="size-4 text-primary"
              aria-hidden="true"
            />
            Rough unit intake
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Paste boxes and large loose pieces first; add exact contents later,
            or copy the list for your assistant.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            setFocusOnOpen(true);
            onOpen();
          }}
          onFocus={preloadRoughMovableUnitIntake}
          onPointerEnter={preloadRoughMovableUnitIntake}
        >
          <ClipboardPaste aria-hidden="true" />
          Paste a rough list
        </Button>
      </div>
    </div>
  );
}
