"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { ClipboardPaste } from "lucide-react";

import type { RoughMovableUnitIntakeProps } from "@/components/load-planner-types";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

// Lazy seam: the bulk/assistant-assisted paste intake (parser, preview table,
// handoff builder and save batch) is absent from default planning, so it is
// split into its own chunk and only fetched once the person opens it.
const RoughMovableUnitIntake = dynamic(
  () => import("@/components/load-planner-rough-intake"),
  { loading: RoughMovableUnitIntakeFallback },
);

function RoughMovableUnitIntakeFallback() {
  return (
    <Skeleton
      className="h-40 rounded-md"
      role="status"
      aria-label="Loading rough unit intake"
    />
  );
}

function preloadRoughMovableUnitIntake() {
  void import("@/components/load-planner-rough-intake");
}

export function RoughMovableUnitIntakeLauncher(props: RoughMovableUnitIntakeProps) {
  const [open, setOpen] = useState(false);

  if (open) {
    return <RoughMovableUnitIntake {...props} />;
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
          onClick={() => setOpen(true)}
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
