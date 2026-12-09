"use client";

import { useCallback, useMemo, useState } from "react";
import {
  Check,
  Eye,
  ImageOff,
  RotateCcw,
  RotateCw,
  X,
} from "lucide-react";

import type { Id } from "../../../convex/_generated/dataModel";
import { PhotoUploadControl } from "@/components/photo-upload-control";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { normalizeDegrees } from "@/lib/plan-geometry/studio";
import { formatLengthInches } from "@/lib/plan-geometry/units";
import {
  placementFootprintFromDimensions,
  type PlacementDimensions,
} from "@/lib/plan-placements";
import { planTemplates } from "@/lib/plan-templates";
import type { ApplyPlanOpsResult, PlanOp } from "@/lib/plan-ops";
import type { ProposalPreview } from "@/lib/plan-proposals";
import type {
  MoveBoxRow,
  MoveItem,
  PlacementTraySource,
  PlanAgentBatch,
  PlanLevel,
  PlanPlacement,
  PlanProposal,
  PlannedItem,
  UnderlayCalibration,
  UnderlayPhoto,
} from "./plan-workspace-page";

export function ProposalReviewPanel({
  proposals,
  reviewedProposals,
  loading,
  activeProposal,
  preview,
  selectedOpIndexes,
  busy,
  onProposalChange,
  onSelectedOpIndexesChange,
  onApplySelected,
  onApplyAll,
  onReject,
}: {
  proposals: PlanProposal[];
  reviewedProposals: PlanProposal[];
  loading: boolean;
  activeProposal: PlanProposal | null;
  preview: ProposalPreview | null;
  selectedOpIndexes: number[];
  busy: "apply" | "reject" | null;
  onProposalChange: (proposalId: string) => void;
  onSelectedOpIndexesChange: (indexes: number[]) => void;
  onApplySelected: () => void;
  onApplyAll: () => void;
  onReject: () => void;
}) {
  const acceptableIndexes =
    preview?.ops
      .filter((entry) => entry.status === "acceptable")
      .map((entry) => entry.index) ?? [];
  const selected = new Set(selectedOpIndexes);
  const selectedAcceptableCount = acceptableIndexes.filter((index) =>
    selected.has(index),
  ).length;
  const staleCount =
    preview?.ops.filter((entry) => entry.status === "stale").length ?? 0;

  function toggleOp(index: number, checked: boolean) {
    onSelectedOpIndexesChange(
      checked
        ? Array.from(new Set([...selectedOpIndexes, index])).sort((a, b) => a - b)
        : selectedProposalOpIndexesWithout(selectedOpIndexes, index),
    );
  }

  return (
    <section className="rounded-md border border-border p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Eye className="size-4" aria-hidden="true" />
            Agent proposals
          </h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {loading
              ? "Loading suggestions..."
              : proposals.length
                ? `${proposals.length} pending`
                : "No pending suggestions"}
          </p>
        </div>
        {proposals.length ? <Badge variant="secondary">{proposals.length}</Badge> : null}
      </div>

      {proposals.length > 1 ? (
        <div className="mt-3 grid gap-2">
          {proposals.map((proposal) => (
            <Button
              key={proposal.proposalId}
              variant={
                activeProposal?.proposalId === proposal.proposalId
                  ? "secondary"
                  : "outline"
              }
              size="sm"
              className="justify-start"
              onClick={() => onProposalChange(proposal.proposalId)}
            >
              <span className="truncate">
                {proposal.agentLabel ?? "Layout agent"}
              </span>
              <Badge className="ml-auto" variant="outline">
                {proposal.ops.length}
              </Badge>
            </Button>
          ))}
        </div>
      ) : null}

      {activeProposal && preview ? (
        <div className="mt-4 space-y-3">
          <div>
            <div className="text-xs font-semibold">
              {activeProposal.agentLabel ?? "Layout agent"}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {formatProposalTime(activeProposal.createdAt)}
            </div>
            {activeProposal.reasoning ? (
              <p className="mt-2 line-clamp-4 text-xs leading-5 text-muted-foreground">
                {activeProposal.reasoning}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              size="xs"
              variant="outline"
              onClick={() => onSelectedOpIndexesChange(acceptableIndexes)}
              disabled={!acceptableIndexes.length || busy !== null}
            >
              Select all
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => onSelectedOpIndexesChange([])}
              disabled={!selectedOpIndexes.length || busy !== null}
            >
              Clear
            </Button>
            {staleCount ? (
              <Badge variant="destructive">{staleCount} stale</Badge>
            ) : null}
          </div>

          <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
            {preview.ops.map((entry) => {
              const isStale = entry.status === "stale";
              return (
                <label
                  key={`${activeProposal.proposalId}-${entry.index}`}
                  className={
                    isStale
                      ? "block rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs"
                      : "block rounded-md border border-border bg-background p-2 text-xs"
                  }
                >
                  <span className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-3.5 accent-primary"
                      checked={selected.has(entry.index)}
                      disabled={isStale || busy !== null}
                      onChange={(event) =>
                        toggleOp(entry.index, event.currentTarget.checked)
                      }
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium leading-4">
                        {entry.label}
                      </span>
                      {entry.staleReason ? (
                        <span className="mt-1 block leading-4 text-destructive">
                          {entry.staleReason}
                        </span>
                      ) : null}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Button
              size="sm"
              onClick={onApplySelected}
              disabled={!selectedAcceptableCount || busy !== null}
            >
              <Check className="size-4" aria-hidden="true" />
              {busy === "apply" ? "Applying..." : `Apply ${selectedAcceptableCount}`}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={onApplyAll}
              disabled={!acceptableIndexes.length || busy !== null}
            >
              Apply all
            </Button>
            <Button
              className="col-span-2"
              size="sm"
              variant="destructive"
              onClick={onReject}
              disabled={busy !== null}
            >
              <X className="size-4" aria-hidden="true" />
              {busy === "reject" ? "Rejecting..." : "Reject proposal"}
            </Button>
          </div>
        </div>
      ) : null}

      {reviewedProposals.length ? (
        <details className="mt-4 rounded-md border border-border bg-muted/30 p-2">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold">
            <span>Reviewed history</span>
            <Badge variant="outline">{reviewedProposals.length}</Badge>
          </summary>
          <div className="mt-3 space-y-2">
            {reviewedProposals.slice(0, 6).map((proposal) => (
              <div
                key={proposal.proposalId}
                className="rounded-md border border-border bg-background p-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold">
                      {proposal.agentLabel ?? "Layout agent"}
                    </div>
                    <div className="mt-1 text-[11px] text-muted-foreground">
                      {proposal.ops.length} ops /{" "}
                      {formatProposalTime(proposal.reviewedAt ?? proposal.updatedAt)}
                    </div>
                  </div>
                  <Badge variant={proposal.status === "rejected" ? "destructive" : "secondary"}>
                    {proposalStatusLabel(proposal)}
                  </Badge>
                </div>
                {proposal.status !== "rejected" ? (
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    {proposal.appliedOpIndexes?.length ?? 0} applied
                  </div>
                ) : null}
                {proposal.reasoning ? (
                  <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-muted-foreground">
                    {proposal.reasoning}
                  </p>
                ) : null}
              </div>
            ))}
            {reviewedProposals.length > 6 ? (
              <p className="text-[11px] text-muted-foreground">
                Showing latest 6 reviewed proposals.
              </p>
            ) : null}
          </div>
        </details>
      ) : null}
    </section>
  );
}

function selectedProposalOpIndexesWithout(indexes: number[], index: number) {
  return indexes.filter((value) => value !== index);
}

function proposalStatusLabel(proposal: PlanProposal) {
  switch (proposal.status) {
    case "applied":
      return "Applied";
    case "partiallyApplied":
      return "Partially applied";
    case "rejected":
      return "Rejected";
    default:
      return "Pending";
  }
}

export function AgentBatchHistoryPanel({
  batches,
  loading,
  revertingBatchId,
  onRevert,
}: {
  batches: PlanAgentBatch[];
  loading: boolean;
  revertingBatchId: string | null;
  onRevert: (batchId: string) => void;
}) {
  return (
    <section className="rounded-md border border-border p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <RotateCw className="size-4" aria-hidden="true" />
            Recent agent changes
          </h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {loading
              ? "Loading activity..."
              : batches.length
                ? `${batches.length} direct batches`
                : "No direct agent changes"}
          </p>
        </div>
      </div>
      {batches.length ? (
        <div className="mt-3 space-y-2">
          {batches.map((batch) => (
            <div
              key={batch.batchId}
              className="rounded-md border border-border bg-background p-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold">
                    {batch.agentLabel ?? "API agent"}
                  </div>
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    {batch.opCount} ops / {formatProposalTime(batch.updatedAt)}
                  </div>
                  <div className="mt-1 truncate text-[11px] text-muted-foreground">
                    {shortBatchId(batch.batchId)}
                  </div>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => onRevert(batch.batchId)}
                  disabled={revertingBatchId !== null}
                >
                  {revertingBatchId === batch.batchId ? "Reverting..." : "Revert"}
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function formatProposalTime(createdAt: number) {
  return new Date(createdAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function shortBatchId(batchId: string) {
  return batchId.length > 28 ? `${batchId.slice(0, 25)}...` : batchId;
}

export function UnderlayPanel({
  householdId,
  moveId,
  level,
  underlayPhoto,
  calibration,
  moving,
  onCalibrationChange,
  onMovingChange,
  onApplyOps,
}: {
  householdId: Id<"households">;
  moveId: Id<"moves">;
  level: PlanLevel | undefined;
  underlayPhoto: UnderlayPhoto | undefined;
  calibration: UnderlayCalibration | null;
  moving: boolean;
  onCalibrationChange: (calibration: UnderlayCalibration | null) => void;
  onMovingChange: (moving: boolean) => void;
  onApplyOps: (ops: PlanOp[]) => Promise<ApplyPlanOpsResult>;
}) {
  const underlay = level?.underlay;
  const calibrating = Boolean(
    level && calibration?.levelId === level._id && underlay,
  );

  function updateUnderlay(
    patch: Partial<NonNullable<PlanLevel["underlay"]>>,
  ) {
    if (!level || !underlay) {
      return;
    }
    void onApplyOps([
      {
        type: "setLevelUnderlay",
        levelId: level._id,
        underlay: {
          ...underlay,
          ...patch,
        },
      },
    ]);
  }

  return (
    <div className="rounded-md border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Blueprint underlay</h3>
        {underlay ? <Badge variant="outline">journaled</Badge> : null}
      </div>
      {level ? (
        <div className="mt-3 grid gap-3">
          <PhotoUploadControl
            householdId={householdId}
            moveId={moveId}
            label="Upload blueprint"
            photoType="blueprint"
            privacyLevel="private"
            visibilityScope="moveCollaborators"
            onUploaded={({ photoId, width, height }) => {
              onMovingChange(false);
              void onApplyOps([
                {
                  type: "setLevelUnderlay",
                  levelId: level._id,
                  underlay: {
                    photoId,
                    opacity: 0.3,
                    originX: 0,
                    originY: 0,
                    scaleInPerPx: 120 / Math.max(width ?? 0, height ?? 0, 1),
                    rotationDeg: 0,
                  },
                },
              ]).then(() =>
                onCalibrationChange({ levelId: level._id, points: [] }),
              );
            }}
          />
          {underlay ? (
            <div className="grid gap-2 text-xs">
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">
                  {underlayPhoto?.caption ?? "Active blueprint"}
                </span>
                <div className="flex gap-1">
                  <Button
                    size="xs"
                    variant={calibrating ? "secondary" : "outline"}
                    onClick={() => {
                      onMovingChange(false);
                      onCalibrationChange(
                        calibrating ? null : { levelId: level._id, points: [] },
                      );
                    }}
                  >
                    {calibrating ? "Calibrating" : "Calibrate"}
                  </Button>
                  <Button
                    size="xs"
                    variant={moving ? "secondary" : "outline"}
                    onClick={() => {
                      onCalibrationChange(null);
                      onMovingChange(!moving);
                    }}
                  >
                    {moving ? "Moving" : "Move"}
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      onCalibrationChange(null);
                      onMovingChange(false);
                      void onApplyOps([
                        {
                          type: "setLevelUnderlay",
                          levelId: level._id,
                        },
                      ]);
                    }}
                  >
                    Remove
                  </Button>
                </div>
              </div>
              {calibrating ? (
                <div className="rounded-md bg-secondary px-2 py-1 text-secondary-foreground">
                  {calibration?.points.length === 1
                    ? "Pick the second point."
                    : "Pick two known-distance points."}
                </div>
              ) : null}
              {moving ? (
                <div className="rounded-md bg-secondary px-2 py-1 text-secondary-foreground">
                  Drag on the canvas, then release to save one underlay move.
                </div>
              ) : null}
              <label className="grid gap-1">
                <span className="text-muted-foreground">Opacity</span>
                <input
                  type="range"
                  min="0.1"
                  max="1"
                  step="0.05"
                  defaultValue={underlay.opacity}
                  onPointerUp={(event) =>
                    updateUnderlay({ opacity: Number(event.currentTarget.value) })
                  }
                  onKeyUp={(event) =>
                    updateUnderlay({ opacity: Number(event.currentTarget.value) })
                  }
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  type="number"
                  aria-label="Underlay X origin"
                  defaultValue={underlay.originX}
                  onBlur={(event) =>
                    updateUnderlay({ originX: Number(event.currentTarget.value) })
                  }
                />
                <Input
                  type="number"
                  aria-label="Underlay Y origin"
                  defaultValue={underlay.originY}
                  onBlur={(event) =>
                    updateUnderlay({ originY: Number(event.currentTarget.value) })
                  }
                />
                <Input
                  type="number"
                  step="0.001"
                  aria-label="Underlay inches per pixel"
                  defaultValue={underlay.scaleInPerPx}
                  onBlur={(event) =>
                    updateUnderlay({
                      scaleInPerPx: Number(event.currentTarget.value),
                    })
                  }
                />
                <div className="grid grid-cols-[1fr_auto_auto] gap-1">
                  <Input
                    type="number"
                    aria-label="Underlay rotation"
                    defaultValue={underlay.rotationDeg}
                    onBlur={(event) =>
                      updateUnderlay({
                        rotationDeg: Number(event.currentTarget.value),
                      })
                    }
                  />
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="outline"
                    aria-label="Rotate underlay left 90 degrees"
                    title="Rotate underlay left 90 degrees"
                    onClick={() =>
                      updateUnderlay({
                        rotationDeg: normalizeDegrees(underlay.rotationDeg - 90),
                      })
                    }
                  >
                    <RotateCcw className="size-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="outline"
                    aria-label="Rotate underlay right 90 degrees"
                    title="Rotate underlay right 90 degrees"
                    onClick={() =>
                      updateUnderlay({
                        rotationDeg: normalizeDegrees(underlay.rotationDeg + 90),
                      })
                    }
                  >
                    <RotateCw className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs leading-5 text-muted-foreground">
              Upload a blueprint, sketch, or listing floor plan for this level.
              It will render under the drawing layer for tracing.
            </p>
          )}
        </div>
      ) : (
        <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
          <ImageOff className="size-4" aria-hidden="true" />
          No active level.
        </div>
      )}
    </div>
  );
}

export function TemplatePlacementPanel({
  level,
  placements,
  items,
  boxes,
  plannedItems,
  placingSource,
  onBeginPlacement,
  onCancelPlacement,
}: {
  level: PlanLevel | undefined;
  placements: PlanPlacement[];
  items: MoveItem[];
  boxes: MoveBoxRow[];
  plannedItems: PlannedItem[];
  placingSource: PlacementTraySource | null;
  onBeginPlacement: (source: PlacementTraySource) => void;
  onCancelPlacement: () => void;
}) {
  const [activeTab, setActiveTab] =
    useState<"templates" | "items" | "planned" | "boxes">("templates");
  const [query, setQuery] = useState("");
  const [placedFilter, setPlacedFilter] = useState<"all" | "unplaced" | "placed">(
    "all",
  );
  const [roomFilter, setRoomFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const placedItemIds = useMemo(
    () =>
      new Set(
        placements
          .map((placement) => placement.itemId)
          .filter((id): id is Id<"items"> => Boolean(id)),
      ),
    [placements],
  );
  const placedBoxIds = useMemo(
    () =>
      new Set(
        placements
          .map((placement) => placement.boxId)
          .filter((id): id is Id<"boxes"> => Boolean(id)),
      ),
    [placements],
  );
  const placedPlannedItemIds = useMemo(
    () =>
      new Set(
        placements
          .map((placement) => placement.plannedItemId)
          .filter((id): id is Id<"plannedItems"> => Boolean(id)),
      ),
    [placements],
  );
  const sources = useMemo(() => {
    if (activeTab === "items") {
      return items.map(itemTraySource);
    }
    if (activeTab === "planned") {
      return plannedItems.map(plannedItemTraySource);
    }
    if (activeTab === "boxes") {
      return boxes.map(boxTraySource);
    }
    return planTemplates.map(templateTraySource);
  }, [activeTab, boxes, items, plannedItems]);
  const sourcePlaced = useCallback(
    (source: PlacementTraySource) => {
      if (source.kind === "template") {
        return false;
      }
      if (source.kind === "item") {
        return placedItemIds.has(source.itemId);
      }
      if (source.kind === "planned") {
        return placedPlannedItemIds.has(source.plannedItemId);
      }
      return placedBoxIds.has(source.boxId);
    },
    [placedBoxIds, placedItemIds, placedPlannedItemIds],
  );
  const visibleSources = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return sources.filter((source) => {
      if (
        normalized &&
        !`${source.label} ${source.meta}`.toLowerCase().includes(normalized)
      ) {
        return false;
      }
      if (roomFilter !== "all" && source.room !== roomFilter) {
        return false;
      }
      if (categoryFilter !== "all" && source.category !== categoryFilter) {
        return false;
      }
      if (placedFilter === "placed" && !sourcePlaced(source)) {
        return false;
      }
      if (placedFilter === "unplaced" && sourcePlaced(source)) {
        return false;
      }
      return true;
    });
  }, [categoryFilter, placedFilter, query, roomFilter, sourcePlaced, sources]);
  const roomOptions = useMemo(
    () =>
      Array.from(
        new Set(sources.map((source) => source.room).filter(Boolean)),
      ).sort(),
    [sources],
  );
  const categoryOptions = useMemo(
    () =>
      Array.from(new Set(sources.map((source) => source.category))).sort(),
    [sources],
  );

  return (
    <div className="rounded-md border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Place</h3>
        <Badge variant="outline">{visibleSources.length}</Badge>
      </div>
      <div className="mt-3 grid grid-cols-4 gap-1">
        {(["templates", "items", "planned", "boxes"] as const).map((tab) => (
          <Button
            key={tab}
            size="xs"
            variant={activeTab === tab ? "secondary" : "outline"}
            onClick={() => setActiveTab(tab)}
          >
            {tab}
          </Button>
        ))}
      </div>
      <Input
        className="mt-2 h-8"
        aria-label="Filter placement tray"
        placeholder="Filter"
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
      />
      <div className="mt-2 grid grid-cols-2 gap-2">
        <select
          className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          aria-label="Filter placement tray by placed state"
          value={placedFilter}
          onChange={(event) =>
            setPlacedFilter(event.currentTarget.value as typeof placedFilter)
          }
        >
          <option value="all">All states</option>
          <option value="unplaced">Unplaced</option>
          <option value="placed">Placed</option>
        </select>
        <select
          className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          aria-label="Filter placement tray by category"
          value={categoryFilter}
          onChange={(event) => setCategoryFilter(event.currentTarget.value)}
        >
          <option value="all">All categories</option>
          {categoryOptions.map((category) => (
            <option key={category} value={category}>
              {category}
            </option>
          ))}
        </select>
        <select
          className="col-span-2 h-8 rounded-md border border-input bg-background px-2 text-xs"
          aria-label="Filter placement tray by room"
          value={roomFilter}
          onChange={(event) => setRoomFilter(event.currentTarget.value)}
        >
          <option value="all">All rooms</option>
          {roomOptions.map((room) => (
            <option key={room} value={room}>
              {room}
            </option>
          ))}
        </select>
      </div>
      {placingSource ? (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-md bg-secondary px-2 py-1 text-xs text-secondary-foreground">
          <span className="truncate">Drop {placingSource.label}</span>
          <Button size="xs" variant="ghost" onClick={onCancelPlacement}>
            Cancel
          </Button>
        </div>
      ) : null}
      <div className="mt-3 grid max-h-64 gap-2 overflow-y-auto pr-1">
        {visibleSources.map((source) => {
          const placed = sourcePlaced(source);
          const beginPlacement = () => {
            if (!level) {
              return;
            }
            onBeginPlacement(source);
          };

          return (
            <Button
              key={source.key}
              size="sm"
              variant={
                placingSource?.key === source.key || placed
                  ? "secondary"
                  : "outline"
              }
              className="h-auto justify-start px-2 py-2 text-left"
              disabled={!level}
              onPointerDown={beginPlacement}
              onMouseDown={(event) => {
                if (event.button !== 0) {
                  return;
                }
                beginPlacement();
              }}
              onClick={beginPlacement}
            >
              <span className="grid w-full gap-1">
                <span className="flex min-w-0 items-center gap-2">
                  {placed ? (
                    <Check className="size-3.5 shrink-0" aria-hidden="true" />
                  ) : null}
                  <span className="truncate text-xs font-medium">
                    {source.label}
                  </span>
                  {!source.hasSize ? (
                    <Badge className="ml-auto shrink-0" variant="outline">
                      no size
                    </Badge>
                  ) : null}
                </span>
                <span className="truncate text-[11px] text-muted-foreground">
                  {source.meta}
                </span>
              </span>
            </Button>
          );
        })}
        {!visibleSources.length ? (
          <div className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">
            No {activeTab} match the filter.
          </div>
        ) : null}
      </div>
    </div>
  );
}

function templateTraySource(template: (typeof planTemplates)[number]): PlacementTraySource {
  return {
    kind: "template",
    key: `template:${template.key}`,
    label: template.label,
    meta: `${formatLengthInches(
      template.lengthIn,
      "imperial",
    )} x ${formatLengthInches(template.widthIn, "imperial")}`,
    category: template.category,
    hasSize: true,
    templateKey: template.key,
    dimensions: {
      lengthIn: template.lengthIn,
      widthIn: template.widthIn,
      heightIn: template.heightIn,
    },
  };
}

function itemTraySource(item: MoveItem): PlacementTraySource {
  const room = item.destinationRoom ?? item.room ?? item.category ?? "No room";
  const quantity = item.quantity > 1 ? `Qty ${item.quantity}` : item.status;
  const footprint = placementFootprintFromDimensions(item.dimensionsIn);
  return {
    kind: "item",
    key: `item:${item._id}`,
    label: item.name,
    meta: `${room} | ${quantity} | ${dimensionsSummary(item.dimensionsIn)}`,
    category: item.category ?? "uncategorized",
    room,
    hasSize: footprint.measured,
    itemId: item._id,
    dimensions: item.dimensionsIn,
  };
}

function plannedItemTraySource(item: PlannedItem): PlacementTraySource {
  const footprint = placementFootprintFromDimensions(item.dimensionsIn);
  return {
    kind: "planned",
    key: `planned:${item._id}`,
    label: item.name,
    meta: `planned | ${item.status} | ${dimensionsSummary(item.dimensionsIn)}`,
    category: item.category ?? "planned",
    hasSize: footprint.measured,
    plannedItemId: item._id,
    dimensions: item.dimensionsIn,
  };
}

function boxTraySource(row: MoveBoxRow): PlacementTraySource {
  const label = row.box.label
    ? `${row.box.code} ${row.box.label}`
    : row.box.code;
  const room = row.box.destinationRoom ?? row.box.room ?? "No room";
  const footprint = placementFootprintFromDimensions(row.box.dimensionsIn);
  return {
    kind: "box",
    key: `box:${row.box._id}`,
    label,
    meta: `${room} | ${row.itemCount} items | ${dimensionsSummary(
      row.box.dimensionsIn,
    )}`,
    category: "box",
    room,
    hasSize: footprint.measured,
    boxId: row.box._id,
    dimensions: row.box.dimensionsIn,
  };
}

function dimensionsSummary(dimensions: PlacementDimensions | undefined) {
  const footprint = placementFootprintFromDimensions(dimensions);
  if (!footprint.measured) {
    return "unknown size";
  }
  return `${formatLengthInches(
    footprint.lengthIn,
    "imperial",
  )} x ${formatLengthInches(footprint.widthIn, "imperial")}`;
}
