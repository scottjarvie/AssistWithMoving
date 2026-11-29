import type { Id } from "../../convex/_generated/dataModel";
import type { MovableUnit } from "@/lib/movable-units";

export type MovableUnitFollowUpFilter =
  | "missing"
  | "missingWeight"
  | "missingDimensions"
  | "missingVolume"
  | "unassigned";

export function buildMovableUnitFollowUpAssistantPrompt({
  householdId,
  moveId,
  units,
  maxUnits = 8,
}: {
  householdId?: Id<"households"> | null;
  moveId?: Id<"moves"> | null;
  units: readonly MovableUnit[];
  maxUnits?: number;
}) {
  const followUps = buildMovableUnitFollowUps(units).slice(0, maxUnits);
  const targets = followUps.map(({ unit, followUps }, index) =>
    formatMovableUnitFollowUpTarget(unit, followUps, index + 1),
  );

  return [
    "Open https://movingmanifest.com/ai and help me fill rough-load follow-up gaps for existing Assist With Moving movable units.",
    "Connect with hosted MCP OAuth when available; use a scoped helper key only if this client cannot use OAuth.",
    householdId ? `Household context: ${householdId}.` : "",
    moveId ? `Move context: ${moveId}.` : "",
    "Before changing move data, call agent_workbench, then get_api_context, then get_move_summary or get_agent_context.",
    "Ask me only for the missing weight, dimensions, volume, or load assignment decisions listed below.",
    "When I give values, patch the existing targets with batch_upsert_movable_units. Use apply_assignments only when you are only changing load assignment and need stricter assignment validation.",
    "Do not create replacement boxes or duplicate loose items. Omitted fields should be left unchanged.",
    targets.length
      ? `Current follow-up targets:\n${targets.join("\n")}`
      : "There are no current movable-unit measurement or load follow-ups.",
    "After writing, verify with get_move_summary or get_agent_context and summarize what changed plus any remaining gaps.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildMovableUnitRoomFollowUpAssistantPrompt({
  householdId,
  moveId,
  roomLabel,
  units,
  maxUnits = 8,
}: {
  householdId?: Id<"households"> | null;
  moveId?: Id<"moves"> | null;
  roomLabel: string;
  units: readonly MovableUnit[];
  maxUnits?: number;
}) {
  const roomUnits = units
    .filter((unit) => {
      const unitRoom = unit.roomLabel || "Unassigned room";
      return (
        unitRoom === roomLabel &&
        (unit.missingFields.length > 0 ||
          unit.assignmentState === "unassigned")
      );
    })
    .slice(0, maxUnits);
  const targets = roomUnits.map((unit, index) =>
    formatMovableUnitFollowUpTarget(
      unit,
      visibleMovableUnitFollowUps(unit),
      index + 1,
    ),
  );
  const extraCount = units.filter((unit) => {
    const unitRoom = unit.roomLabel || "Unassigned room";
    return (
      unitRoom === roomLabel &&
      (unit.missingFields.length > 0 ||
        unit.assignmentState === "unassigned")
    );
  }).length - roomUnits.length;

  return [
    "Open https://movingmanifest.com/ai and help me fill rough-load follow-up gaps for one room/source area.",
    "Connect with hosted MCP OAuth when available; use a scoped helper key only if this client cannot use OAuth.",
    householdId ? `Household context: ${householdId}.` : "",
    moveId ? `Move context: ${moveId}.` : "",
    `Room/source area to work through first: ${roomLabel}.`,
    "Before changing move data, call agent_workbench, then get_api_context, then get_move_summary or get_agent_context.",
    "Ask me only for missing weight, dimensions, volume, or load assignment decisions for this room/source area.",
    "When I give values, patch the existing targets with batch_upsert_movable_units. Do not create replacement boxes or duplicate loose items.",
    targets.length
      ? `Current room targets:\n${targets.join("\n")}`
      : "There are no current movable-unit measurement or load follow-ups for this room/source area.",
    extraCount > 0
      ? `${extraCount} more targets exist in this room/source area; read movableUnitSummary.measurementRoute before continuing beyond this list.`
      : "",
    "After writing, verify with get_move_summary or get_agent_context and summarize what changed plus any remaining gaps.",
  ]
    .filter(Boolean)
    .join("\n");
}

function formatMovableUnitFollowUpTarget(
  unit: MovableUnit,
  followUps: readonly string[],
  index: number,
) {
  const target =
    unit.kind === "box"
      ? `kind=box, boxId=${unit.recordId}, code=${unit.label}`
      : `kind=looseItem, itemId=${unit.recordId}`;
  const missingMeasurements = unit.missingFields.length
    ? unit.missingFields.join(", ")
    : "none";
  const assignmentGap =
    unit.assignmentState === "unassigned" ? ", assignment" : "";

  return `${index}. ${unit.kind === "box" ? "Box" : "Loose item"}: ${unit.name} | ${target} | room=${unit.roomLabel} | current load=${unit.assignmentLabel} | missing=${missingMeasurements}${assignmentGap} | visible follow-ups=${followUps.join(", ")}`;
}

export function summarizeMovableUnitReadiness(units: readonly MovableUnit[]) {
  return units.reduce(
    (summary, unit) => {
      if (unit.assignmentState === "unassigned") {
        summary.unassigned += 1;
      }
      if (!unit.missingFields.length && unit.assignmentState !== "unassigned") {
        summary.ready += 1;
      }
      return summary;
    },
    { ready: 0, unassigned: 0 },
  );
}

export function buildMovableUnitFollowUps(units: readonly MovableUnit[]) {
  return units
    .map((unit) => {
      const followUps = visibleMovableUnitFollowUps(unit);
      return {
        unit,
        followUps,
        filter: followUpFilterForUnit(unit),
        priority: movableUnitFollowUpPriority(followUps),
      };
    })
    .filter((entry) => entry.followUps.length)
    .sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.unit.name.localeCompare(b.unit.name);
    })
    .slice(0, 5);
}

export function visibleMovableUnitFollowUps(unit: MovableUnit) {
  return [
    ...unit.followUps,
    ...(unit.assignmentState === "unassigned" ? ["assign load"] : []),
  ];
}

export function movableUnitFollowUpPriority(followUps: readonly string[]) {
  return followUps.reduce((score, followUp) => {
    switch (followUp) {
      case "assign load":
        return score + 50;
      case "add weight":
        return score + 40;
      case "add dimensions":
        return score + 30;
      case "add volume":
        return score + 20;
      case "review assumptions":
        return score + 10;
      case "add contents later":
        return score + 5;
      case "add photo when convenient":
        return score + 3;
      default:
        return score + 1;
    }
  }, 0);
}

export function followUpFilterForUnit(
  unit: MovableUnit,
): MovableUnitFollowUpFilter {
  if (unit.missingFields.includes("weight")) return "missingWeight";
  if (unit.missingFields.includes("dimensions")) return "missingDimensions";
  if (unit.missingFields.includes("volume")) return "missingVolume";
  if (unit.assignmentState === "unassigned") return "unassigned";
  return "missing";
}
