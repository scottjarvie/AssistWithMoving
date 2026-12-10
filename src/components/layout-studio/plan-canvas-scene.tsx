import { memo, useMemo } from "react";

import {
  doorSwingArc,
  pointAlongWall,
  polygonArea,
  polygonCentroid,
  type Point,
  type WallSegment,
} from "@/lib/plan-geometry";
import { type FitIssue } from "@/lib/plan-geometry/fit";
import {
  clamp,
  featureKindLabel,
  fencePostPositions,
  placementCanvasLabel,
  placementFootprint,
  placementMeasurementConfidence,
  pointsAttribute,
} from "@/lib/plan-geometry/studio";
import { formatAreaSquareInches } from "@/lib/plan-geometry/units";
import {
  placementBorderStyle,
  placementCorners,
  groupPlacementChildren,
  totalContainedCount,
  type MeasurementConfidence,
} from "@/lib/plan-placements";
import type {
  PlanEntity,
  PlanLevel,
  PlanPlacement,
  MoveItem,
  UnderlayPhoto,
} from "./plan-workspace-types";
import type {
  StudioFeatureKind as FeatureKind,
  StudioZoneKind as ZoneKind,
} from "@/lib/plan-geometry/studio";

export const PlanCanvasScene = memo(function PlanCanvasScene({
  entities,
  walls,
  placements,
  visiblePlacements,
  items,
  unitSystem,
  selectedIds,
  selectedPlacementIds,
  hoverId,
  hoverPlacementId,
  fitIssues,
  onSelect,
  onPlacementSelect,
  onHover,
  onPlacementHover,
}: {
  entities: PlanEntity[];
  walls: PlanEntity[];
  placements: PlanPlacement[];
  visiblePlacements: PlanPlacement[];
  items: MoveItem[];
  unitSystem: "imperial" | "metric";
  selectedIds: string[];
  selectedPlacementIds: string[];
  hoverId: string | null;
  hoverPlacementId: string | null;
  fitIssues: FitIssue[];
  onSelect: (id: string, additive: boolean) => void;
  onPlacementSelect: (id: string, additive: boolean) => void;
  onHover: (id: string | null) => void;
  onPlacementHover: (id: string | null) => void;
}) {
  const placementChildrenByParent = useMemo(
    () => groupPlacementChildren(placements),
    [placements],
  );
  const itemsById = useMemo(
    () => new Map<string, MoveItem>(items.map((item) => [item._id, item])),
    [items],
  );

  const fitIssuesByPlacement = useMemo(() => {
    const groups = new Map<string, FitIssue[]>();
    for (const issue of fitIssues) {
      const current = groups.get(issue.placementShortId) ?? [];
      current.push(issue);
      groups.set(issue.placementShortId, current);
    }
    return groups;
  }, [fitIssues]);

  const rooms = entities.filter(
    (entity) => entity.entityType === "room" && entity.room,
  );
  const zones = entities.filter(
    (entity) => entity.entityType === "zone" && entity.zone,
  );
  const openings = entities.filter(
    (entity) => entity.entityType === "opening" && entity.opening,
  );
  const features = entities.filter(
    (entity) => entity.entityType === "feature" && entity.feature,
  );
  const annotations = entities.filter(
    (entity) => entity.entityType === "annotation" && entity.annotation,
  );
  return (
    <>
      {rooms.map((entity) => (
        <RoomShape
          key={entity._id}
          entity={entity}
          unitSystem={unitSystem}
          selected={selectedIds.includes(entity._id)}
          hovered={hoverId === entity._id}
          onSelect={onSelect}
          onHover={onHover}
        />
      ))}
      {zones.map((entity) => (
        <ZoneShape
          key={entity._id}
          entity={entity}
          selected={selectedIds.includes(entity._id)}
          hovered={hoverId === entity._id}
          onSelect={onSelect}
          onHover={onHover}
        />
      ))}
      {walls.map((entity) => (
        <WallShape
          key={entity._id}
          entity={entity}
          openings={openings.filter(
            (opening) => opening.opening?.wallShortId === entity.shortId,
          )}
          selected={selectedIds.includes(entity._id)}
          hovered={hoverId === entity._id}
          onSelect={onSelect}
          onHover={onHover}
        />
      ))}
      {openings.map((entity) => (
        <OpeningShape
          key={entity._id}
          entity={entity}
          wall={walls.find(
            (wall) => wall.shortId === entity.opening?.wallShortId,
          )}
          selected={selectedIds.includes(entity._id)}
          hovered={hoverId === entity._id}
          onSelect={onSelect}
          onHover={onHover}
        />
      ))}
      {features.map((entity) => (
        <FeatureShape
          key={entity._id}
          entity={entity}
          selected={selectedIds.includes(entity._id)}
          hovered={hoverId === entity._id}
          onSelect={onSelect}
          onHover={onHover}
        />
      ))}
      {annotations.map((entity) => (
        <AnnotationShape
          key={entity._id}
          entity={entity}
          selected={selectedIds.includes(entity._id)}
          hovered={hoverId === entity._id}
          onSelect={onSelect}
          onHover={onHover}
        />
      ))}
      {visiblePlacements.map((placement) => (
        <PlacementShape
          key={placement._id}
          placement={placement}
          label={placementCanvasLabel(placement, itemsById)}
          confidence={placementMeasurementConfidence(placement, itemsById)}
          childCount={placementChildrenByParent.get(placement._id)?.length ?? 0}
          totalChildCount={totalContainedCount(
            placement._id,
            placementChildrenByParent,
          )}
          warningCount={
            fitIssuesByPlacement
              .get(placement.shortId)
              ?.filter((issue) => issue.severity === "warning").length ?? 0
          }
          selected={selectedPlacementIds.includes(placement._id)}
          hovered={hoverPlacementId === placement._id}
          onSelect={onPlacementSelect}
          onHover={onPlacementHover}
        />
      ))}
    </>
  );
});

function RoomShape({
  entity,
  unitSystem,
  selected,
  hovered,
  onSelect,
  onHover,
}: {
  entity: PlanEntity;
  unitSystem: "imperial" | "metric";
  selected: boolean;
  hovered: boolean;
  onSelect: (entityId: string, additive: boolean) => void;
  onHover: (entityId: string | null) => void;
}) {
  if (!entity.room) {
    return null;
  }

  const centroid = polygonCentroid(entity.room.points);
  const area = polygonArea(entity.room.points);
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={`Select ${entity.shortId} — ${entity.name ?? "Room"}`}
      className="cursor-pointer"
      onClick={(event) => {
        event.stopPropagation();
        onSelect(entity._id, event.shiftKey);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(entity._id, event.shiftKey);
        }
      }}
      onPointerEnter={() => onHover(entity._id)}
      onPointerLeave={() => onHover(null)}
    >
      <polygon
        points={pointsAttribute(entity.room.points)}
        fill={entity.color ?? "var(--muted)"}
        opacity="0.7"
        stroke={
          selected
            ? "var(--primary)"
            : hovered
              ? "var(--accent)"
              : "var(--border)"
        }
        strokeWidth={selected || hovered ? 3 : 1}
      />
      <text
        x={centroid.x}
        y={centroid.y - 4}
        textAnchor="middle"
        className="fill-foreground text-[8px] font-semibold"
      >
        {entity.name ?? entity.shortId}
      </text>
      <text
        x={centroid.x}
        y={centroid.y + 7}
        textAnchor="middle"
        className="fill-muted-foreground text-[6px]"
      >
        {formatAreaSquareInches(area, unitSystem)}
      </text>
    </g>
  );
}

export function PlanUnderlayImage({
  level,
  photo,
  imageUrl,
  calibrating,
}: {
  level: PlanLevel;
  photo: UnderlayPhoto | undefined;
  imageUrl: string | null;
  calibrating: boolean;
}) {
  const underlay = level.underlay;
  if (!underlay || !photo || !imageUrl || !photo.width || !photo.height) {
    return null;
  }

  return (
    <image
      href={imageUrl}
      x="0"
      y="0"
      width={photo.width}
      height={photo.height}
      opacity={calibrating ? 1 : clamp(underlay.opacity, 0.05, 1)}
      pointerEvents="none"
      preserveAspectRatio="xMinYMin meet"
      transform={`translate(${underlay.originX} ${underlay.originY}) rotate(${underlay.rotationDeg}) scale(${underlay.scaleInPerPx})`}
    />
  );
}

export function UnderlayCalibrationOverlay({
  points,
  cursorPoint,
}: {
  points: Point[];
  cursorPoint: Point | null;
}) {
  const preview =
    points.length === 1 && cursorPoint ? [points[0], cursorPoint] : points;

  return (
    <g pointerEvents="none">
      {preview.length === 2 ? (
        <line
          x1={preview[0].x}
          y1={preview[0].y}
          x2={preview[1].x}
          y2={preview[1].y}
          stroke="var(--primary)"
          strokeWidth="2"
          strokeDasharray="6 4"
          vectorEffect="non-scaling-stroke"
        />
      ) : null}
      {preview.map((point, index) => (
        <g key={`${point.x}-${point.y}-${index}`}>
          <circle
            cx={point.x}
            cy={point.y}
            r="5"
            fill="var(--primary)"
            stroke="var(--background)"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
          <text
            x={point.x + 7}
            y={point.y - 7}
            className="fill-primary text-[6px] font-semibold"
            paintOrder="stroke"
            stroke="var(--background)"
            strokeWidth="3"
          >
            {index + 1}
          </text>
        </g>
      ))}
    </g>
  );
}

function ZoneShape({
  entity,
  selected,
  hovered,
  onSelect,
  onHover,
}: {
  entity: PlanEntity;
  selected: boolean;
  hovered: boolean;
  onSelect: (entityId: string, additive: boolean) => void;
  onHover: (entityId: string | null) => void;
}) {
  if (!entity.zone) {
    return null;
  }

  const centroid = polygonCentroid(entity.zone.points);
  const style = zoneVisualStyle(entity.zone.zoneKind, entity.color);
  return (
    <g
      className="cursor-pointer"
      onClick={(event) => {
        event.stopPropagation();
        onSelect(entity._id, event.shiftKey);
      }}
      onPointerEnter={() => onHover(entity._id)}
      onPointerLeave={() => onHover(null)}
    >
      <polygon
        points={pointsAttribute(entity.zone.points)}
        fill={style.fill}
        opacity={style.opacity}
        stroke={
          selected ? "var(--primary)" : hovered ? "var(--accent)" : style.stroke
        }
        strokeDasharray={style.strokeDasharray}
        strokeWidth={selected || hovered ? 4 : 2}
      />
      <text
        x={centroid.x}
        y={centroid.y}
        textAnchor="middle"
        className="fill-foreground text-[8px] font-semibold"
      >
        {entity.name ?? entity.zone.zoneKind}
      </text>
    </g>
  );
}

function WallShape({
  entity,
  openings,
  selected,
  hovered,
  onSelect,
  onHover,
}: {
  entity: PlanEntity;
  openings: PlanEntity[];
  selected: boolean;
  hovered: boolean;
  onSelect: (entityId: string, additive: boolean) => void;
  onHover: (entityId: string | null) => void;
}) {
  if (!entity.wall) {
    return null;
  }

  const wall = entity.wall;
  const length = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);
  const sortedOpenings = openings
    .filter((opening) => opening.opening)
    .map((opening) => opening.opening!)
    .sort((a, b) => a.offsetAlongWallIn - b.offsetAlongWallIn);
  const segments: [number, number][] = [];
  let cursor = 0;
  for (const opening of sortedOpenings) {
    const start = Math.max(0, opening.offsetAlongWallIn);
    const end = Math.min(length, opening.offsetAlongWallIn + opening.widthIn);
    if (start > cursor) {
      segments.push([cursor, start]);
    }
    cursor = Math.max(cursor, end);
  }
  if (cursor < length) {
    segments.push([cursor, length]);
  }

  return (
    <g
      className="cursor-pointer"
      onClick={(event) => {
        event.stopPropagation();
        onSelect(entity._id, event.shiftKey);
      }}
      onPointerEnter={() => onHover(entity._id)}
      onPointerLeave={() => onHover(null)}
    >
      <line
        x1={wall.x1}
        y1={wall.y1}
        x2={wall.x2}
        y2={wall.y2}
        stroke="transparent"
        strokeWidth="12"
        vectorEffect="non-scaling-stroke"
      />
      {selected || hovered ? (
        <line
          x1={wall.x1}
          y1={wall.y1}
          x2={wall.x2}
          y2={wall.y2}
          stroke={selected ? "var(--primary)" : "var(--accent)"}
          strokeWidth={wall.thicknessIn + 5}
          strokeLinecap="butt"
          opacity="0.65"
        />
      ) : null}
      {segments.map(([start, end]) => {
        const p1 = pointAlongWall(wall, start);
        const p2 = pointAlongWall(wall, end);
        return (
          <line
            key={`${start}-${end}`}
            x1={p1.x}
            y1={p1.y}
            x2={p2.x}
            y2={p2.y}
            stroke={entity.color ?? "var(--foreground)"}
            strokeWidth={wall.thicknessIn}
            strokeLinecap="butt"
          />
        );
      })}
    </g>
  );
}

function OpeningShape({
  entity,
  wall,
  selected,
  hovered,
  onSelect,
  onHover,
}: {
  entity: PlanEntity;
  wall: PlanEntity | undefined;
  selected: boolean;
  hovered: boolean;
  onSelect: (entityId: string, additive: boolean) => void;
  onHover: (entityId: string | null) => void;
}) {
  if (!entity.opening || !wall?.wall) {
    return null;
  }

  const opening = entity.opening;
  const wallSegment = wall.wall satisfies WallSegment;
  const start = pointAlongWall(wallSegment, opening.offsetAlongWallIn);
  const end = pointAlongWall(
    wallSegment,
    opening.offsetAlongWallIn + opening.widthIn,
  );
  const arc = doorSwingArc(opening, wallSegment);

  return (
    <g
      className="cursor-pointer"
      onClick={(event) => {
        event.stopPropagation();
        onSelect(entity._id, event.shiftKey);
      }}
      onPointerEnter={() => onHover(entity._id)}
      onPointerLeave={() => onHover(null)}
    >
      <line
        x1={start.x}
        y1={start.y}
        x2={end.x}
        y2={end.y}
        stroke={
          selected
            ? "var(--primary)"
            : hovered
              ? "var(--accent)"
              : opening.kind === "window"
                ? "var(--primary)"
                : "var(--accent)"
        }
        strokeWidth={
          selected || hovered ? 5 : opening.kind === "window" ? 3 : 1.5
        }
      />
      {arc.length ? (
        <polyline
          points={pointsAttribute(arc)}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1.5"
        />
      ) : null}
    </g>
  );
}

function FeatureShape({
  entity,
  selected,
  hovered,
  onSelect,
  onHover,
}: {
  entity: PlanEntity;
  selected: boolean;
  hovered: boolean;
  onSelect: (entityId: string, additive: boolean) => void;
  onHover: (entityId: string | null) => void;
}) {
  if (!entity.feature) {
    return null;
  }

  const feature = entity.feature;
  const style = featureVisualStyle(feature.featureKind, entity.color);
  if (feature.featureKind === "fence") {
    const posts = fencePostPositions(feature.widthIn);
    return (
      <g
        className="cursor-pointer"
        transform={`translate(${feature.x} ${feature.y}) rotate(${feature.rotationDeg})`}
        onClick={(event) => {
          event.stopPropagation();
          onSelect(entity._id, event.shiftKey);
        }}
        onPointerEnter={() => onHover(entity._id)}
        onPointerLeave={() => onHover(null)}
      >
        <line
          x1={-feature.widthIn / 2}
          y1="0"
          x2={feature.widthIn / 2}
          y2="0"
          stroke={
            selected
              ? "var(--primary)"
              : hovered
                ? "var(--accent)"
                : style.stroke
          }
          strokeWidth={selected || hovered ? 4 : 2}
          strokeDasharray="8 5"
        />
        {posts.map((x) => (
          <line
            key={x}
            x1={x}
            y1="-8"
            x2={x}
            y2="8"
            stroke={selected ? "var(--primary)" : style.stroke}
            strokeWidth="2"
          />
        ))}
        <text
          y="-12"
          textAnchor="middle"
          className="fill-foreground text-[5px] font-medium"
        >
          {feature.label ?? entity.name ?? "Fence"}
        </text>
      </g>
    );
  }

  return (
    <g
      className="cursor-pointer"
      transform={`translate(${feature.x} ${feature.y}) rotate(${feature.rotationDeg})`}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(entity._id, event.shiftKey);
      }}
      onPointerEnter={() => onHover(entity._id)}
      onPointerLeave={() => onHover(null)}
    >
      <rect
        x={-feature.widthIn / 2}
        y={-feature.depthIn / 2}
        width={feature.widthIn}
        height={feature.depthIn}
        rx="2"
        fill={style.fill}
        stroke={
          selected ? "var(--primary)" : hovered ? "var(--accent)" : style.stroke
        }
        strokeWidth={selected || hovered ? 3 : 1.5}
      />
      <text
        y="2"
        textAnchor="middle"
        className="fill-foreground text-[5px] font-medium"
      >
        {feature.label ?? entity.name ?? featureKindLabel(feature.featureKind)}
      </text>
    </g>
  );
}

function AnnotationShape({
  entity,
  selected,
  hovered,
  onSelect,
  onHover,
}: {
  entity: PlanEntity;
  selected: boolean;
  hovered: boolean;
  onSelect: (entityId: string, additive: boolean) => void;
  onHover: (entityId: string | null) => void;
}) {
  if (!entity.annotation) {
    return null;
  }

  return (
    <g
      className="cursor-pointer"
      onClick={(event) => {
        event.stopPropagation();
        onSelect(entity._id, event.shiftKey);
      }}
      onPointerEnter={() => onHover(entity._id)}
      onPointerLeave={() => onHover(null)}
    >
      {selected || hovered ? (
        <circle
          cx={entity.annotation.x}
          cy={entity.annotation.y - 2}
          r="5"
          fill={selected ? "var(--primary)" : "var(--accent)"}
          opacity="0.35"
        />
      ) : null}
      <text
        x={entity.annotation.x}
        y={entity.annotation.y}
        className="fill-muted-foreground"
        fontSize={entity.annotation.fontSizeIn ?? 6}
      >
        {entity.annotation.text}
      </text>
    </g>
  );
}

function PlacementShape({
  placement,
  label,
  confidence,
  childCount,
  totalChildCount,
  warningCount,
  selected,
  hovered,
  onSelect,
  onHover,
}: {
  placement: PlanPlacement;
  label: string;
  confidence: MeasurementConfidence | undefined;
  childCount: number;
  totalChildCount: number;
  warningCount: number;
  selected: boolean;
  hovered: boolean;
  onSelect: (placementId: string, additive: boolean) => void;
  onHover: (placementId: string | null) => void;
}) {
  const footprint = placementFootprint(placement);
  const border = placementBorderStyle(footprint, confidence);
  const corners = placementCorners({
    x: placement.x,
    y: placement.y,
    rotationDeg: placement.rotationDeg,
    footprint,
  });
  const canFitLabel = footprint.lengthIn >= Math.max(28, label.length * 3.2);

  return (
    <g
      className="cursor-pointer"
      onClick={(event) => {
        event.stopPropagation();
        onSelect(placement._id, event.shiftKey);
      }}
      onPointerEnter={() => onHover(placement._id)}
      onPointerLeave={() => onHover(null)}
    >
      <polygon
        points={pointsAttribute(corners)}
        fill={placement.color ?? "var(--card)"}
        opacity="0.82"
        stroke={
          selected
            ? "var(--primary)"
            : warningCount
              ? "var(--destructive)"
              : hovered
                ? "var(--accent)"
                : "var(--primary)"
        }
        strokeWidth={selected || hovered ? 3 : 2}
        strokeDasharray={border.dashArray}
      />
      {warningCount ? (
        <polygon
          points={pointsAttribute(corners)}
          fill="none"
          stroke="var(--destructive)"
          strokeWidth="4"
          opacity="0.22"
        />
      ) : null}
      {childCount ? (
        <polygon
          points={pointsAttribute(corners)}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1"
          strokeDasharray="3 3"
          transform={`translate(3 3)`}
        />
      ) : null}
      <text
        x={placement.x}
        y={placement.y + 2}
        textAnchor="middle"
        className="fill-foreground text-[5px] font-semibold"
      >
        {border.marker ?? (canFitLabel ? label : placement.shortId)}
      </text>
      {!canFitLabel && !border.marker ? (
        <text
          x={placement.x}
          y={placement.y + footprint.widthIn / 2 + 8}
          textAnchor="middle"
          className="fill-muted-foreground text-[5px]"
        >
          {label}
        </text>
      ) : null}
      {childCount ? (
        <g
          role="button"
          tabIndex={0}
          aria-label={`${childCount} contained placements, ${totalChildCount} total including nested`}
          transform={`translate(${corners[1]?.x ?? placement.x} ${
            corners[1]?.y ?? placement.y
          })`}
          onClick={(event) => {
            event.stopPropagation();
            onSelect(placement._id, false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onSelect(placement._id, false);
            }
          }}
        >
          <rect
            x="-10"
            y="-10"
            width="20"
            height="14"
            rx="3"
            fill="var(--accent)"
            stroke="var(--background)"
            strokeWidth="1.5"
          />
          <text
            x="0"
            y="-1"
            textAnchor="middle"
            className="fill-accent-foreground text-[5px] font-semibold"
          >
            {childCount}
          </text>
          <title>{`${totalChildCount} total including nested`}</title>
        </g>
      ) : null}
    </g>
  );
}

function zoneVisualStyle(kind: ZoneKind, overrideColor: string | undefined) {
  if (overrideColor) {
    return {
      fill: overrideColor,
      stroke: "var(--accent)",
      strokeDasharray: "8 5",
      opacity: "0.65",
    };
  }

  switch (kind) {
    case "driveway":
      return {
        fill: "url(#plan-zone-driveway)",
        stroke: "var(--muted-foreground)",
        strokeDasharray: "0",
        opacity: "0.9",
      };
    case "garden":
      return {
        fill: "color-mix(in oklab, var(--secondary) 75%, var(--chart-2))",
        stroke: "var(--chart-2)",
        strokeDasharray: "5 4",
        opacity: "0.72",
      };
    case "patio":
      return {
        fill: "url(#plan-zone-patio)",
        stroke: "var(--muted-foreground)",
        strokeDasharray: "0",
        opacity: "0.82",
      };
    case "shed":
      return {
        fill: "color-mix(in oklab, var(--card) 70%, var(--chart-4))",
        stroke: "var(--chart-4)",
        strokeDasharray: "6 3",
        opacity: "0.68",
      };
    case "fence":
      return {
        fill: "transparent",
        stroke: "var(--foreground)",
        strokeDasharray: "2 7",
        opacity: "0.9",
      };
    case "custom":
      return {
        fill: "var(--secondary)",
        stroke: "var(--accent)",
        strokeDasharray: "8 5",
        opacity: "0.65",
      };
  }
}

function featureVisualStyle(
  kind: FeatureKind,
  overrideColor: string | undefined,
) {
  if (overrideColor) {
    return {
      fill: "var(--card)",
      stroke: overrideColor,
    };
  }

  switch (kind) {
    case "shed":
      return {
        fill: "color-mix(in oklab, var(--card) 70%, var(--chart-4))",
        stroke: "var(--chart-4)",
      };
    case "trampoline":
      return {
        fill: "color-mix(in oklab, var(--card) 70%, var(--chart-1))",
        stroke: "var(--chart-1)",
      };
    case "swingSet":
      return {
        fill: "color-mix(in oklab, var(--card) 70%, var(--chart-2))",
        stroke: "var(--chart-2)",
      };
    case "picnicTable":
    case "woodpile":
      return {
        fill: "color-mix(in oklab, var(--card) 70%, var(--chart-3))",
        stroke: "var(--chart-3)",
      };
    case "grill":
    case "generator":
    case "acUnit":
      return {
        fill: "var(--muted)",
        stroke: "var(--muted-foreground)",
      };
    case "raisedBed":
      return {
        fill: "color-mix(in oklab, var(--card) 70%, var(--chart-2))",
        stroke: "var(--chart-2)",
      };
    case "vehicle":
    case "rv":
    case "trailer":
      return {
        fill: "color-mix(in oklab, var(--card) 70%, var(--chart-5))",
        stroke: "var(--chart-5)",
      };
    case "fence":
      return { fill: "transparent", stroke: "var(--foreground)" };
    default:
      return { fill: "var(--card)", stroke: "var(--primary)" };
  }
}
