"use client";

// The default "Movable units" task: summary totals, readiness gap filters, the
// filtered and paged unit list, and mixed-unit bulk assignment. The rough-unit
// paste intake is a separate chunk that loads only when someone opens it.

import { useMemo, useState } from "react";
import { CheckSquare, Search } from "lucide-react";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import {
  MovableUnitFollowUpQueue,
  MovableUnitMeasurementRoute,
} from "@/components/load-planner-follow-ups";
import { MetricPill } from "@/components/load-planner-metric-pill";
import {
  MovableUnitMobileList,
  MovableUnitRow,
} from "@/components/load-planner-movable-unit-rows";
import { RoughMovableUnitIntakeLauncher } from "@/components/load-planner-rough-intake-launcher";
import {
  formatKnownVolume,
  formatKnownWeight,
  movableUnitMatchesFilter,
  type BoxRecord,
  type MovableUnitAssignmentInput,
  type MovableUnitBulkAssignmentInput,
  type MovableUnitFilter,
  type MovableUnitMeasurementPatch,
  type ResourcesWithZones,
} from "@/components/load-planner-types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { summarizeMovableUnitReadiness } from "@/lib/movable-unit-followups";
import type { MovableUnit, summarizeMovableUnits } from "@/lib/movable-units";
import { useMediaQuery } from "@/lib/use-media-query";

const movableUnitsPageSize = 100;

export function MovableUnitsPanel({
  existingBoxes,
  filter,
  householdId,
  loading,
  moveId,
  savingMeasurementUnitIds,
  resourcesWithZones,
  savingUnitIds,
  search,
  summary,
  units,
  onAssignUnit,
  onAssignUnits,
  onFilterChange,
  onCreated,
  onSearchChange,
  onUpdateMeasurements,
  roughIntakeOpen,
  onOpenRoughIntake,
}: {
  existingBoxes: readonly BoxRecord[] | undefined;
  filter: MovableUnitFilter;
  householdId: Id<"households"> | null;
  loading: boolean;
  moveId: Id<"moves"> | null;
  savingMeasurementUnitIds: string[];
  resourcesWithZones: ResourcesWithZones;
  savingUnitIds: string[];
  search: string;
  summary: ReturnType<typeof summarizeMovableUnits>;
  units: MovableUnit[];
  onAssignUnit: (input: MovableUnitAssignmentInput) => void;
  onAssignUnits: (input: MovableUnitBulkAssignmentInput) => Promise<boolean>;
  onUpdateMeasurements: (input: MovableUnitMeasurementPatch) => void;
  onFilterChange: (value: MovableUnitFilter) => void;
  onCreated: (message: string) => void;
  onSearchChange: (value: string) => void;
  roughIntakeOpen: boolean;
  onOpenRoughIntake: () => void;
}) {
  const usesDesktopUnitTable = useMediaQuery("(min-width: 768px)");
  const readiness = summarizeMovableUnitReadiness(units);
  const [selectedUnitIds, setSelectedUnitIds] = useState<string[]>([]);
  const [bulkResourceId, setBulkResourceId] = useState("");
  const [bulkZoneId, setBulkZoneId] = useState("");
  const [bulkOverrideReason, setBulkOverrideReason] = useState("");
  const [bulkIncludeLocked, setBulkIncludeLocked] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const normalizedSearch = search.trim().toLowerCase();
  const filteredUnits = useMemo(
    () =>
      units.filter((unit) =>
        movableUnitMatchesFilter(unit, filter, normalizedSearch),
      ),
    [units, filter, normalizedSearch],
  );
  const pageCount = Math.max(
    1,
    Math.ceil(filteredUnits.length / movableUnitsPageSize),
  );
  const currentPageIndex = Math.min(pageIndex, pageCount - 1);
  const pageStartIndex = currentPageIndex * movableUnitsPageSize;
  const displayedUnits = filteredUnits.slice(
    pageStartIndex,
    pageStartIndex + movableUnitsPageSize,
  );
  const selectedUnits = filteredUnits.filter((unit) =>
    selectedUnitIds.includes(unit.id),
  );
  const visibleSelectedCount = displayedUnits.filter((unit) =>
    selectedUnitIds.includes(unit.id),
  ).length;
  const selectedLockedCount = selectedUnits.filter(
    (unit) => unit.assignmentLocked,
  ).length;
  const pageSelected =
    displayedUnits.length > 0 &&
    displayedUnits.every((unit) => selectedUnitIds.includes(unit.id));
  const selectedBulkZones = bulkResourceId
    ? (resourcesWithZones.find(
        ({ resource }) => String(resource._id) === bulkResourceId,
      )?.zones ?? [])
    : [];

  function toggleUnitSelection(unitId: string) {
    setSelectedUnitIds((current) =>
      current.includes(unitId)
        ? current.filter((id) => id !== unitId)
        : [...current, unitId],
    );
  }

  function selectDisplayedUnits() {
    // Additive, matching the row checkboxes: hand-picked units on other
    // pages stay selected when the user adds the current page.
    setSelectedUnitIds((current) => {
      const merged = new Set(current);
      for (const unit of displayedUnits) {
        merged.add(unit.id);
      }
      return [...merged];
    });
  }

  function selectAllMatchingUnits() {
    setSelectedUnitIds(filteredUnits.map((unit) => unit.id));
  }

  // A selection must never outlive the filter that produced it: bulk assign
  // operates on selected units, so when the filter or search narrows, ids
  // that no longer match are pruned. Units that still match stay selected.
  // (selectedUnits above is also derived from filteredUnits, not units, so a
  // stale id could never hand a non-matching unit to the bulk mutation.)
  function pruneSelectionFor(filterValue: MovableUnitFilter, searchValue: string) {
    const nextSearch = searchValue.trim().toLowerCase();
    setSelectedUnitIds((current) => {
      if (!current.length) return current;
      const eligible = new Set(
        units
          .filter((unit) =>
            movableUnitMatchesFilter(unit, filterValue, nextSearch),
          )
          .map((unit) => unit.id),
      );
      const next = current.filter((id) => eligible.has(id));
      return next.length === current.length ? current : next;
    });
  }

  function handleFilterChange(value: MovableUnitFilter) {
    setPageIndex(0);
    pruneSelectionFor(value, search);
    onFilterChange(value);
  }

  function handleSearchChange(value: string) {
    setPageIndex(0);
    pruneSelectionFor(filter, value);
    onSearchChange(value);
  }

  return (
    <div className="space-y-3 rounded-md border border-border p-3">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
        <div>
          <p className="text-sm font-medium">Movable units table</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Boxes and loose large items are counted as loadable units before
            every box needs a full itemized manifest.
          </p>
        </div>
        <div
          className="grid grid-cols-2 gap-2 sm:grid-cols-5 xl:grid-cols-10"
          role="group"
          aria-label="Movable unit summary"
        >
          <MetricPill label="Units" value={summary.total} />
          <MetricPill
            label="Known weight"
            value={formatKnownWeight(summary.knownWeightLb)}
          />
          <MetricPill
            label="Known volume"
            value={formatKnownVolume(summary.knownVolumeCuFt)}
          />
          <MetricPill label="Boxes" value={summary.boxes} />
          <MetricPill label="Loose" value={summary.looseItems} />
          <MetricPill label="Assigned" value={summary.assigned} />
          <MetricPill label="Need load" value={summary.unassigned} />
          <MetricPill label="No weight" value={summary.missingWeight} />
          <MetricPill label="No size" value={summary.missingDimensions} />
          <MetricPill label="No volume" value={summary.missingVolume} />
        </div>
      </div>

      <div className="grid gap-2 rounded-md border border-border bg-background/65 p-3 md:grid-cols-[minmax(0,1fr)_auto]">
        <div>
          <p className="text-sm font-medium">Readiness scan</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Click a gap to narrow the table to units that still need a weight,
            dimensions, volume, or load assignment.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <GapFilterButton
            active={filter === "missingWeight"}
            count={summary.missingWeight}
            label="Need weight"
            onClick={() => handleFilterChange("missingWeight")}
          />
          <GapFilterButton
            active={filter === "missingDimensions"}
            count={summary.missingDimensions}
            label="Need dimensions"
            onClick={() => handleFilterChange("missingDimensions")}
          />
          <GapFilterButton
            active={filter === "missingVolume"}
            count={summary.missingVolume}
            label="Need volume"
            onClick={() => handleFilterChange("missingVolume")}
          />
          <GapFilterButton
            active={filter === "unassigned"}
            count={summary.unassigned}
            label="Need load"
            onClick={() => handleFilterChange("unassigned")}
          />
          <GapFilterButton
            active={filter === "ready"}
            count={readiness.ready}
            label="Ready"
            onClick={() => handleFilterChange("ready")}
          />
        </div>
      </div>

      <MovableUnitMeasurementRoute
          householdId={householdId}
          moveId={moveId}
          units={units}
          onFilterChange={handleFilterChange}
          onSearchChange={handleSearchChange}
        />

      <MovableUnitFollowUpQueue
        householdId={householdId}
        moveId={moveId}
        units={units}
        onFilterChange={handleFilterChange}
      />

      <RoughMovableUnitIntakeLauncher
        open={roughIntakeOpen}
        onOpen={onOpenRoughIntake}
        existingBoxes={existingBoxes}
        existingLooseUnits={units.filter((unit) => unit.kind === "looseItem")}
        householdId={householdId}
        moveId={moveId}
        onCreated={onCreated}
        resourcesWithZones={resourcesWithZones}
      />

      <MovableUnitBulkAssignmentPanel
        includeLocked={bulkIncludeLocked}
        overrideReason={bulkOverrideReason}
        resourcesWithZones={resourcesWithZones}
        selectedCount={selectedUnits.length}
        selectedLockedCount={selectedLockedCount}
        selectedTargetZones={selectedBulkZones}
        targetResourceId={bulkResourceId}
        targetZoneId={bulkZoneId}
        pageSelected={pageSelected}
        visibleCount={displayedUnits.length}
        visibleSelectedCount={visibleSelectedCount}
        matchingCount={filteredUnits.length}
        onAssign={async () => {
          // Clear the selection on success so the panel visibly resolves —
          // the selection collapsing is itself the confirmation (matches the
          // Board bulk panel). The toast reinforces it.
          const ok = await onAssignUnits({
            units: selectedUnits,
            resourceId: bulkResourceId,
            zoneId: bulkZoneId || undefined,
            overrideReason: bulkOverrideReason,
            includeLocked: bulkIncludeLocked,
          });
          if (ok) {
            setSelectedUnitIds([]);
          }
        }}
        onClearSelection={() => setSelectedUnitIds([])}
        onIncludeLockedChange={setBulkIncludeLocked}
        onOverrideReasonChange={setBulkOverrideReason}
        onResourceChange={(resourceId) => {
          setBulkResourceId(resourceId);
          setBulkZoneId("");
        }}
        onSelectVisible={selectDisplayedUnits}
        onSelectAllMatching={selectAllMatchingUnits}
        onUnassign={async () => {
          const ok = await onAssignUnits({
            units: selectedUnits,
            resourceId: null,
            includeLocked: bulkIncludeLocked,
          });
          if (ok) {
            setSelectedUnitIds([]);
          }
        }}
        onZoneChange={setBulkZoneId}
      />

      <div className="grid gap-2 lg:grid-cols-[minmax(0,1fr)_auto]">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2 top-2.5 size-4 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            className="pl-8"
            value={search}
            onChange={(event) => handleSearchChange(event.target.value)}
            placeholder="Search movable units, rooms, status, or follow-ups"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[
            ["all", "All"],
            ["box", "Boxes"],
            ["looseItem", "Loose items"],
            ["missing", "Any gaps"],
            ["missingWeight", "Need weight"],
            ["missingDimensions", "Need dimensions"],
            ["missingVolume", "Need volume"],
            ["unassigned", "Need load"],
            ["ready", "Ready"],
          ].map(([value, label]) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={filter === value ? "default" : "outline"}
              onClick={() => handleFilterChange(value as MovableUnitFilter)}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-72 rounded-md" />
      ) : filteredUnits.length ? (
        <>
          {usesDesktopUnitTable === undefined ? (
            <Skeleton
              className="h-72 rounded-md"
              role="status"
              aria-label="Loading movable units layout"
            />
          ) : usesDesktopUnitTable ? (
            <div className="overflow-x-auto rounded-md border border-border">
              <table
                className="w-full text-left text-sm [overflow-wrap:anywhere]"
                aria-label="Movable units"
              >
                <thead className="bg-muted/35 text-xs text-muted-foreground">
                  <tr>
                    <th className="w-14 px-3 py-2 font-medium">Use</th>
                    <th className="px-3 py-2 font-medium">Unit</th>
                    <th className="px-3 py-2 font-medium">Location</th>
                    <th className="px-3 py-2 font-medium">Weight</th>
                    <th className="px-3 py-2 font-medium">Size / volume</th>
                    <th className="px-3 py-2 font-medium">Load</th>
                    <th className="px-3 py-2 font-medium">Follow-up</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedUnits.map((unit) => (
                    <MovableUnitRow
                      key={unit.id}
                      householdId={householdId}
                      moveId={moveId}
                      selected={selectedUnitIds.includes(unit.id)}
                      unit={unit}
                      resourcesWithZones={resourcesWithZones}
                      saving={savingUnitIds.includes(unit.id)}
                      savingMeasurements={savingMeasurementUnitIds.includes(
                        unit.id,
                      )}
                      onAssignUnit={onAssignUnit}
                      onToggleSelected={() => toggleUnitSelection(unit.id)}
                      onUpdateMeasurements={onUpdateMeasurements}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <MovableUnitMobileList
              householdId={householdId}
              moveId={moveId}
              resourcesWithZones={resourcesWithZones}
              savingMeasurementUnitIds={savingMeasurementUnitIds}
              savingUnitIds={savingUnitIds}
              selectedUnitIds={selectedUnitIds}
              onToggleSelected={toggleUnitSelection}
              units={displayedUnits}
              onAssignUnit={onAssignUnit}
              onUpdateMeasurements={onUpdateMeasurements}
            />
          )}
          {filteredUnits.length > movableUnitsPageSize ? (
            <MovableUnitsPager
              currentPageIndex={currentPageIndex}
              pageCount={pageCount}
              pageSize={movableUnitsPageSize}
              totalCount={filteredUnits.length}
              visibleCount={displayedUnits.length}
              onPageChange={setPageIndex}
            />
          ) : null}
        </>
      ) : (
        <div className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
          <p>No movable units match this filter.</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="mt-3"
            onClick={() => {
              handleFilterChange("all");
              handleSearchChange("");
            }}
          >
            Clear filter
          </Button>
        </div>
      )}
    </div>
  );
}

function MovableUnitsPager({
  currentPageIndex,
  pageCount,
  pageSize,
  totalCount,
  visibleCount,
  onPageChange,
}: {
  currentPageIndex: number;
  pageCount: number;
  pageSize: number;
  totalCount: number;
  visibleCount: number;
  onPageChange: (pageIndex: number) => void;
}) {
  const firstVisible = currentPageIndex * pageSize + 1;
  const lastVisible = firstVisible + visibleCount - 1;

  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground">
      <span>
        Showing {firstVisible}–{lastVisible} of {totalCount}
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={currentPageIndex === 0}
        onClick={() => onPageChange(Math.max(0, currentPageIndex - 1))}
      >
        Previous
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={currentPageIndex >= pageCount - 1}
        onClick={() =>
          onPageChange(Math.min(pageCount - 1, currentPageIndex + 1))
        }
      >
        Next
      </Button>
    </div>
  );
}

function MovableUnitBulkAssignmentPanel({
  includeLocked,
  matchingCount,
  overrideReason,
  pageSelected,
  resourcesWithZones,
  selectedCount,
  selectedLockedCount,
  selectedTargetZones,
  targetResourceId,
  targetZoneId,
  visibleCount,
  visibleSelectedCount,
  onAssign,
  onClearSelection,
  onIncludeLockedChange,
  onOverrideReasonChange,
  onResourceChange,
  onSelectAllMatching,
  onSelectVisible,
  onUnassign,
  onZoneChange,
}: {
  includeLocked: boolean;
  matchingCount: number;
  overrideReason: string;
  pageSelected: boolean;
  resourcesWithZones: ResourcesWithZones;
  selectedCount: number;
  selectedLockedCount: number;
  selectedTargetZones: Doc<"transportZones">[];
  targetResourceId: string;
  targetZoneId: string;
  visibleCount: number;
  visibleSelectedCount: number;
  onAssign: () => void;
  onClearSelection: () => void;
  onIncludeLockedChange: (value: boolean) => void;
  onOverrideReasonChange: (value: string) => void;
  onResourceChange: (value: string) => void;
  onSelectAllMatching: () => void;
  onSelectVisible: () => void;
  onUnassign: () => void;
  onZoneChange: (value: string) => void;
}) {
  const allMatchingSelected =
    matchingCount > visibleCount && selectedCount >= matchingCount;
  const showSelectAllMatching =
    pageSelected &&
    matchingCount > visibleCount &&
    visibleCount > 0 &&
    !allMatchingSelected;

  return (
    <div className="rounded-md border border-border bg-background/65 p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium">Mixed-unit bulk assignment</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Select visible boxes and loose large items, then assign them to the
            same truck, trailer, storage area, or zone in one pass.
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {selectedCount} selected total, {visibleSelectedCount} selected in
            this view
            {selectedLockedCount && !includeLocked
              ? `, ${selectedLockedCount} locked will be skipped`
              : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onSelectVisible}
          >
            <CheckSquare aria-hidden="true" />
            Select visible
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!selectedCount}
            onClick={onClearSelection}
          >
            Clear
          </Button>
        </div>
      </div>
      {showSelectAllMatching ? (
        <p className="mt-3 text-xs text-muted-foreground">
          All {visibleCount} on this page selected -{" "}
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto px-0 text-xs"
            onClick={onSelectAllMatching}
          >
            Select all {matchingCount} matching
          </Button>
        </p>
      ) : null}
      {allMatchingSelected ? (
        <p className="mt-3 text-xs text-muted-foreground">
          All {matchingCount} matching selected -{" "}
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto px-0 text-xs"
            onClick={onClearSelection}
          >
            Clear selection
          </Button>
        </p>
      ) : null}
      <div className="mt-3 grid gap-2 lg:grid-cols-[minmax(0,1fr)_auto]">
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(180px,1fr)]">
          <select
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            value={targetResourceId}
            aria-label="Mixed-unit bulk assignment resource"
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
            aria-label="Mixed-unit bulk assignment zone"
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
          <label className="flex min-h-9 items-center gap-2 rounded-md border border-input bg-background px-2 text-sm">
            <input
              type="checkbox"
              className="size-3.5 accent-primary"
              checked={includeLocked}
              onChange={(event) => onIncludeLockedChange(event.target.checked)}
            />
            Include locked units
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!selectedCount || !targetResourceId}
            onClick={onAssign}
          >
            Assign selected
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!selectedCount}
            onClick={onUnassign}
          >
            Unassign selected
          </Button>
        </div>
      </div>
      <Input
        value={overrideReason}
        className="mt-2 h-9 text-sm"
        aria-label="Mixed-unit bulk assignment override reason"
        placeholder="Override reason if capacity or restriction warnings are expected"
        onChange={(event) => onOverrideReasonChange(event.target.value)}
      />
    </div>
  );
}

function GapFilterButton({
  active,
  count,
  label,
  onClick,
}: {
  active: boolean;
  count: number;
  label: string;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant={active ? "default" : "outline"}
      aria-label={`${label} ${count}`}
      onClick={onClick}
    >
      <span>{label}</span>
      <Badge
        variant={active ? "secondary" : "outline"}
        className="ml-1 font-mono"
      >
        {count}
      </Badge>
    </Button>
  );
}
