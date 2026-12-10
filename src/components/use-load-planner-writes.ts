"use client";

// Scoped load-planner writes: box and movable-unit load assignments (single,
// bulk, partial with locked-unit skips), assignment locks and measurement
// estimates. Every write is scoped to the current household and move, and all
// of them report through one status message.

import { useState } from "react";
import { useMutation } from "convex/react";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  boxWord,
  formatAssignmentMessage,
  unitWord,
  type BoxRecord,
  type MovableUnitAssignmentInput,
  type MovableUnitBulkAssignmentInput,
  type MovableUnitMeasurementPatch,
} from "@/components/load-planner-types";
import { splitBulkAssignmentSelection } from "@/lib/load-locks";
import { calculateMovableUnitVolumeCuFt } from "@/lib/movable-units";
import { toastError, toastSaved } from "@/lib/toast";

export function useLoadPlannerWrites({
  householdId,
  moveId,
  boxes,
  overrideReason,
  onBoxesAssigned,
}: {
  householdId: Id<"households"> | null;
  moveId: Id<"moves"> | null;
  boxes: readonly BoxRecord[] | undefined;
  overrideReason: string;
  onBoxesAssigned: (boxIds: Id<"boxes">[]) => void;
}) {
  const updateBox = useMutation(api.boxes.update);
  const updateItem = useMutation(api.items.update);
  const [message, setMessage] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [lockSavingBoxIds, setLockSavingBoxIds] = useState<Id<"boxes">[]>([]);
  const [unitAssignmentSavingIds, setUnitAssignmentSavingIds] = useState<
    string[]
  >([]);
  const [unitMeasurementSavingIds, setUnitMeasurementSavingIds] = useState<
    string[]
  >([]);

  async function assignBoxes(
    boxIds: Id<"boxes">[],
    resourceId: Id<"transportResources"> | null,
    zoneId?: Id<"transportZones">,
    options: { includeLocked?: boolean } = {},
  ) {
    if (!householdId || !moveId || !boxIds.length) {
      return;
    }

    const split = splitBulkAssignmentSelection(boxes ?? [], boxIds, {
      includeLocked: options.includeLocked,
    });
    const assignableBoxIds = split.assignableBoxIds;
    const skippedLockedCount = split.skippedLockedBoxIds.length;
    if (!assignableBoxIds.length) {
      setMessage(
        skippedLockedCount
          ? `${skippedLockedCount} locked ${boxWord(
              skippedLockedCount,
            )} skipped. Unlock ${skippedLockedCount === 1 ? "it" : "them"} first or include locked boxes deliberately.`
          : "No selected boxes are available for assignment.",
      );
      return;
    }

    setAssigning(true);
    setMessage(null);
    try {
      await Promise.all(
        assignableBoxIds.map((boxId) =>
          updateBox({
            householdId,
            moveId,
            boxId,
            ...(resourceId
              ? { assignedResourceId: resourceId }
              : { clearAssignedResource: true }),
            ...(zoneId
              ? { assignedZoneId: zoneId }
              : { clearAssignedZone: true }),
            assignmentOverrideReason: overrideReason,
          }),
        ),
      );
      onBoxesAssigned(assignableBoxIds);
      const actionMessage = formatAssignmentMessage({
        count: assignableBoxIds.length,
        action: resourceId ? "updated" : "cleared",
        skippedLockedCount,
      });
      setMessage(actionMessage);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not update the selected assignments.",
      );
    } finally {
      setAssigning(false);
    }
  }

  async function toggleAssignmentLock(record: BoxRecord) {
    if (!householdId || !moveId) {
      return;
    }

    const nextLocked = !record.box.assignmentLocked;
    setLockSavingBoxIds((current) => [...current, record.box._id]);
    setMessage(null);
    try {
      await updateBox({
        householdId,
        moveId,
        boxId: record.box._id,
        assignmentLocked: nextLocked,
      });
      setMessage(
        `${record.box.code} assignment ${nextLocked ? "locked" : "unlocked"}.`,
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : `Could not ${nextLocked ? "lock" : "unlock"} ${record.box.code}.`,
      );
    } finally {
      setLockSavingBoxIds((current) =>
        current.filter((boxId) => boxId !== record.box._id),
      );
    }
  }

  async function assignMovableUnit({
    unit,
    resourceId,
    zoneId,
    overrideReason,
  }: MovableUnitAssignmentInput) {
    if (!householdId || !moveId) {
      return;
    }

    setUnitAssignmentSavingIds((current) => [...current, unit.id]);
    setMessage(null);
    try {
      const assignmentPatch = resourceId
        ? {
            assignedResourceId: resourceId as Id<"transportResources">,
            ...(zoneId
              ? { assignedZoneId: zoneId as Id<"transportZones"> }
              : { clearAssignedZone: true }),
            assignmentOverrideReason: overrideReason,
          }
        : { clearAssignedResource: true };

      if (unit.kind === "box") {
        await updateBox({
          householdId,
          moveId,
          boxId: unit.recordId as Id<"boxes">,
          ...assignmentPatch,
        });
      } else {
        await updateItem({
          householdId,
          moveId,
          itemId: unit.recordId as Id<"items">,
          ...assignmentPatch,
        });
      }

      setMessage(
        `${unit.name} load assignment ${resourceId ? "updated" : "cleared"}.`,
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : `Could not update ${unit.name} load assignment.`,
      );
    } finally {
      setUnitAssignmentSavingIds((current) =>
        current.filter((id) => id !== unit.id),
      );
    }
  }

  async function assignMovableUnits({
    units,
    resourceId,
    zoneId,
    overrideReason,
    includeLocked = false,
  }: MovableUnitBulkAssignmentInput): Promise<boolean> {
    if (!householdId || !moveId || !units.length) {
      return false;
    }

    const assignableUnits = units.filter(
      (unit) => includeLocked || !unit.assignmentLocked,
    );
    const skippedLockedCount = units.length - assignableUnits.length;
    if (!assignableUnits.length) {
      setMessage(
        skippedLockedCount
          ? `${skippedLockedCount} locked ${unitWord(
              skippedLockedCount,
            )} skipped. Unlock ${skippedLockedCount === 1 ? "it" : "them"} first or include locked units deliberately.`
          : "No selected movable units are available for assignment.",
      );
      return false;
    }

    setUnitAssignmentSavingIds((current) =>
      Array.from(
        new Set([...current, ...assignableUnits.map((unit) => unit.id)]),
      ),
    );
    setMessage(null);
    try {
      const assignmentPatch = resourceId
        ? {
            assignedResourceId: resourceId as Id<"transportResources">,
            ...(zoneId
              ? { assignedZoneId: zoneId as Id<"transportZones"> }
              : { clearAssignedZone: true }),
            assignmentOverrideReason: overrideReason,
          }
        : { clearAssignedResource: true };

      await Promise.all(
        assignableUnits.map((unit) =>
          unit.kind === "box"
            ? updateBox({
                householdId,
                moveId,
                boxId: unit.recordId as Id<"boxes">,
                ...assignmentPatch,
              })
            : updateItem({
                householdId,
                moveId,
                itemId: unit.recordId as Id<"items">,
                ...assignmentPatch,
              }),
        ),
      );

      const summary = `${assignableUnits.length} movable ${unitWord(
        assignableUnits.length,
      )} ${resourceId ? "assigned" : "unassigned"}${
        skippedLockedCount
          ? `; ${skippedLockedCount} locked ${unitWord(skippedLockedCount)} skipped`
          : ""
      }.`;
      setMessage(summary);
      toastSaved(summary);
      return true;
    } catch (error) {
      const detail =
        error instanceof Error
          ? error.message
          : "Could not update the selected movable-unit assignments.";
      setMessage(detail);
      toastError(detail);
      return false;
    } finally {
      setUnitAssignmentSavingIds((current) =>
        current.filter((id) => !assignableUnits.some((unit) => unit.id === id)),
      );
    }
  }

  async function updateMovableUnitMeasurements({
    unit,
    estimatedWeightLb,
    dimensionsIn,
    estimatedVolumeCuFt,
  }: MovableUnitMeasurementPatch) {
    if (!householdId || !moveId) {
      return;
    }
    if (
      estimatedWeightLb === undefined &&
      dimensionsIn === undefined &&
      estimatedVolumeCuFt === undefined
    ) {
      setMessage(
        `Add a weight, dimension, or volume before saving ${unit.name}.`,
      );
      return;
    }

    setUnitMeasurementSavingIds((current) => [...current, unit.id]);
    setMessage(null);
    try {
      const resolvedVolumeCuFt =
        estimatedVolumeCuFt ?? calculateMovableUnitVolumeCuFt(dimensionsIn);
      if (unit.kind === "box") {
        await updateBox({
          householdId,
          moveId,
          boxId: unit.recordId as Id<"boxes">,
          ...(estimatedWeightLb !== undefined ? { estimatedWeightLb } : {}),
          ...(dimensionsIn !== undefined ? { dimensionsIn } : {}),
          ...(resolvedVolumeCuFt !== undefined
            ? { estimatedVolumeCuFt: resolvedVolumeCuFt }
            : {}),
        });
      } else {
        await updateItem({
          householdId,
          moveId,
          itemId: unit.recordId as Id<"items">,
          ...(estimatedWeightLb !== undefined
            ? { estimatedWeightLb, weightConfidence: "manual" as const }
            : {}),
          ...(dimensionsIn !== undefined
            ? { dimensionsIn, dimensionsConfidence: "manual" as const }
            : {}),
          ...(resolvedVolumeCuFt !== undefined
            ? {
                estimatedVolumeCuFt: resolvedVolumeCuFt,
                volumeConfidence: "manual" as const,
              }
            : {}),
        });
      }

      setMessage(`${unit.name} measurement estimates updated.`);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : `Could not update ${unit.name} measurement estimates.`,
      );
    } finally {
      setUnitMeasurementSavingIds((current) =>
        current.filter((id) => id !== unit.id),
      );
    }
  }

  return {
    message,
    setMessage,
    assigning,
    lockSavingBoxIds,
    unitAssignmentSavingIds,
    unitMeasurementSavingIds,
    assignBoxes,
    toggleAssignmentLock,
    assignMovableUnit,
    assignMovableUnits,
    updateMovableUnitMeasurements,
  };
}
