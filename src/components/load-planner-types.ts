import type { useQuery } from "convex/react";

import type { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { MovableUnit, MovableUnitKind } from "@/lib/movable-units";

// Shared load-planner types and pure helpers. Kept free of React components so
// the shell, the default movable-units tab, the lazily loaded board panels and
// the lazily loaded rough-unit intake can all share them without pulling each
// other into the same chunk.

export type BoxRecord = NonNullable<
  ReturnType<typeof useQuery<typeof api.boxes.listForMove>>
>[number];
export type ResourcesWithZones = NonNullable<
  ReturnType<typeof useQuery<typeof api.transportResources.listForMoveWithZones>>
>;
export type EstimateReport = NonNullable<
  ReturnType<typeof useQuery<typeof api.estimates.reportForMove>>
>;
export type BoxReport = EstimateReport["boxReports"][number];
export type PlannerFilter =
  | "all"
  | "unassigned"
  | "warnings"
  | "fragile"
  | "highValue"
  | "firstNight"
  | "notPacked";

export type MovableUnitFilter =
  | "all"
  | MovableUnitKind
  | "missing"
  | "missingWeight"
  | "missingDimensions"
  | "missingVolume"
  | "unassigned"
  | "ready";

export type MovableUnitMeasurementPatch = {
  unit: MovableUnit;
  estimatedWeightLb?: number;
  dimensionsIn?: {
    lengthIn?: number;
    widthIn?: number;
    heightIn?: number;
  };
  estimatedVolumeCuFt?: number;
};

export type MovableUnitAssignmentInput = {
  unit: MovableUnit;
  resourceId: string | null;
  zoneId?: string;
  overrideReason?: string;
};

export type MovableUnitBulkAssignmentInput = {
  units: MovableUnit[];
  resourceId: string | null;
  zoneId?: string;
  overrideReason?: string;
  includeLocked?: boolean;
};

export function movableUnitMatchesFilter(
  unit: MovableUnit,
  filter: MovableUnitFilter,
  normalizedSearch: string,
) {
  if (filter === "box" && unit.kind !== "box") return false;
  if (filter === "looseItem" && unit.kind !== "looseItem") return false;
  if (filter === "missing" && !unit.missingFields.length) return false;
  if (filter === "missingWeight" && !unit.missingFields.includes("weight")) {
    return false;
  }
  if (
    filter === "missingDimensions" &&
    !unit.missingFields.includes("dimensions")
  ) {
    return false;
  }
  if (filter === "missingVolume" && !unit.missingFields.includes("volume")) {
    return false;
  }
  if (filter === "unassigned" && unit.assignmentState !== "unassigned") {
    return false;
  }
  if (
    filter === "ready" &&
    (unit.missingFields.length || unit.assignmentState === "unassigned")
  ) {
    return false;
  }
  if (!normalizedSearch) return true;
  return unit.searchText.includes(normalizedSearch);
}

export function matchesPlannerFilter(
  record: BoxRecord,
  report: BoxReport | undefined,
  filter: PlannerFilter,
) {
  switch (filter) {
    case "all":
      return true;
    case "unassigned":
      return !record.box.assignedResourceId;
    case "warnings":
      return Boolean(
        report?.warnings.length ||
        record.box.assignmentWarnings?.length ||
        record.box.assignmentHardBlocks?.length,
      );
    case "fragile":
      return record.contents.some((entry) => entry?.item.fragility === "high");
    case "highValue":
      return record.contents.some((entry) => entry?.item.highValue);
    case "firstNight":
      return record.contents.some((entry) =>
        entry?.item.planningDefaultKeys.includes("firstNight"),
      );
    case "notPacked":
      return !["sealed", "staged", "loaded", "delivered"].includes(
        record.box.status,
      );
  }
}

export function boxWord(count: number) {
  return count === 1 ? "box" : "boxes";
}

export function unitWord(count: number) {
  return count === 1 ? "unit" : "units";
}

function assignmentWord(count: number) {
  return count === 1 ? "assignment" : "assignments";
}

export function formatAssignmentMessage({
  count,
  action,
  skippedLockedCount,
}: {
  count: number;
  action: "updated" | "cleared";
  skippedLockedCount: number;
}) {
  return `${count} ${boxWord(count)} ${assignmentWord(count)} ${action}.${
    skippedLockedCount
      ? ` ${skippedLockedCount} locked ${boxWord(skippedLockedCount)} skipped.`
      : ""
  }`;
}

export function formatKnownWeight(value: number) {
  return value > 0 ? `${formatMetricNumber(value)} lb` : "None";
}

export function formatKnownVolume(value: number) {
  return value > 0 ? `${formatMetricNumber(value)} cu ft` : "None";
}

function formatMetricNumber(value: number) {
  return value.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

export type RoughMovableUnitIntakeProps = {
  existingBoxes: readonly BoxRecord[] | undefined;
  existingLooseUnits: readonly MovableUnit[];
  householdId: Id<"households"> | null;
  moveId: Id<"moves"> | null;
  onCreated: (message: string) => void;
  resourcesWithZones: ResourcesWithZones | undefined;
  // Move focus into the paste box on mount (set when a person opens it).
  focusOnMount?: boolean;
};
