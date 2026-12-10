"use client";

import type { ComponentProps } from "react";
import dynamic from "next/dynamic";

import type {
  BulkAssignmentPanel as BulkAssignmentPanelView,
  UnboxedItemsPanel as UnboxedItemsPanelView,
} from "@/components/load-planner-board-panels";
import type { LoadPlannerZoneBoard as LoadPlannerZoneBoardView } from "@/components/load-planner-zone-board";
import {
  createDynamicAttempts,
  LazyChunkBoundary,
  LazyChunkFallback,
} from "@/components/lazy-chunk-retry";

// The Board, Assign and Loose items tabs are inactive on first load (Movable
// units is the default task), so their views load in separate chunks the first
// time someone opens one of those tabs. Each has a local, retryable error
// state if its chunk fails to load.

function BoardFallback() {
  return <LazyChunkFallback label="the load board" className="h-24" />;
}
function PanelFallback() {
  return <LazyChunkFallback label="this load planner task" className="h-24" />;
}

const zoneBoardAttempts = createDynamicAttempts(() =>
  dynamic(
    () =>
      import("@/components/load-planner-zone-board").then(
        (m) => m.LoadPlannerZoneBoard,
      ),
    { loading: BoardFallback },
  ),
);
const bulkAssignmentAttempts = createDynamicAttempts(() =>
  dynamic(
    () =>
      import("@/components/load-planner-board-panels").then(
        (m) => m.BulkAssignmentPanel,
      ),
    { loading: PanelFallback },
  ),
);
const unboxedItemsAttempts = createDynamicAttempts(() =>
  dynamic(
    () =>
      import("@/components/load-planner-board-panels").then(
        (m) => m.UnboxedItemsPanel,
      ),
    { loading: PanelFallback },
  ),
);

export function LoadPlannerZoneBoard(
  props: ComponentProps<typeof LoadPlannerZoneBoardView>,
) {
  return (
    <LazyChunkBoundary label="the load board">
      {(attempt) => {
        const View = zoneBoardAttempts(attempt);
        return <View {...props} />;
      }}
    </LazyChunkBoundary>
  );
}

export function BulkAssignmentPanel(
  props: ComponentProps<typeof BulkAssignmentPanelView>,
) {
  return (
    <LazyChunkBoundary label="bulk assignment">
      {(attempt) => {
        const View = bulkAssignmentAttempts(attempt);
        return <View {...props} />;
      }}
    </LazyChunkBoundary>
  );
}

export function UnboxedItemsPanel(
  props: ComponentProps<typeof UnboxedItemsPanelView>,
) {
  return (
    <LazyChunkBoundary label="loose items">
      {(attempt) => {
        const View = unboxedItemsAttempts(attempt);
        return <View {...props} />;
      }}
    </LazyChunkBoundary>
  );
}
