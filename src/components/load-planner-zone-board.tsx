"use client";

// The Board task: box search and planner filters, the unassigned column, and
// one capacity column per transport resource with its zones, capacity totals
// and warnings. The load planner loads this module the first time someone
// opens the Board tab.

import type { Id } from "../../convex/_generated/dataModel";
import {
  AssignmentPanel,
  BoardControls,
  ResourcePanel,
} from "@/components/load-planner-board-panels";
import type {
  BoxRecord,
  BoxReport,
  EstimateReport,
  PlannerFilter,
  ResourcesWithZones,
} from "@/components/load-planner-types";
import { Skeleton } from "@/components/ui/skeleton";

type ResourceReport = EstimateReport["resourceReports"][number];

export function LoadPlannerZoneBoard({
  filter,
  filteredBoxes,
  loading,
  lockSavingBoxIds,
  reportByBoxId,
  reportByResourceId,
  resourcesWithZones,
  search,
  selectedBoxIds,
  onAssign,
  onFilterChange,
  onSearchChange,
  onSelectVisible,
  onToggleBox,
  onToggleLock,
}: {
  filter: PlannerFilter;
  filteredBoxes: readonly BoxRecord[];
  loading: boolean;
  lockSavingBoxIds: Id<"boxes">[];
  reportByBoxId: Map<Id<"boxes">, BoxReport>;
  reportByResourceId: Map<Id<"transportResources">, ResourceReport>;
  resourcesWithZones: ResourcesWithZones | undefined;
  search: string;
  selectedBoxIds: Id<"boxes">[];
  onAssign: (
    boxIds: Id<"boxes">[],
    resourceId: Id<"transportResources"> | null,
    zoneId?: Id<"transportZones">,
  ) => void;
  onFilterChange: (value: PlannerFilter) => void;
  onSearchChange: (value: string) => void;
  onSelectVisible: () => void;
  onToggleBox: (boxId: Id<"boxes">) => void;
  onToggleLock: (record: BoxRecord) => void;
}) {
  return (
    <>
      <BoardControls
        search={search}
        filter={filter}
        filteredBoxCount={filteredBoxes.length}
        onSearchChange={onSearchChange}
        onFilterChange={onFilterChange}
        onSelectVisible={onSelectVisible}
      />
      {loading ? (
        <div className="grid gap-3 xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, index) => (
            <Skeleton key={index} className="h-64 rounded-md" />
          ))}
        </div>
      ) : (
        <div className="grid gap-3 xl:grid-cols-[320px_repeat(2,minmax(0,1fr))] 2xl:grid-cols-[320px_repeat(3,minmax(0,1fr))]">
          <AssignmentPanel
            title="Unassigned"
            subtitle="Needs a resource before load day"
            boxes={filteredBoxes.filter(
              (record) => !record.box.assignedResourceId,
            )}
            selectedBoxIds={selectedBoxIds}
            reportByBoxId={reportByBoxId}
            onToggleBox={onToggleBox}
            onToggleLock={onToggleLock}
            lockSavingBoxIds={lockSavingBoxIds}
            onDropBox={(boxId) => onAssign([boxId], null)}
          />
          {resourcesWithZones?.map(({ resource, zones }) => (
            <ResourcePanel
              key={resource._id}
              resource={resource}
              zones={zones}
              boxes={filteredBoxes.filter(
                (record) => record.box.assignedResourceId === resource._id,
              )}
              selectedBoxIds={selectedBoxIds}
              reportByBoxId={reportByBoxId}
              resourceReport={reportByResourceId.get(resource._id)}
              onToggleBox={onToggleBox}
              onToggleLock={onToggleLock}
              lockSavingBoxIds={lockSavingBoxIds}
              onAssign={(boxIds, zoneId) =>
                onAssign(boxIds, resource._id, zoneId)
              }
            />
          ))}
        </div>
      )}
    </>
  );
}
