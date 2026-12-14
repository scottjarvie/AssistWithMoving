"use client";

import { useState } from "react";
import { useQuery } from "convex/react";
import {
  AlertTriangle,
  Boxes,
  CheckSquare,
  Lock,
  PackageOpen,
  Search,
  Unlock,
} from "lucide-react";

import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { StepPager } from "@/components/step-pager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  formatBoxWeightSource,
  formatBoxWeightValue,
  isMissingBoxWeight,
} from "@/lib/box-weight";
import {
  splitBulkAssignmentSelection,
  summarizeLoadLocks,
} from "@/lib/load-locks";
import { cn } from "@/lib/utils";
import type {
  BoxRecord,
  BoxReport,
  EstimateReport,
  PlannerFilter,
} from "@/components/load-planner-types";

const plannerFilters: { key: PlannerFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "unassigned", label: "Unassigned" },
  { key: "warnings", label: "Warnings" },
  { key: "fragile", label: "Fragile" },
  { key: "highValue", label: "High value" },
  { key: "firstNight", label: "First night" },
  { key: "notPacked", label: "Not packed" },
];

export function BoardControls({
  search,
  filter,
  filteredBoxCount,
  onSearchChange,
  onFilterChange,
  onSelectVisible,
}: {
  search: string;
  filter: PlannerFilter;
  filteredBoxCount: number;
  onSearchChange: (value: string) => void;
  onFilterChange: (value: PlannerFilter) => void;
  onSelectVisible: () => void;
}) {
  return (
    <div className="space-y-3">
      <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2 top-2.5 size-4 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            className="pl-8"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search box codes, rooms, labels, or contents"
          />
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={onSelectVisible}
          disabled={!filteredBoxCount}
        >
          <CheckSquare aria-hidden="true" />
          Select visible
        </Button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {plannerFilters.map((option) => (
          <Button
            key={option.key}
            type="button"
            size="sm"
            variant={filter === option.key ? "default" : "outline"}
            onClick={() => onFilterChange(option.key)}
          >
            {option.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

export function BulkAssignmentPanel({
  assigning,
  includeLockedInBulk,
  overrideReason,
  resourcesWithZones,
  selectedBoxIds,
  selectedBulkSplit,
  selectedTargetZones,
  targetResourceId,
  targetZoneId,
  visibleSelectedCount,
  onAssign,
  onClearSelection,
  onIncludeLockedChange,
  onOverrideReasonChange,
  onResourceChange,
  onUnassign,
  onZoneChange,
}: {
  assigning: boolean;
  includeLockedInBulk: boolean;
  overrideReason: string;
  resourcesWithZones: NonNullable<
    ReturnType<
      typeof useQuery<typeof api.transportResources.listForMoveWithZones>
    >
  >;
  selectedBoxIds: Id<"boxes">[];
  selectedBulkSplit: ReturnType<typeof splitBulkAssignmentSelection>;
  selectedTargetZones: Doc<"transportZones">[];
  targetResourceId: string;
  targetZoneId: string;
  visibleSelectedCount: number;
  onAssign: () => void;
  onClearSelection: () => void;
  onIncludeLockedChange: (value: boolean) => void;
  onOverrideReasonChange: (value: string) => void;
  onResourceChange: (value: string) => void;
  onUnassign: () => void;
  onZoneChange: (value: string) => void;
}) {
  return (
    <div className="border-t border-border pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium">Bulk assignment</p>
          <p className="text-xs text-muted-foreground">
            {visibleSelectedCount} selected in the current view
            {selectedBulkSplit.skippedLockedBoxIds.length &&
            !includeLockedInBulk
              ? `, ${selectedBulkSplit.skippedLockedBoxIds.length} locked will be skipped`
              : ""}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={!selectedBoxIds.length || assigning}
          onClick={onClearSelection}
        >
          Clear
        </Button>
      </div>
      <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(240px,320px)]">
        <div className="grid gap-2">
          <select
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            value={targetResourceId}
            aria-label="Bulk assignment resource"
            onChange={(event) => onResourceChange(event.target.value)}
          >
            <option value="">Choose resource</option>
            {resourcesWithZones.map(({ resource }) => (
              <option key={resource._id} value={resource._id}>
                {resource.name}
              </option>
            ))}
          </select>
          <select
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            value={targetZoneId}
            aria-label="Bulk assignment zone"
            disabled={!targetResourceId}
            onChange={(event) => onZoneChange(event.target.value)}
          >
            <option value="">Any zone</option>
            {selectedTargetZones.map((zone) => (
              <option key={zone._id} value={zone._id}>
                {zone.name}
              </option>
            ))}
          </select>
          <Textarea
            value={overrideReason}
            onChange={(event) => onOverrideReasonChange(event.target.value)}
            placeholder="Override reason when warnings are expected"
            aria-label="Assignment override reason"
          />
          <label className="flex min-h-11 items-center gap-2 rounded-md border border-input bg-background px-2 text-sm">
            <input
              type="checkbox"
              className="size-3.5 accent-primary"
              checked={includeLockedInBulk}
              onChange={(event) => onIncludeLockedChange(event.target.checked)}
            />
            Include locked boxes deliberately
          </label>
        </div>
        <div className="rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">
          <p className="font-medium text-foreground">Assignment workflow</p>
          <p className="mt-1">
            Select boxes on the Board tab, then assign or clear them here.
            Locked boxes are skipped unless deliberately included.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Button
              type="button"
              size="sm"
              disabled={
                !selectedBulkSplit.assignableBoxIds.length ||
                !targetResourceId ||
                assigning
              }
              onClick={onAssign}
            >
              Assign
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!selectedBulkSplit.assignableBoxIds.length || assigning}
              onClick={onUnassign}
            >
              Unassign
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Pages inside one lane or panel of the board, which has no address of its own. */
function useStepPages<T>(rows: readonly T[], pageSize: number) {
  const [asked, setAsked] = useState(0);
  const last = Math.max(0, Math.ceil(rows.length / pageSize) - 1);
  const page = Math.min(asked, last);
  const start = page * pageSize;
  const shown = rows.slice(start, start + pageSize);
  return {
    shown,
    pager: (noun: string) => (
      <StepPager
        noun={noun}
        steps={["Previous", "Next"]}
        position={`${start + 1}–${start + shown.length} of ${rows.length}`}
        hasNewer={page > 0}
        hasOlder={page < last}
        onNewer={() => setAsked(page - 1)}
        onOlder={() => setAsked(page + 1)}
      />
    ),
  };
}

export function UnboxedItemsPanel({
  unboxedItems,
}: {
  unboxedItems: Doc<"items">[];
}) {
  const { shown, pager } = useStepPages(unboxedItems, 12);
  return (
    <div className="border-t border-border pt-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium">Loose item queue</p>
          <p className="mt-1 text-xs text-muted-foreground">
            These active items are not inside a box. They can move as their own
            unit, or you can pack them into a box later.
          </p>
        </div>
        <PackageOpen className="size-4 text-primary" aria-hidden="true" />
      </div>
      {unboxedItems.length ? (
        <div className="mt-3 space-y-3">
          <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {shown.map((item) => (
              <div
                key={item._id}
                className="border-b border-border py-2 text-sm"
              >
                <div className="font-medium">{item.name}</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  <Badge variant="outline">{item.room ?? "room unset"}</Badge>
                  <Badge variant="outline">{item.status}</Badge>
                  {item.highValue ? (
                    <Badge variant="secondary">high value</Badge>
                  ) : null}
                  {item.requiresPersonalTransport ? (
                    <Badge variant="secondary">personal</Badge>
                  ) : null}
                  {item.planningDefaultKeys.includes("firstNight") ? (
                    <Badge variant="secondary">first night</Badge>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
          {pager("loose items")}
        </div>
      ) : (
        <div className="mt-3 py-3 text-sm text-muted-foreground">
          No active unboxed items in the current move.
        </div>
      )}
    </div>
  );
}

export function ResourcePanel({
  resource,
  zones,
  boxes,
  selectedBoxIds,
  reportByBoxId,
  resourceReport,
  onToggleBox,
  onToggleLock,
  lockSavingBoxIds,
  onAssign,
}: {
  resource: Doc<"transportResources">;
  zones: Doc<"transportZones">[];
  boxes: BoxRecord[];
  selectedBoxIds: Id<"boxes">[];
  reportByBoxId: Map<Id<"boxes">, BoxReport>;
  resourceReport?: EstimateReport["resourceReports"][number];
  onToggleBox: (boxId: Id<"boxes">) => void;
  onToggleLock: (record: BoxRecord) => void;
  lockSavingBoxIds: Id<"boxes">[];
  onAssign: (boxIds: Id<"boxes">[], zoneId?: Id<"transportZones">) => void;
}) {
  const loadLockSummary = summarizeLoadLocks(boxes);

  return (
    <div className="rounded-md border border-border">
      <div className="border-b border-border p-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-medium">{resource.name}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {resource.type}
            </p>
          </div>
          <div className="flex flex-wrap justify-end gap-1">
            <Badge variant="outline">{boxes.length} boxes</Badge>
            {resourceReport?.assignedLooseItemCount ? (
              <Badge variant="outline">
                {resourceReport.assignedLooseItemCount} loose
              </Badge>
            ) : null}
            <Badge variant="secondary">
              {loadLockSummary.lockedAssignedCount} locked
            </Badge>
          </div>
        </div>
        <div className="mt-3 grid gap-2 text-xs">
          <CapacityLine
            label="Weight"
            value={resourceReport?.estimatedWeightLb ?? 0}
            max={resourceReport?.maxWeightLb}
            percent={resourceReport?.weightPercent}
            unit="lb"
          />
          <CapacityLine
            label="Volume"
            value={resourceReport?.estimatedVolumeCuFt ?? 0}
            max={resourceReport?.maxVolumeCuFt}
            percent={resourceReport?.volumePercent}
            unit="cu ft"
          />
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">Locked assignments</span>
            <span>
              {loadLockSummary.lockedAssignedCount} / {boxes.length} boxes
            </span>
          </div>
        </div>
      </div>
      <DropSection
        title="Any zone"
        boxes={boxes.filter((record) => !record.box.assignedZoneId)}
        selectedBoxIds={selectedBoxIds}
        reportByBoxId={reportByBoxId}
        onToggleBox={onToggleBox}
        onToggleLock={onToggleLock}
        lockSavingBoxIds={lockSavingBoxIds}
        onDropBox={(boxId) => onAssign([boxId])}
      />
      {zones.map((zone) => (
        <DropSection
          key={zone._id}
          title={zone.name}
          subtitle={zone.description}
          boxes={boxes.filter(
            (record) => record.box.assignedZoneId === zone._id,
          )}
          selectedBoxIds={selectedBoxIds}
          reportByBoxId={reportByBoxId}
          onToggleBox={onToggleBox}
          onToggleLock={onToggleLock}
          lockSavingBoxIds={lockSavingBoxIds}
          onDropBox={(boxId) => onAssign([boxId], zone._id)}
        />
      ))}
    </div>
  );
}

export function AssignmentPanel({
  title,
  subtitle,
  boxes,
  selectedBoxIds,
  reportByBoxId,
  onToggleBox,
  onToggleLock,
  lockSavingBoxIds,
  onDropBox,
}: {
  title: string;
  subtitle?: string;
  boxes: BoxRecord[];
  selectedBoxIds: Id<"boxes">[];
  reportByBoxId: Map<Id<"boxes">, BoxReport>;
  onToggleBox: (boxId: Id<"boxes">) => void;
  onToggleLock: (record: BoxRecord) => void;
  lockSavingBoxIds: Id<"boxes">[];
  onDropBox: (boxId: Id<"boxes">) => void;
}) {
  const loadLockSummary = summarizeLoadLocks(boxes);

  return (
    <div className="rounded-md border border-border">
      <div className="border-b border-border p-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-medium">{title}</p>
            {subtitle ? (
              <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>
            ) : null}
          </div>
          <div className="flex flex-wrap justify-end gap-1">
            <Badge variant="outline">{boxes.length}</Badge>
            {loadLockSummary.lockedCount ? (
              <Badge variant="secondary">
                {loadLockSummary.lockedCount} locked
              </Badge>
            ) : null}
          </div>
        </div>
      </div>
      <DropSection
        title="Queue"
        boxes={boxes}
        selectedBoxIds={selectedBoxIds}
        reportByBoxId={reportByBoxId}
        onToggleBox={onToggleBox}
        onToggleLock={onToggleLock}
        lockSavingBoxIds={lockSavingBoxIds}
        onDropBox={onDropBox}
      />
    </div>
  );
}

function DropSection({
  title,
  subtitle,
  boxes,
  selectedBoxIds,
  reportByBoxId,
  onToggleBox,
  onToggleLock,
  lockSavingBoxIds,
  onDropBox,
}: {
  title: string;
  subtitle?: string;
  boxes: BoxRecord[];
  selectedBoxIds: Id<"boxes">[];
  reportByBoxId: Map<Id<"boxes">, BoxReport>;
  onToggleBox: (boxId: Id<"boxes">) => void;
  onToggleLock: (record: BoxRecord) => void;
  lockSavingBoxIds: Id<"boxes">[];
  onDropBox: (boxId: Id<"boxes">) => void;
}) {
  const { shown, pager } = useStepPages(boxes, 25);
  return (
    <div
      className="min-h-28 border-b border-border p-3 last:border-b-0"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        const boxId = event.dataTransfer.getData("text/plain");
        if (boxId) {
          onDropBox(boxId as Id<"boxes">);
        }
      }}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-medium text-muted-foreground">
            {title}
          </p>
          {subtitle ? (
            <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>
        <Badge variant="secondary">{boxes.length}</Badge>
      </div>
      <div className="space-y-2">
        {shown.map((record) => (
          <BoxTile
            key={record.box._id}
            record={record}
            selected={selectedBoxIds.includes(record.box._id)}
            report={reportByBoxId.get(record.box._id)}
            onToggle={() => onToggleBox(record.box._id)}
            onToggleLock={() => onToggleLock(record)}
            lockSaving={lockSavingBoxIds.includes(record.box._id)}
          />
        ))}
        {pager(`boxes in ${title}`)}
        {!boxes.length ? (
          <div className="py-3 text-xs text-muted-foreground">
            Drop a box here or assign selected boxes with the bulk controls.
          </div>
        ) : null}
      </div>
    </div>
  );
}

function BoxTile({
  record,
  selected,
  report,
  onToggle,
  onToggleLock,
  lockSaving,
}: {
  record: BoxRecord;
  selected: boolean;
  report?: BoxReport;
  onToggle: () => void;
  onToggleLock: () => void;
  lockSaving: boolean;
}) {
  const { box, itemCount } = record;
  const warningCount =
    (box.assignmentWarnings?.length ?? 0) +
    (box.assignmentHardBlocks?.length ?? 0) +
    (report?.warnings.length ?? 0);
  const weightSummary = report?.weightSummary ?? record.weightSummary;

  return (
    <div
      className={cn(
        "rounded-md bg-muted/40 p-2 text-sm",
        selected && "bg-primary/10 ring-1 ring-primary",
      )}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", box._id);
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <label className="flex min-h-11 min-w-11 items-start gap-2">
          <input
            type="checkbox"
            className="mt-1 size-3.5 accent-primary"
            checked={selected}
            aria-label={`Select ${box.code}`}
            onChange={onToggle}
          />
          <span className="min-w-0">
            <span className="block truncate font-medium">{box.code}</span>
            <span className="mt-0.5 block truncate text-xs text-muted-foreground">
              {box.label ?? box.room ?? "Unlabeled"}
            </span>
          </span>
        </label>
        <div className="flex shrink-0 items-center gap-1">
          {warningCount ? (
            <AlertTriangle className="size-4 text-destructive" />
          ) : null}
          <Button
            type="button"
            size="icon-xs"
            variant={box.assignmentLocked ? "secondary" : "outline"}
            aria-label={`${box.assignmentLocked ? "Unlock" : "Lock"} assignment for ${box.code}`}
            title={`${box.assignmentLocked ? "Unlock" : "Lock"} assignment for ${box.code}`}
            disabled={lockSaving}
            onClick={(event) => {
              event.stopPropagation();
              onToggleLock();
            }}
          >
            {box.assignmentLocked ? (
              <Unlock aria-hidden="true" />
            ) : (
              <Lock aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        <Badge variant="outline">{box.status}</Badge>
        <Badge variant="outline">
          <Boxes aria-hidden="true" />
          {itemCount}
        </Badge>
        <Badge
          variant={isMissingBoxWeight(weightSummary) ? "secondary" : "outline"}
        >
          {formatBoxWeightValue(weightSummary)}
        </Badge>
        <Badge variant="outline">{formatBoxWeightSource(weightSummary)}</Badge>
        {box.assignmentLocked ? (
          <Badge variant="secondary">locked</Badge>
        ) : null}
      </div>
      {warningCount ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {report?.warnings.map((warning) => (
            <Badge key={warning} variant="outline">
              {warning}
            </Badge>
          ))}
          {box.assignmentWarnings?.map((warning) => (
            <Badge key={warning} variant="secondary">
              {warning}
            </Badge>
          ))}
          {box.assignmentHardBlocks?.map((block) => (
            <Badge key={block} variant="destructive">
              {block}
            </Badge>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function CapacityLine({
  label,
  value,
  max,
  percent,
  unit,
}: {
  label: string;
  value: number;
  max?: number;
  percent?: number;
  unit: string;
}) {
  const overCapacity = typeof percent === "number" && percent > 100;
  return (
    <div>
      <div className="flex justify-between gap-2">
        <span className="text-muted-foreground">{label}</span>
        <span>
          {formatNumber(value)}
          {max ? ` / ${formatNumber(max)}` : ""} {unit}
        </span>
      </div>
      {typeof percent === "number" ? (
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className={cn(
              "h-full",
              overCapacity ? "bg-destructive" : "bg-primary",
            )}
            style={{ width: `${Math.min(percent, 100)}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}

function formatNumber(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toLocaleString(undefined, { maximumFractionDigits: 1 })
    : "0";
}
