"use client";

// Movable-unit follow-ups: the room-by-room measurement route and the next
// follow-up queue, each with its assistant handoff and gap filters.

import Link from "next/link";
import { PackageOpen } from "lucide-react";

import type { Id } from "../../convex/_generated/dataModel";
import { CopyTextButton } from "@/components/copy-text-button";
import type { MovableUnitFilter } from "@/components/load-planner-types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { buildBoxLookupPath } from "@/lib/box-labels";
import {
  buildMovableUnitFollowUpAssistantPrompt,
  buildMovableUnitFollowUps,
  buildMovableUnitRoomFollowUpAssistantPrompt,
} from "@/lib/movable-unit-followups";
import type { MovableUnit } from "@/lib/movable-units";

function followUpFilterLabel(filter: MovableUnitFilter) {
  switch (filter) {
    case "missingWeight":
      return "Show weight gaps";
    case "missingDimensions":
      return "Show size gaps";
    case "missingVolume":
      return "Show volume gaps";
    case "unassigned":
      return "Show load gaps";
    default:
      return "Show gaps";
  }
}

/** Both lists start closed on phones, so the units themselves come first. */
export function MovableUnitFollowUpQueue({
  open,
  householdId,
  moveId,
  units,
  onFilterChange,
}: {
  open?: boolean;
  householdId: Id<"households"> | null;
  moveId: Id<"moves"> | null;
  units: readonly MovableUnit[];
  onFilterChange: (value: MovableUnitFilter) => void;
}) {
  const followUps = buildMovableUnitFollowUps(units);
  const assistantPrompt = buildMovableUnitFollowUpAssistantPrompt({
    householdId,
    moveId,
    units,
  });

  if (!followUps.length) {
    return (
      <div
        className="rounded-md bg-primary/5 p-3 text-sm"
        aria-label="Movable unit follow-ups"
      >
        <p className="font-medium">Next follow-ups</p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          All visible movable units have load assignments and the basic
          measurements needed for rough planning.
        </p>
      </div>
    );
  }

  return (
    <details
      open={open}
      className="border-b border-border"
      role="group"
      aria-label="Movable unit follow-ups"
    >
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium">
        Next follow-ups
        <Badge variant="secondary">{followUps.length} shown</Badge>
      </summary>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-xs leading-5 text-muted-foreground">
          Measure or assign these first so the rough load plan becomes more
          reliable without fully itemizing every box.
        </p>
        <CopyTextButton
          text={assistantPrompt}
          label="Copy AI follow-ups"
          ariaLabel="Copy movable unit follow-up list for assistant"
        />
      </div>
      <div className="mt-3 grid grid-cols-1 gap-2 pb-3 lg:grid-cols-2">
        {followUps.map(({ unit, followUps, filter }) => (
          <MovableUnitFollowUpCard
            key={unit.id}
            filter={filter}
            followUps={followUps}
            householdId={householdId}
            moveId={moveId}
            unit={unit}
            onFilterChange={onFilterChange}
          />
        ))}
      </div>
    </details>
  );
}

function MovableUnitFollowUpCard({
  filter,
  followUps,
  householdId,
  moveId,
  unit,
  onFilterChange,
}: {
  filter: MovableUnitFilter;
  followUps: string[];
  householdId: Id<"households"> | null;
  moveId: Id<"moves"> | null;
  unit: MovableUnit;
  onFilterChange: (value: MovableUnitFilter) => void;
}) {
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
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-3 border-b border-border py-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={unit.kind === "box" ? "outline" : "secondary"}>
            {unit.kind === "box" ? unit.label : "Loose item"}
          </Badge>
          <span className="text-xs text-muted-foreground">
            {unit.roomLabel} to {unit.destinationLabel}
          </span>
        </div>
        <p className="mt-1 truncate text-sm font-medium">{unit.name}</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {followUps.slice(0, 4).map((followUp) => (
            <Badge key={followUp} variant="outline">
              {followUp}
            </Badge>
          ))}
          {followUps.length > 4 ? (
            <Badge variant="outline">+{followUps.length - 4}</Badge>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {openBoxHref ? (
          <Button asChild size="sm" variant="outline">
            <Link
              href={openBoxHref}
              aria-label={`Open ${unit.label} from follow-ups`}
            >
              <PackageOpen aria-hidden="true" />
              Open box
            </Link>
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onFilterChange(filter)}
        >
          {followUpFilterLabel(filter)}
        </Button>
      </div>
    </div>
  );
}

type MovableUnitMeasurementRouteGroup = {
  roomLabel: string;
  unitCount: number;
  missingWeight: number;
  missingDimensions: number;
  missingVolume: number;
  unassigned: number;
  examples: string[];
  priority: number;
};

export function buildMovableUnitMeasurementRoute(
  units: readonly MovableUnit[],
): MovableUnitMeasurementRouteGroup[] {
  const groups = new Map<string, MovableUnitMeasurementRouteGroup>();

  for (const unit of units) {
    const hasGaps =
      unit.missingFields.length > 0 || unit.assignmentState === "unassigned";
    if (!hasGaps) {
      continue;
    }

    const roomLabel = unit.roomLabel || "Unassigned room";
    const group =
      groups.get(roomLabel) ??
      {
        roomLabel,
        unitCount: 0,
        missingWeight: 0,
        missingDimensions: 0,
        missingVolume: 0,
        unassigned: 0,
        examples: [],
        priority: 0,
      };

    group.unitCount += 1;
    if (unit.missingFields.includes("weight")) group.missingWeight += 1;
    if (unit.missingFields.includes("dimensions")) group.missingDimensions += 1;
    if (unit.missingFields.includes("volume")) group.missingVolume += 1;
    if (unit.assignmentState === "unassigned") group.unassigned += 1;
    if (group.examples.length < 3) {
      group.examples.push(unit.name);
    }
    group.priority =
      group.unassigned * 50 +
      group.missingWeight * 40 +
      group.missingDimensions * 30 +
      group.missingVolume * 20 +
      group.unitCount;

    groups.set(roomLabel, group);
  }

  return Array.from(groups.values()).sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.roomLabel.localeCompare(b.roomLabel);
  });
}

export function MovableUnitMeasurementRoute({
  open,
  householdId,
  moveId,
  units,
  onFilterChange,
  onSearchChange,
}: {
  open?: boolean;
  householdId: Id<"households"> | null;
  moveId: Id<"moves"> | null;
  units: readonly MovableUnit[];
  onFilterChange: (value: MovableUnitFilter) => void;
  onSearchChange: (value: string) => void;
}) {
  const groups = buildMovableUnitMeasurementRoute(units);

  function showRoomGap(roomLabel: string, filter: MovableUnitFilter) {
    onSearchChange(roomLabel);
    onFilterChange(filter);
  }

  return (
    <details
      open={open}
      role="group"
      aria-label="Measurement route"
      className="border-b border-border"
    >
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium">
        Measurement route
        <Badge variant={groups.length ? "outline" : "default"}>
          {groups.length
            ? `${groups.length} ${groups.length === 1 ? "room" : "rooms"} with gaps`
            : "all measured"}
        </Badge>
      </summary>
      <p className="text-xs leading-5 text-muted-foreground">
        Work room by room when you have a tape measure or scale. Pick a room
        gap to filter the table to the units worth measuring next.
      </p>
      {groups.length ? (
        <div className="mt-3 grid grid-cols-1 gap-2 lg:grid-cols-2">
          {groups.slice(0, 4).map((group) => (
            <div
              key={group.roomLabel}
              aria-label={`Measurement route for ${group.roomLabel}`}
              className="min-w-0 rounded-md bg-muted/40 p-3 wrap-anywhere"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {group.roomLabel}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    {group.unitCount} movable{" "}
                    {group.unitCount === 1 ? "unit" : "units"} need follow-up
                    {group.examples.length
                      ? `: ${group.examples.join(", ")}`
                      : "."}
                  </p>
                </div>
                <div className="flex flex-wrap justify-end gap-1.5">
                  <Badge variant="outline">
                    {group.unitCount}{" "}
                    {group.unitCount === 1 ? "unit" : "units"}
                  </Badge>
                  <CopyTextButton
                    text={buildMovableUnitRoomFollowUpAssistantPrompt({
                      householdId,
                      moveId,
                      roomLabel: group.roomLabel,
                      units,
                    })}
                    label="Copy room follow-up"
                    ariaLabel={`Copy ${group.roomLabel} measurement follow-up for assistant`}
                  />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {group.missingWeight ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={`Show ${group.roomLabel} weight gaps`}
                    onClick={() => showRoomGap(group.roomLabel, "missingWeight")}
                  >
                    Weight {group.missingWeight}
                  </Button>
                ) : null}
                {group.missingDimensions ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={`Show ${group.roomLabel} size gaps`}
                    onClick={() =>
                      showRoomGap(group.roomLabel, "missingDimensions")
                    }
                  >
                    Size {group.missingDimensions}
                  </Button>
                ) : null}
                {group.missingVolume ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={`Show ${group.roomLabel} volume gaps`}
                    onClick={() => showRoomGap(group.roomLabel, "missingVolume")}
                  >
                    Volume {group.missingVolume}
                  </Button>
                ) : null}
                {group.unassigned ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={`Show ${group.roomLabel} load gaps`}
                    onClick={() => showRoomGap(group.roomLabel, "unassigned")}
                  >
                    Load {group.unassigned}
                  </Button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          The current movable units have the basic measurements and assignments
          needed for rough load planning.
        </p>
      )}
    </details>
  );
}
