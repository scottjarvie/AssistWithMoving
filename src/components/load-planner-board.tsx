"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import { useHashTab } from "./use-hash-tab";
import { resetUrlPage } from "./url-state";
import { Skeleton } from "./ui/skeleton";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  BulkAssignmentPanel,
  LoadPlannerZoneBoard,
  UnboxedItemsPanel,
} from "@/components/load-planner-lazy-views";
import { useUrlState } from "@/components/url-state";
import { MovableUnitsPanel } from "@/components/load-planner-movable-units";
import {
  matchesPlannerFilter,
  type MovableUnitFilter,
  type PlannerFilter,
} from "@/components/load-planner-types";
import { MoveWorkspaceTabList } from "@/components/move-workspace-tab-list";
import { useLoadPlannerWrites } from "@/components/use-load-planner-writes";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { buildLoadPlanPacketPath } from "@/lib/load-plan-packet";
import { splitBulkAssignmentSelection } from "@/lib/load-locks";
import { buildMovableUnits, summarizeMovableUnits } from "@/lib/movable-units";

// Kept for existing importers; the types now live in load-planner-types.
export type {
  BoxRecord,
  BoxReport,
  EstimateReport,
  PlannerFilter,
} from "@/components/load-planner-types";

const loadPlannerTasks = [
  { value: "units", label: "List" },
  { value: "board", label: "Board" },
  { value: "resources", label: "Trucks" },
];

const hashes = {
  "#add-transport-resource": "resources",
  "#capacity-posture": "resources",
  "#transport-resource-presets": "resources",
  "#transport-resources": "resources",
} as const;

type LoadPlannerBoardProps = {
  trucks?: React.ReactNode;
  householdId: Id<"households"> | null;
  moveId: Id<"moves"> | null;
};

// Keyed by household and move so switching either one resets every piece of
// board state, including an open rough-unit draft and its retry rows, instead
// of carrying it over to (and saving it under) the next move.
export function LoadPlannerBoard({
  householdId,
  moveId,
  trucks,
}: LoadPlannerBoardProps) {
  return (
    <LoadPlannerBoardForMove
      trucks={trucks}
      key={`${householdId ?? ""}:${moveId ?? ""}`}
      householdId={householdId}
      moveId={moveId}
    />
  );
}

function LoadPlannerBoardForMove({
  trucks,
  householdId,
  moveId,
}: LoadPlannerBoardProps) {
  const boxes = useQuery(
    api.boxes.listForMove,
    householdId && moveId ? { householdId, moveId } : "skip",
  );
  const items = useQuery(
    api.items.listForMoveWithSignals,
    householdId && moveId ? { householdId, moveId } : "skip",
  );
  const resourcesWithZones = useQuery(
    api.transportResources.listForMoveWithZones,
    householdId && moveId ? { householdId, moveId } : "skip",
  );
  const report = useQuery(
    api.estimates.reportForMove,
    householdId && moveId ? { householdId, moveId } : "skip",
  );

  const [search, setSearch] = useUrlState<string>("boxes", "");
  const [filter, setFilter] = useUrlState<PlannerFilter>("show", "all");
  const [selectedBoxIds, setSelectedBoxIds] = useState<Id<"boxes">[]>([]);
  const [targetResourceId, setTargetResourceId] = useState("");
  const [targetZoneId, setTargetZoneId] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [includeLockedInBulk, setIncludeLockedInBulk] = useState(false);
  const [activePlannerTask, setActivePlannerTask] = useHashTab<string>(
    "units",
    hashes,
  );
  const [unitSearch, setUnitSearch] = useUrlState<string>("q", "");
  const [unitKindFilter, setUnitKindFilter] = useUrlState<MovableUnitFilter>(
    "kind",
    "all",
  );
  // Once the rough-unit intake is opened, the Movable units panel stays mounted
  // (hidden) on other tabs so a pasted draft, edited rows, partial-save retry
  // rows and any in-flight save survive a tab switch.
  const [roughIntakeOpen, setRoughIntakeOpen] = useState(false);

  const writes = useLoadPlannerWrites({
    householdId,
    moveId,
    boxes,
    overrideReason,
    onBoxesAssigned: (assignedBoxIds) =>
      setSelectedBoxIds((current) =>
        current.filter((boxId) => !assignedBoxIds.includes(boxId)),
      ),
  });

  const reportByBoxId = useMemo(
    () =>
      new Map(
        report?.boxReports.map((boxReport) => [boxReport.boxId, boxReport]) ??
          [],
      ),
    [report],
  );
  const reportByResourceId = useMemo(
    () =>
      new Map(
        report?.resourceReports.map((resourceReport) => [
          resourceReport.resourceId,
          resourceReport,
        ]) ?? [],
      ),
    [report],
  );
  const zoneOptions = useMemo(
    () =>
      resourcesWithZones?.find(
        ({ resource }) => resource._id === targetResourceId,
      )?.zones ?? [],
    [resourcesWithZones, targetResourceId],
  );
  const boxedItemIds = useMemo(() => {
    const ids = new Set<string>();
    for (const record of boxes ?? []) {
      for (const entry of record.contents) {
        if (entry) {
          ids.add(entry.item._id);
        }
      }
    }
    return ids;
  }, [boxes]);
  const allUnboxedItems = useMemo(
    () =>
      (items ?? []).filter(
        (item) => item.status !== "archived" && !boxedItemIds.has(item._id),
      ),
    [boxedItemIds, items],
  );
  const resourceNamesById = useMemo(
    () =>
      new Map(
        resourcesWithZones?.map(({ resource }) => [
          String(resource._id),
          resource.name,
        ]) ?? [],
      ),
    [resourcesWithZones],
  );
  const zoneNamesById = useMemo(
    () =>
      new Map(
        resourcesWithZones?.flatMap(({ zones }) =>
          zones.map((zone) => [String(zone._id), zone.name] as const),
        ) ?? [],
      ),
    [resourcesWithZones],
  );
  const movableUnits = useMemo(
    () =>
      buildMovableUnits({
        boxes: boxes ?? [],
        looseItems: allUnboxedItems,
        resourceNamesById,
        zoneNamesById,
      }),
    [allUnboxedItems, boxes, resourceNamesById, zoneNamesById],
  );
  const movableUnitSummary = useMemo(
    () => summarizeMovableUnits(movableUnits),
    [movableUnits],
  );

  const filteredBoxes = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    return (boxes ?? []).filter((record) => {
      if (
        !matchesPlannerFilter(record, reportByBoxId.get(record.box._id), filter)
      ) {
        return false;
      }
      if (!normalizedSearch) {
        return true;
      }

      const haystack = [
        record.box.code,
        record.box.label,
        record.box.room,
        record.box.destinationRoom,
        ...record.contents
          .map((entry) => entry?.item.name)
          .filter((value): value is string => typeof value === "string"),
      ];
      return haystack.some((value) =>
        value?.toLowerCase().includes(normalizedSearch),
      );
    });
  }, [boxes, filter, reportByBoxId, search]);

  const selectedTargetZones = targetResourceId ? zoneOptions : [];
  const visibleSelectedCount = selectedBoxIds.filter((boxId) =>
    filteredBoxes.some((record) => record.box._id === boxId),
  ).length;
  const selectedBulkSplit = useMemo(
    () =>
      splitBulkAssignmentSelection(boxes ?? [], selectedBoxIds, {
        includeLocked: includeLockedInBulk,
      }),
    [boxes, includeLockedInBulk, selectedBoxIds],
  );

  function toggleBox(boxId: Id<"boxes">) {
    setSelectedBoxIds((current) =>
      current.includes(boxId)
        ? current.filter((id) => id !== boxId)
        : [...current, boxId],
    );
  }

  function selectVisibleBoxes() {
    setSelectedBoxIds(
      filteredBoxes.slice(0, 100).map((record) => record.box._id),
    );
  }

  const loading =
    boxes === undefined ||
    resourcesWithZones === undefined ||
    report === undefined ||
    items === undefined;
  return (
    <section id="load-plan">
      <Tabs
        value={activePlannerTask}
        onValueChange={(value) => {
          resetUrlPage();
          setActivePlannerTask(value);
        }}
        className="gap-2"
      >
        <MoveWorkspaceTabList
          tabs={loadPlannerTasks}
          activeValue={activePlannerTask}
          ariaLabel="Load planner tasks"
        />
        {writes.message ? (
          <p
            className="rounded-md border border-border p-3 text-sm text-muted-foreground"
            role="status"
            aria-live="polite"
          >
            {writes.message}
          </p>
        ) : null}

        {loading && activePlannerTask !== "resources" && (
          <Skeleton
            className="h-64"
            role="status"
            aria-label="Loading load plan"
          />
        )}
        <TabsContent
          value="units"
          forceMount={roughIntakeOpen || undefined}
          hidden={loading || activePlannerTask !== "units"}
        >
          {(!loading || roughIntakeOpen) && (
            <>
              <MovableUnitsPanel
                existingBoxes={boxes}
                filter={unitKindFilter}
                householdId={householdId}
                loading={loading}
                moveId={moveId}
                search={unitSearch}
                summary={movableUnitSummary}
                units={movableUnits}
                onFilterChange={setUnitKindFilter}
                onAssignUnit={(input) => void writes.assignMovableUnit(input)}
                onAssignUnits={(input) => writes.assignMovableUnits(input)}
                onCreated={writes.setMessage}
                onSearchChange={setUnitSearch}
                roughIntakeOpen={roughIntakeOpen}
                onOpenRoughIntake={() => setRoughIntakeOpen(true)}
                onUpdateMeasurements={(input) =>
                  void writes.updateMovableUnitMeasurements(input)
                }
                resourcesWithZones={resourcesWithZones ?? []}
                savingMeasurementUnitIds={writes.unitMeasurementSavingIds}
                savingUnitIds={writes.unitAssignmentSavingIds}
              />
              {unitKindFilter === "looseItem" && !loading && (
                <UnboxedItemsPanel
                  unboxedItems={allUnboxedItems.filter(
                    (item) =>
                      !unitSearch.trim() ||
                      [item.name, item.room, item.status].some((value) =>
                        value
                          ?.toLowerCase()
                          .includes(unitSearch.trim().toLowerCase()),
                      ),
                  )}
                />
              )}
            </>
          )}
        </TabsContent>

        <TabsContent value="board" className="space-y-4">
          {!loading && (
            <>
              {selectedBoxIds.length > 0 && (
                <BulkAssignmentPanel
                  assigning={writes.assigning}
                  includeLockedInBulk={includeLockedInBulk}
                  overrideReason={overrideReason}
                  resourcesWithZones={resourcesWithZones ?? []}
                  selectedBoxIds={selectedBoxIds}
                  selectedBulkSplit={selectedBulkSplit}
                  selectedTargetZones={selectedTargetZones}
                  targetResourceId={targetResourceId}
                  targetZoneId={targetZoneId}
                  visibleSelectedCount={visibleSelectedCount}
                  onAssign={() =>
                    void writes.assignBoxes(
                      selectedBoxIds,
                      targetResourceId as Id<"transportResources">,
                      targetZoneId
                        ? (targetZoneId as Id<"transportZones">)
                        : undefined,
                      { includeLocked: includeLockedInBulk },
                    )
                  }
                  onClearSelection={() => setSelectedBoxIds([])}
                  onIncludeLockedChange={setIncludeLockedInBulk}
                  onOverrideReasonChange={setOverrideReason}
                  onResourceChange={(resourceId) => {
                    setTargetResourceId(resourceId);
                    setTargetZoneId("");
                  }}
                  onUnassign={() =>
                    void writes.assignBoxes(selectedBoxIds, null, undefined, {
                      includeLocked: includeLockedInBulk,
                    })
                  }
                  onZoneChange={setTargetZoneId}
                />
              )}
              <LoadPlannerZoneBoard
                filter={filter}
                filteredBoxes={filteredBoxes}
                loading={loading}
                lockSavingBoxIds={writes.lockSavingBoxIds}
                reportByBoxId={reportByBoxId}
                reportByResourceId={reportByResourceId}
                resourcesWithZones={resourcesWithZones}
                search={search}
                selectedBoxIds={selectedBoxIds}
                onAssign={(boxIds, resourceId, zoneId) =>
                  void writes.assignBoxes(boxIds, resourceId, zoneId)
                }
                onFilterChange={setFilter}
                onSearchChange={setSearch}
                onSelectVisible={selectVisibleBoxes}
                onToggleBox={toggleBox}
                onToggleLock={(record) =>
                  void writes.toggleAssignmentLock(record)
                }
              />
            </>
          )}
        </TabsContent>
        <TabsContent value="resources">{trucks}</TabsContent>
      </Tabs>
      {householdId && moveId && (
        <nav
          aria-label="Load plan links"
          className="flex flex-wrap gap-x-4 text-sm text-primary [&_a]:flex [&_a]:min-h-11 [&_a]:items-center [&_a]:underline"
        >
          <Link href={`/app/moves/${moveId}/ai-review#ai-planning-suggestions`}>
            AI proposals
          </Link>
          <Link
            href={buildLoadPlanPacketPath({
              householdId,
              moveId,
              mode: "crew",
            })}
          >
            Crew packet
          </Link>
          <Link
            href={buildLoadPlanPacketPath({
              householdId,
              moveId,
              mode: "owner",
            })}
          >
            Owner packet
          </Link>
        </nav>
      )}
    </section>
  );
}
