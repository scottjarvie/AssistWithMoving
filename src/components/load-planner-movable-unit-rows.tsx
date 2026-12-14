"use client";

// Movable-unit list rows: the desktop table row, the mobile card list, and the
// per-unit measurement and load-assignment editors they share.

import { useMemo, useState } from "react";
import Link from "next/link";
import { PackageOpen } from "lucide-react";

import type { Id } from "../../convex/_generated/dataModel";
import type {
  MovableUnitAssignmentInput,
  MovableUnitMeasurementPatch,
  ResourcesWithZones,
} from "@/components/load-planner-types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { buildBoxLookupPath } from "@/lib/box-labels";
import { visibleMovableUnitFollowUps } from "@/lib/movable-unit-followups";
import {
  parsedDimensionsFromFields,
  positiveNumber,
} from "@/lib/movable-unit-measurement-input";
import type { MovableUnit } from "@/lib/movable-units";

function inputNumberValue(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value)
    ? String(value)
    : "";
}

export function MovableUnitMobileList({
  compact,
  householdId,
  moveId,
  resourcesWithZones,
  savingMeasurementUnitIds,
  savingUnitIds,
  selectedUnitIds,
  onToggleSelected,
  units,
  onAssignUnit,
  onUpdateMeasurements,
}: {
  compact?: boolean;
  householdId: Id<"households"> | null;
  moveId: Id<"moves"> | null;
  resourcesWithZones: ResourcesWithZones;
  savingMeasurementUnitIds: string[];
  savingUnitIds: string[];
  selectedUnitIds: readonly string[];
  onToggleSelected: (id: string) => void;
  units: readonly MovableUnit[];
  onAssignUnit: (input: MovableUnitAssignmentInput) => void;
  onUpdateMeasurements: (input: MovableUnitMeasurementPatch) => void;
}) {
  return (
    <div className="grid min-w-0 gap-2" aria-label="Movable units mobile cards">
      {units.map((unit) => (
        <MovableUnitMobileCard
          key={`${unit.id}-${compact}`}
          compact={compact}
          householdId={householdId}
          moveId={moveId}
          resourcesWithZones={resourcesWithZones}
          savingMeasurements={savingMeasurementUnitIds.includes(unit.id)}
          savingAssignment={savingUnitIds.includes(unit.id)}
          unit={unit}
          selected={selectedUnitIds.includes(unit.id)}
          onToggleSelected={() => onToggleSelected(unit.id)}
          onAssignUnit={onAssignUnit}
          onUpdateMeasurements={onUpdateMeasurements}
        />
      ))}
    </div>
  );
}

function MovableUnitMobileCard({
  compact,
  householdId,
  moveId,
  resourcesWithZones,
  savingAssignment,
  savingMeasurements,
  selected,
  onToggleSelected,
  unit,
  onAssignUnit,
  onUpdateMeasurements,
}: {
  householdId: Id<"households"> | null;
  moveId: Id<"moves"> | null;
  resourcesWithZones: ResourcesWithZones;
  compact?: boolean;
  savingAssignment: boolean;
  savingMeasurements: boolean;
  selected: boolean;
  onToggleSelected: () => void;
  unit: MovableUnit;
  onAssignUnit: (input: MovableUnitAssignmentInput) => void;
  onUpdateMeasurements: (input: MovableUnitMeasurementPatch) => void;
}) {
  const [expanded, setExpanded] = useState(!compact);
  const followUps = visibleMovableUnitFollowUps(unit);
  const openBoxHref =
    unit.kind === "box" && householdId && moveId
      ? buildBoxLookupPath({
          boxId: unit.recordId as Id<"boxes">,
          householdId,
          moveId,
          returnTo: "load-plan",
        })
      : null;

  return (
    <article className="min-w-0 border-b border-border py-2 [overflow-wrap:anywhere]">
      <div className="flex items-center">
        <label className="grid size-11 shrink-0 place-items-center">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={selected}
            aria-label={`Select ${unit.name}`}
            onChange={onToggleSelected}
          />
        </label>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">
            {openBoxHref ? (
              <Link
                href={openBoxHref}
                aria-label={`Open ${unit.label} contents from mobile card`}
                className="flex min-h-11 items-center gap-2 hover:underline"
              >
                <PackageOpen
                  className="size-4 shrink-0 text-primary"
                  aria-hidden="true"
                />
                {unit.name}
              </Link>
            ) : (
              unit.name
            )}
          </h3>
          <p className="text-xs text-muted-foreground">
            {unit.label} · {unit.roomLabel} → {unit.destinationLabel} ·{" "}
            {unit.weightLabel}
          </p>
        </div>
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={`Load details for ${unit.name}`}
          className="min-h-11 min-w-11 max-w-1/3 px-2 text-right text-xs font-medium text-primary"
          onClick={() => setExpanded(!expanded)}
        >
          {unit.assignmentState === "unassigned"
            ? "Assign"
            : unit.assignmentLabel}{" "}
          {expanded ? "▴" : "▾"}
        </button>
      </div>
      {expanded && (
        <>
          <Badge variant="outline">{unit.status}</Badge>
          <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
            <div className="rounded-md bg-muted/40 p-2">
              <p className="text-muted-foreground">Weight</p>
              <p className="mt-1 font-medium">{unit.weightLabel}</p>
            </div>
            <div className="rounded-md bg-muted/40 p-2">
              <p className="text-muted-foreground">Size</p>
              <p className="mt-1 font-medium">{unit.dimensionsLabel}</p>
              <p className="mt-1 text-muted-foreground">{unit.volumeLabel}</p>
            </div>
            <div className="rounded-md bg-muted/40 p-2">
              <p className="text-muted-foreground">Load</p>
              <p className="mt-1 font-medium">{unit.assignmentLabel}</p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {followUps.length ? (
              followUps.map((followUp) => (
                <Badge key={followUp} variant="outline">
                  {followUp}
                </Badge>
              ))
            ) : (
              <Badge variant="secondary">ready to plan</Badge>
            )}
          </div>
          <details
            className="mt-2 border-t border-border"
            aria-label={`Mobile measurement controls for ${unit.name}`}
          >
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">
              Update measurements
            </summary>
            <div className="grid gap-3 pb-3">
              <MovableUnitWeightEstimateControl
                key={`${unit.id}:mobile-weight:${unit.editableWeightLb ?? ""}`}
                ariaPrefix="Mobile "
                unit={unit}
                saving={savingMeasurements}
                onUpdateMeasurements={onUpdateMeasurements}
              />
              <MovableUnitDimensionEstimateControl
                key={`${unit.id}:mobile-dimensions:${unit.dimensionsIn?.lengthIn ?? ""}:${unit.dimensionsIn?.widthIn ?? ""}:${unit.dimensionsIn?.heightIn ?? ""}`}
                ariaPrefix="Mobile "
                unit={unit}
                saving={savingMeasurements}
                onUpdateMeasurements={onUpdateMeasurements}
              />
              <MovableUnitVolumeEstimateControl
                key={`${unit.id}:mobile-volume:${unit.editableVolumeCuFt ?? ""}`}
                ariaPrefix="Mobile "
                unit={unit}
                saving={savingMeasurements}
                onUpdateMeasurements={onUpdateMeasurements}
              />
            </div>
          </details>
          <details
            className="border-t border-border"
            aria-label={`Mobile load assignment controls for ${unit.name}`}
          >
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">
              Update load assignment
            </summary>
            <MovableUnitAssignmentControls
              key={`${unit.id}:mobile-assignment:${unit.assignedResourceId ?? ""}:${unit.assignedZoneId ?? ""}`}
              ariaPrefix="Mobile "
              unit={unit}
              resourcesWithZones={resourcesWithZones}
              saving={savingAssignment}
              onAssignUnit={onAssignUnit}
            />
          </details>
        </>
      )}
    </article>
  );
}

export function MovableUnitRow({
  householdId,
  moveId,
  selected,
  unit,
  resourcesWithZones,
  saving,
  savingMeasurements,
  onAssignUnit,
  onToggleSelected,
  onUpdateMeasurements,
}: {
  householdId: Id<"households"> | null;
  moveId: Id<"moves"> | null;
  selected: boolean;
  unit: MovableUnit;
  resourcesWithZones: ResourcesWithZones;
  saving: boolean;
  savingMeasurements: boolean;
  onAssignUnit: (input: MovableUnitAssignmentInput) => void;
  onToggleSelected: () => void;
  onUpdateMeasurements: (input: MovableUnitMeasurementPatch) => void;
}) {
  const followUps = visibleMovableUnitFollowUps(unit);
  const canOpenBox = unit.kind === "box" && householdId && moveId;
  const openBoxHref = canOpenBox
    ? buildBoxLookupPath({
        boxId: unit.recordId as Id<"boxes">,
        householdId,
        moveId,
        returnTo: "load-plan",
      })
    : null;

  return (
    <tr className="border-t border-border align-top">
      <td className="px-1.5 py-3">
        <label className="grid size-11 place-items-center">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={selected}
            aria-label={`Select ${unit.name}`}
            onChange={onToggleSelected}
          />
        </label>
      </td>
      <td className="px-1.5 py-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={unit.kind === "box" ? "outline" : "secondary"}>
              {unit.label}
            </Badge>
            <Badge variant="outline">{unit.status}</Badge>
          </div>
          <div className="font-medium">{unit.name}</div>
          <div className="text-xs text-muted-foreground">
            {unit.itemCountLabel}
          </div>
          {openBoxHref ? (
            <Button
              asChild
              size="sm"
              variant="outline"
              className="mt-1 w-fit md:hidden"
            >
              <Link
                href={openBoxHref}
                aria-label={`Open ${unit.label} contents from unit summary`}
              >
                <PackageOpen aria-hidden="true" />
                Open box
              </Link>
            </Button>
          ) : null}
        </div>
      </td>
      <td className="px-1.5 py-3 text-sm">
        <div>{unit.roomLabel}</div>
        <div className="mt-1 text-xs text-muted-foreground">
          to {unit.destinationLabel}
        </div>
      </td>
      <td className="px-1.5 py-3">
        <Badge
          variant={
            unit.missingFields.includes("weight") ? "secondary" : "outline"
          }
        >
          {unit.weightLabel}
        </Badge>
        <div className="mt-1 text-xs text-muted-foreground">
          {unit.weightSourceLabel}
        </div>
        <MovableUnitWeightEstimateControl
          key={`${unit.id}:weight:${unit.editableWeightLb ?? ""}`}
          unit={unit}
          saving={savingMeasurements}
          onUpdateMeasurements={onUpdateMeasurements}
        />
      </td>
      <td className="px-1.5 py-3">
        <div className="text-sm">{unit.dimensionsLabel}</div>
        <div className="mt-1 text-xs text-muted-foreground">
          {unit.volumeLabel}
        </div>
        <MovableUnitDimensionEstimateControl
          key={`${unit.id}:dimensions:${unit.dimensionsIn?.lengthIn ?? ""}:${unit.dimensionsIn?.widthIn ?? ""}:${unit.dimensionsIn?.heightIn ?? ""}`}
          unit={unit}
          saving={savingMeasurements}
          onUpdateMeasurements={onUpdateMeasurements}
        />
        <MovableUnitVolumeEstimateControl
          key={`${unit.id}:volume:${unit.editableVolumeCuFt ?? ""}`}
          unit={unit}
          saving={savingMeasurements}
          onUpdateMeasurements={onUpdateMeasurements}
        />
      </td>
      <td className="px-1.5 py-3">
        <Badge
          variant={
            unit.assignmentState === "unassigned"
              ? "secondary"
              : unit.assignmentState === "owner"
                ? "outline"
                : "default"
          }
        >
          {unit.assignmentLabel}
        </Badge>
        <MovableUnitAssignmentControls
          key={`${unit.id}:${unit.assignedResourceId ?? ""}:${unit.assignedZoneId ?? ""}`}
          unit={unit}
          resourcesWithZones={resourcesWithZones}
          saving={saving}
          onAssignUnit={onAssignUnit}
        />
      </td>
      <td className="px-1.5 py-3">
        {followUps.length ? (
          <div className="flex max-w-sm flex-wrap gap-1">
            {followUps.map((followUp) => (
              <Badge key={followUp} variant="outline">
                {followUp}
              </Badge>
            ))}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">ready to plan</span>
        )}
        {canOpenBox ? (
          <Button asChild size="sm" variant="outline" className="mt-2">
            <Link
              href={openBoxHref ?? "#"}
              aria-label={`Open ${unit.label} contents`}
            >
              <PackageOpen aria-hidden="true" />
              Open box
            </Link>
          </Button>
        ) : null}
      </td>
    </tr>
  );
}

function MovableUnitWeightEstimateControl({
  ariaPrefix = "",
  unit,
  saving,
  onUpdateMeasurements,
}: {
  ariaPrefix?: string;
  unit: MovableUnit;
  saving: boolean;
  onUpdateMeasurements: (input: MovableUnitMeasurementPatch) => void;
}) {
  const [weight, setWeight] = useState(inputNumberValue(unit.editableWeightLb));
  const estimatedWeightLb = positiveNumber(weight);

  return (
    <div className="mt-2 grid min-w-0 gap-1.5">
      <Input
        value={weight}
        inputMode="decimal"
        className="h-8 text-xs"
        placeholder="lb"
        aria-label={`${ariaPrefix}Weight estimate for ${unit.name}`}
        disabled={saving}
        onChange={(event) => setWeight(event.target.value)}
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={saving || estimatedWeightLb === undefined}
        aria-label={`${ariaPrefix}Save weight estimate for ${unit.name}`}
        onClick={() => onUpdateMeasurements({ unit, estimatedWeightLb })}
      >
        {saving ? "Saving" : "Save weight"}
      </Button>
    </div>
  );
}

function MovableUnitDimensionEstimateControl({
  ariaPrefix = "",
  unit,
  saving,
  onUpdateMeasurements,
}: {
  ariaPrefix?: string;
  unit: MovableUnit;
  saving: boolean;
  onUpdateMeasurements: (input: MovableUnitMeasurementPatch) => void;
}) {
  const [lengthIn, setLengthIn] = useState(
    inputNumberValue(unit.dimensionsIn?.lengthIn),
  );
  const [widthIn, setWidthIn] = useState(
    inputNumberValue(unit.dimensionsIn?.widthIn),
  );
  const [heightIn, setHeightIn] = useState(
    inputNumberValue(unit.dimensionsIn?.heightIn),
  );
  const dimensionsIn = parsedDimensionsFromFields({
    lengthIn,
    widthIn,
    heightIn,
  });

  return (
    <div className="mt-2 min-w-0 space-y-1.5">
      <div className="grid grid-cols-3 gap-1.5">
        <Input
          value={lengthIn}
          inputMode="decimal"
          className="h-8 text-xs"
          placeholder="L"
          aria-label={`${ariaPrefix}Length estimate for ${unit.name}`}
          disabled={saving}
          onChange={(event) => setLengthIn(event.target.value)}
        />
        <Input
          value={widthIn}
          inputMode="decimal"
          className="h-8 text-xs"
          placeholder="W"
          aria-label={`${ariaPrefix}Width estimate for ${unit.name}`}
          disabled={saving}
          onChange={(event) => setWidthIn(event.target.value)}
        />
        <Input
          value={heightIn}
          inputMode="decimal"
          className="h-8 text-xs"
          placeholder="H"
          aria-label={`${ariaPrefix}Height estimate for ${unit.name}`}
          disabled={saving}
          onChange={(event) => setHeightIn(event.target.value)}
        />
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={saving || dimensionsIn === undefined}
        aria-label={`${ariaPrefix}Save dimensions for ${unit.name}`}
        onClick={() => onUpdateMeasurements({ unit, dimensionsIn })}
      >
        {saving ? "Saving" : "Save size"}
      </Button>
      <p className="text-[11px] leading-4 text-muted-foreground">
        Complete L/W/H to calculate volume.
      </p>
    </div>
  );
}

function MovableUnitVolumeEstimateControl({
  ariaPrefix = "",
  unit,
  saving,
  onUpdateMeasurements,
}: {
  ariaPrefix?: string;
  unit: MovableUnit;
  saving: boolean;
  onUpdateMeasurements: (input: MovableUnitMeasurementPatch) => void;
}) {
  const [volume, setVolume] = useState(
    inputNumberValue(unit.editableVolumeCuFt),
  );
  const estimatedVolumeCuFt = positiveNumber(volume);

  return (
    <div className="mt-2 grid min-w-0 gap-1.5">
      <Input
        value={volume}
        inputMode="decimal"
        className="h-8 text-xs"
        placeholder="cu ft"
        aria-label={`${ariaPrefix}Volume estimate for ${unit.name}`}
        disabled={saving}
        onChange={(event) => setVolume(event.target.value)}
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={saving || estimatedVolumeCuFt === undefined}
        aria-label={`${ariaPrefix}Save volume estimate for ${unit.name}`}
        onClick={() => onUpdateMeasurements({ unit, estimatedVolumeCuFt })}
      >
        {saving ? "Saving" : "Save volume"}
      </Button>
    </div>
  );
}

function MovableUnitAssignmentControls({
  ariaPrefix = "",
  unit,
  resourcesWithZones,
  saving,
  onAssignUnit,
}: {
  ariaPrefix?: string;
  unit: MovableUnit;
  resourcesWithZones: ResourcesWithZones;
  saving: boolean;
  onAssignUnit: (input: MovableUnitAssignmentInput) => void;
}) {
  const initialResourceId = unit.assignedResourceId
    ? String(unit.assignedResourceId)
    : "";
  const initialZoneId = unit.assignedZoneId ? String(unit.assignedZoneId) : "";
  const [resourceId, setResourceId] = useState(initialResourceId);
  const [zoneId, setZoneId] = useState(initialZoneId);
  const [overrideReason, setOverrideReason] = useState("");
  const zones = useMemo(
    () =>
      resourcesWithZones.find(
        ({ resource }) => String(resource._id) === resourceId,
      )?.zones ?? [],
    [resourceId, resourcesWithZones],
  );
  const hasCurrentAssignment = Boolean(
    unit.assignedResourceId || unit.assignedZoneId,
  );

  if (!resourcesWithZones.length) {
    return (
      <p className="mt-2 text-xs text-muted-foreground">
        Add a transport resource before assigning.
      </p>
    );
  }

  return (
    <div className="mt-2 grid min-w-0 gap-1.5">
      <div className="grid gap-1.5 sm:grid-cols-2">
        <select
          className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          value={resourceId}
          aria-label={`${ariaPrefix}Resource for ${unit.name}`}
          disabled={saving || unit.assignmentLocked}
          onChange={(event) => {
            setResourceId(event.target.value);
            setZoneId("");
          }}
        >
          <option value="">Resource</option>
          {resourcesWithZones.map(({ resource }) => (
            <option key={resource._id} value={resource._id}>
              {resource.name}
            </option>
          ))}
        </select>
        <select
          className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          value={zoneId}
          aria-label={`${ariaPrefix}Zone for ${unit.name}`}
          disabled={!resourceId || saving || unit.assignmentLocked}
          onChange={(event) => setZoneId(event.target.value)}
        >
          <option value="">Any zone</option>
          {zones.map((zone) => (
            <option key={zone._id} value={zone._id}>
              {zone.name}
            </option>
          ))}
        </select>
      </div>
      <Input
        value={overrideReason}
        aria-label={`${ariaPrefix}Override reason for ${unit.name}`}
        className="h-8 text-xs"
        disabled={saving || unit.assignmentLocked}
        placeholder="Override reason if warnings apply"
        onChange={(event) => setOverrideReason(event.target.value)}
      />
      <div className="grid grid-cols-2 gap-1.5">
        <Button
          type="button"
          size="sm"
          disabled={!resourceId || saving || unit.assignmentLocked}
          aria-label={`${ariaPrefix}Save load assignment for ${unit.name}`}
          onClick={() =>
            onAssignUnit({
              unit,
              resourceId,
              zoneId: zoneId || undefined,
              overrideReason,
            })
          }
        >
          {saving ? "Saving" : "Save"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={saving || unit.assignmentLocked || !hasCurrentAssignment}
          aria-label={`${ariaPrefix}Clear load assignment for ${unit.name}`}
          onClick={() =>
            onAssignUnit({
              unit,
              resourceId: null,
            })
          }
        >
          Clear
        </Button>
      </div>
      {unit.assignmentLocked ? (
        <p className="text-xs text-muted-foreground">
          Unlock this unit before changing its load assignment.
        </p>
      ) : null}
    </div>
  );
}
