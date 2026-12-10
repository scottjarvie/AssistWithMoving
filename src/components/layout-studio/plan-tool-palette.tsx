import { featureKindLabel } from "@/lib/plan-geometry/studio";
import { type ComponentType } from "react";
import {
  Home,
  Clipboard,
  DoorOpen,
  Map,
  MousePointer2,
  PenLine,
  Ruler,
  Shapes,
  Square,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PlanLevel, OpeningKind } from "./plan-workspace-types";
import type {
  StudioDrawingTool as DrawingTool,
  StudioFeatureKind as FeatureKind,
  StudioZoneKind as ZoneKind,
} from "@/lib/plan-geometry/studio";

const indoorFeatureKinds = [
  "stairs",
  "sink",
  "toilet",
  "tub",
  "shower",
  "waterHeater",
  "fireplace",
  "counter",
  "custom",
] as const satisfies readonly FeatureKind[];

const outdoorFeatureKinds = [
  "shed",
  "trampoline",
  "swingSet",
  "picnicTable",
  "grill",
  "raisedBed",
  "acUnit",
  "generator",
  "woodpile",
  "vehicle",
  "rv",
  "trailer",
  "fence",
  "custom",
] as const satisfies readonly FeatureKind[];

const zoneKinds = [
  "driveway",
  "shed",
  "garden",
  "patio",
  "fence",
  "custom",
] as const satisfies readonly ZoneKind[];

export function ToolPalette({
  activeTool,
  onToolChange,
  snapEnabled,
  onSnapChange,
  openingKind,
  onOpeningKindChange,
  featureKind,
  onFeatureKindChange,
  zoneKind,
  onZoneKindChange,
  levelType,
}: {
  activeTool: DrawingTool;
  onToolChange: (tool: DrawingTool) => void;
  snapEnabled: boolean;
  onSnapChange: (enabled: boolean) => void;
  openingKind: OpeningKind;
  onOpeningKindChange: (kind: OpeningKind) => void;
  featureKind: FeatureKind;
  onFeatureKindChange: (kind: FeatureKind) => void;
  zoneKind: ZoneKind;
  onZoneKindChange: (kind: ZoneKind) => void;
  levelType: PlanLevel["levelType"];
}) {
  const tools: Array<{
    tool: DrawingTool;
    label: string;
    icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
    disabled?: boolean;
  }> = [
    { tool: "select", label: "Select (V)", icon: MousePointer2 },
    { tool: "wall", label: "Wall (W)", icon: PenLine },
    { tool: "roomRect", label: "Room rectangle (R)", icon: Square },
    { tool: "roomPolygon", label: "Room polygon", icon: Shapes },
    { tool: "opening", label: "Opening (D)", icon: DoorOpen },
    { tool: "feature", label: "Feature", icon: Home },
    { tool: "annotation", label: "Annotation (T)", icon: Clipboard },
    {
      tool: "zone",
      label: "Outdoor zone",
      icon: Map,
      disabled: levelType !== "outdoor",
    },
  ];

  return (
    <div className="flex gap-2 overflow-x-auto border-b border-border p-2 lg:flex-col lg:overflow-visible lg:border-b-0 lg:border-r">
      {tools.map((item) => (
        <Button
          key={item.tool}
          variant={activeTool === item.tool ? "secondary" : "ghost"}
          size="icon-lg"
          disabled={item.disabled}
          aria-label={item.label}
          title={item.label}
          onClick={() => onToolChange(item.tool)}
        >
          <item.icon className="size-4" aria-hidden />
        </Button>
      ))}
      <div className="mx-1 w-px shrink-0 bg-border lg:mx-0 lg:my-1 lg:h-px lg:w-auto" />
      <Button
        variant={snapEnabled ? "secondary" : "ghost"}
        size="icon-lg"
        aria-label="Toggle snap"
        title="Toggle snap"
        onClick={() => onSnapChange(!snapEnabled)}
      >
        <Ruler className="size-4" aria-hidden />
      </Button>
      {activeTool === "opening" ? (
        <select
          className="h-10 min-w-32 rounded-md border border-input bg-background px-2 text-xs lg:h-8 lg:w-full lg:min-w-0"
          value={openingKind}
          aria-label="Opening kind"
          onChange={(event) =>
            onOpeningKindChange(event.target.value as OpeningKind)
          }
        >
          <option value="door">Door</option>
          <option value="window">Window</option>
          <option value="passage">Passage</option>
        </select>
      ) : null}
      {activeTool === "feature" ? (
        <select
          className="h-10 min-w-36 rounded-md border border-input bg-background px-2 text-xs lg:h-8 lg:w-full lg:min-w-0"
          value={featureKind}
          aria-label="Feature kind"
          onChange={(event) =>
            onFeatureKindChange(event.target.value as FeatureKind)
          }
        >
          <optgroup label="Indoor">
            {indoorFeatureKinds.map((kind) => (
              <option key={kind} value={kind}>
                {featureKindLabel(kind)}
              </option>
            ))}
          </optgroup>
          <optgroup label="Outdoor">
            {outdoorFeatureKinds.map((kind) => (
              <option
                key={kind}
                value={kind}
                disabled={levelType !== "outdoor"}
              >
                {featureKindLabel(kind)}
              </option>
            ))}
          </optgroup>
        </select>
      ) : null}
      {activeTool === "zone" ? (
        <select
          className="h-10 min-w-36 rounded-md border border-input bg-background px-2 text-xs lg:h-8 lg:w-full lg:min-w-0"
          value={zoneKind}
          aria-label="Outdoor zone kind"
          disabled={levelType !== "outdoor"}
          onChange={(event) => onZoneKindChange(event.target.value as ZoneKind)}
        >
          {zoneKinds.map((kind) => (
            <option key={kind} value={kind}>
              {zoneKindLabel(kind)}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
}

function zoneKindLabel(kind: ZoneKind) {
  return kind === "driveway"
    ? "Driveway"
    : kind === "garden"
      ? "Garden"
      : kind === "patio"
        ? "Patio"
        : kind === "shed"
          ? "Shed"
          : kind === "fence"
            ? "Fence"
            : "Custom";
}
