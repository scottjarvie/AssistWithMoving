"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import { Truck } from "lucide-react";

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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { buildLoadPlanPacketPath } from "@/lib/load-plan-packet";
import {
  splitBulkAssignmentSelection,
  summarizeLoadLocks,
} from "@/lib/load-locks";
import { buildMovableUnits, summarizeMovableUnits } from "@/lib/movable-units";

// Kept for existing importers; the types now live in load-planner-types.
export type {
  BoxRecord,
  BoxReport,
  EstimateReport,
  PlannerFilter,
} from "@/components/load-planner-types";

// Board, Assign and Loose items load in their own chunks (load-planner-lazy-views),
// and the rough-unit paste intake inside Movable units is lazy too
// (load-planner-rough-intake-launcher).

type LoadPlannerTask = "units" | "board" | "assign" | "unboxed";

const loadPlannerTasks: Array<{
  value: LoadPlannerTask;
  label: string;
  description: string;
}> = [
  {
    value: "units",
    label: "Movable units",
    description:
      "Review boxes and loose large items together with missing weight and size fields visible.",
  },
  {
    value: "board",
    label: "Board",
    description:
      "Scan truck and zone assignments with warnings and capacity visible.",
  },
  {
    value: "assign",
    label: "Assign",
    description: "Bulk-assign selected boxes after choosing them on the board.",
  },
  {
    value: "unboxed",
    label: "Loose items",
    description:
      "Find active loose inventory that can move as-is or be packed into boxes later.",
  },
];

function formatLoadPlannerTaskCount(task: LoadPlannerTask, count: number) {
  if (task === "units") {
    return `${count} ${count === 1 ? "unit" : "units"}`;
  }
  if (task === "assign") {
    return `${count} selected`;
  }
  if (task === "unboxed") {
    return `${count} ${count === 1 ? "item" : "items"}`;
  }
  return `${count} ${count === 1 ? "box" : "boxes"}`;
}

type LoadPlannerBoardProps = {
  householdId: Id<"households"> | null;
  moveId: Id<"moves"> | null;
};

// Keyed by household and move so switching either one resets every piece of
// board state, including an open rough-unit draft and its retry rows, instead
// of carrying it over to (and saving it under) the next move.
export function LoadPlannerBoard({ householdId, moveId }: LoadPlannerBoardProps) {
  return (
    <LoadPlannerBoardForMove
      key={`${householdId ?? ""}:${moveId ?? ""}`}
      householdId={householdId}
      moveId={moveId}
    />
  );
}

function LoadPlannerBoardForMove({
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
  const [activePlannerTask, setActivePlannerTask] =
    useState<LoadPlannerTask>("units");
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
  const loadLockSummary = useMemo(
    () => summarizeLoadLocks(boxes ?? []),
    [boxes],
  );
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
  const loadPlannerTaskCounts: Record<LoadPlannerTask, number> = {
    units: movableUnits.length,
    board: boxes?.length ?? 0,
    assign: selectedBoxIds.length,
    unboxed: allUnboxedItems.length,
  };
  const activeLoadPlannerTask =
    loadPlannerTasks.find((task) => task.value === activePlannerTask) ??
    loadPlannerTasks[0];

  return (
    <Card id="load-plan">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Truck className="size-4 text-primary" aria-hidden="true" />
              Load planner
            </CardTitle>
            <CardDescription>
              Assign boxes and large loose items to resources and zones while
              capacity and restriction warnings stay visible.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{boxes?.length ?? 0} boxes</Badge>
            <Badge variant="outline">
              {movableUnitSummary.looseItems} loose units
            </Badge>
            <Badge variant="outline">
              {loadLockSummary.lockedCount} locked
            </Badge>
            <Badge variant="outline">
              {allUnboxedItems.length} unpacked queue
            </Badge>
            {householdId && moveId ? (
              <>
                <Button asChild size="sm" variant="outline">
                  <Link
                    href={buildLoadPlanPacketPath({
                      householdId,
                      moveId,
                      mode: "crew",
                    })}
                  >
                    Crew packet
                  </Link>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link
                    href={buildLoadPlanPacketPath({
                      householdId,
                      moveId,
                      mode: "owner",
                    })}
                  >
                    Owner packet
                  </Link>
                </Button>
              </>
            ) : null}
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <Tabs
          value={activePlannerTask}
          onValueChange={(value) =>
            setActivePlannerTask(value as LoadPlannerTask)
          }
          className="gap-4"
        >
          <MoveWorkspaceTabList
            tabs={loadPlannerTasks.map((task) => {
              const count = loadPlannerTaskCounts[task.value];
              return {
                ...task,
                count,
                countLabel: formatLoadPlannerTaskCount(task.value, count),
              };
            })}
            activeValue={activeLoadPlannerTask.value}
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

          <TabsContent
            value="units"
            forceMount={roughIntakeOpen || undefined}
            hidden={activePlannerTask !== "units"}
          >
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
          </TabsContent>

          <TabsContent value="board" className="space-y-4">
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
              onToggleLock={(record) => void writes.toggleAssignmentLock(record)}
            />
          </TabsContent>

          <TabsContent value="assign" className="space-y-4">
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
          </TabsContent>

          <TabsContent value="unboxed">
            <UnboxedItemsPanel
              unboxedItems={allUnboxedItems}
            />
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
