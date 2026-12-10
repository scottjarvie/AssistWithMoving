import { itemDimensionsConfidenceForRead } from "@/lib/inventory-measurements";
import {
  clampOpeningToWall,
  distancePointToSegment,
  polygonArea,
  polygonSelfIntersects,
  type Point,
  type WallSegment,
} from "@/lib/plan-geometry";
import { analyzePlanFit, type FitIssue } from "@/lib/plan-geometry/fit";
import type { WallDisplayName } from "@/lib/plan-geometry/naming";
import {
  formatAreaSquareInches,
  formatLengthInches,
} from "@/lib/plan-geometry/units";
import type { PlanEntityInput, PlanOp } from "@/lib/plan-ops";
import {
  placementCorners,
  placementFootprintFromDimensions,
  type MeasurementConfidence,
  type PlacementDimensions,
} from "@/lib/plan-placements";
import { planTemplateByKey } from "@/lib/plan-templates";

export type StudioViewBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type StudioDrawingTool =
  | "select"
  | "wall"
  | "roomRect"
  | "roomPolygon"
  | "opening"
  | "feature"
  | "annotation"
  | "zone";

export type StudioFeatureKind = NonNullable<
  PlanEntityInput["feature"]
>["featureKind"];

export type StudioZoneKind = NonNullable<PlanEntityInput["zone"]>["zoneKind"];

export type StudioPlanEntity = {
  _id: string;
  shortId: string;
  entityType: PlanEntityInput["entityType"];
  name?: string;
  wall?: PlanEntityInput["wall"];
  room?: PlanEntityInput["room"];
  opening?: PlanEntityInput["opening"];
  feature?: PlanEntityInput["feature"];
  zone?: PlanEntityInput["zone"];
  annotation?: PlanEntityInput["annotation"];
};

export type StudioPlanLevelRef = {
  _id: string;
};

export type StudioPlacementFootprintSource = {
  footprintOverrideIn?: {
    lengthIn: number;
    widthIn: number;
  };
  templateKey?: string;
};

export type StudioPlanPlacement = StudioPlacementFootprintSource & {
  _id: string;
  shortId: string;
  x: number;
  y: number;
  rotationDeg: number;
  zOrder: number;
  locked?: boolean;
  parentPlacementId?: string;
  itemId?: string;
  boxId?: string;
  plannedItemId?: string;
};

export type StudioMoveItem = {
  _id: string;
  name: string;
  dimensionsIn?: PlacementDimensions;
  dimensionsConfidence?: MeasurementConfidence;
};

export type StudioMoveBoxRow = {
  box: {
    _id: string;
    code: string;
    label?: string;
    dimensionsIn?: PlacementDimensions;
  };
};

export type StudioEditDraft<TEntity extends StudioPlanEntity = StudioPlanEntity> =
  | {
      entity: TEntity;
      mode: "wallStart" | "wallEnd";
      current: Point;
    }
  | {
      entity: TEntity;
      mode: "wallMove";
      origin: Point;
      current: Point;
    }
  | {
      entity: TEntity;
      mode: "roomVertex" | "zoneVertex" | "roomVertexInsert" | "zoneVertexInsert";
      vertexIndex: number;
      current: Point;
    }
  | {
      entity: TEntity;
      mode: "feature" | "annotation";
      current: Point;
    }
  | {
      entity: TEntity;
      mode: "featureResize" | "featureRotate";
      current: Point;
    }
  | {
      entity: TEntity;
      mode: "openingCenter" | "openingStart" | "openingEnd";
      wall: WallSegment;
      current: Point;
    };

export type StudioPlacementEditDraft<
  TPlacement extends StudioPlanPlacement = StudioPlanPlacement,
> =
  | {
      placement: TPlacement;
      mode: "placementMove";
      origin: Point;
      current: Point;
    }
  | {
      placement: TPlacement;
      mode: "placementRotate";
      current: Point;
    };

export function entityBounds(entities: readonly StudioPlanEntity[]): StudioViewBox {
  const points: Point[] = [];
  for (const entity of entities) {
    if (entity.wall) {
      points.push(
        { x: entity.wall.x1, y: entity.wall.y1 },
        { x: entity.wall.x2, y: entity.wall.y2 },
      );
    }
    if (entity.room) {
      points.push(...entity.room.points);
    }
    if (entity.zone) {
      points.push(...entity.zone.points);
    }
    if (entity.feature) {
      points.push({ x: entity.feature.x, y: entity.feature.y });
    }
    if (entity.annotation) {
      points.push({ x: entity.annotation.x, y: entity.annotation.y });
    }
  }

  if (!points.length) {
    return { x: -96, y: -96, width: 384, height: 288 };
  }

  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const margin = 48;
  const minX = Math.min(...xs) - margin;
  const maxX = Math.max(...xs) + margin;
  const minY = Math.min(...ys) - margin;
  const maxY = Math.max(...ys) + margin;
  return {
    x: minX,
    y: minY,
    width: Math.max(240, maxX - minX),
    height: Math.max(180, maxY - minY),
  };
}

export function buildFitReport<
  TEntity extends StudioPlanEntity,
  TPlacement extends StudioPlanPlacement,
  TItem extends StudioMoveItem,
  TBoxRow extends StudioMoveBoxRow,
>({
  entities,
  placements,
  items,
  boxes,
}: {
  entities: readonly TEntity[];
  placements: readonly TPlacement[];
  items: readonly TItem[];
  boxes: readonly TBoxRow[];
}) {
  const itemsById = new globalThis.Map<string, TItem>(
    items.map((item) => [item._id, item]),
  );
  const boxesById = new globalThis.Map<string, TBoxRow>(
    boxes.map((row) => [row.box._id, row]),
  );

  return analyzePlanFit({
    placements: placements
      .filter((placement) => !placement.parentPlacementId)
      .map((placement) => ({
        shortId: placement.shortId,
        label: fitPlacementLabel(placement, itemsById, boxesById),
        x: placement.x,
        y: placement.y,
        rotationDeg: placement.rotationDeg,
        footprint: placementFootprint(placement),
        dimensions: fitPlacementDimensions(placement, itemsById, boxesById),
      })),
    rooms: entities
      .filter((entity) => entity.room)
      .map((entity) => ({
        shortId: entity.shortId,
        name: entity.name,
        points: entity.room!.points,
      })),
    walls: entities
      .filter((entity) => entity.wall)
      .map((entity) => ({
        shortId: entity.shortId,
        wall: entity.wall!,
      })),
    openings: entities
      .filter((entity) => entity.opening)
      .map((entity) => ({
        shortId: entity.shortId,
        wallShortId: entity.opening!.wallShortId,
        widthIn: entity.opening!.widthIn,
        kind: entity.opening!.kind,
      })),
  });
}

export function fitPlacementLabel(
  placement: StudioPlanPlacement,
  itemsById: ReadonlyMap<string, StudioMoveItem>,
  boxesById: ReadonlyMap<string, StudioMoveBoxRow>,
) {
  const template = planTemplateByKey(placement.templateKey);
  if (template) {
    return template.label;
  }
  if (placement.itemId) {
    return itemsById.get(placement.itemId)?.name ?? placement.shortId;
  }
  if (placement.boxId) {
    const box = boxesById.get(placement.boxId)?.box;
    return box ? (box.label ? `${box.code} ${box.label}` : box.code) : placement.shortId;
  }
  return placement.shortId;
}

export function fitPlacementDimensions(
  placement: StudioPlanPlacement,
  itemsById: ReadonlyMap<string, StudioMoveItem>,
  boxesById: ReadonlyMap<string, StudioMoveBoxRow>,
) {
  const template = planTemplateByKey(placement.templateKey);
  if (template) {
    return {
      lengthIn: template.lengthIn,
      widthIn: template.widthIn,
      heightIn: template.heightIn,
    };
  }
  if (placement.itemId) {
    return itemsById.get(placement.itemId)?.dimensionsIn;
  }
  if (placement.boxId) {
    return boxesById.get(placement.boxId)?.box.dimensionsIn;
  }
  return placement.footprintOverrideIn;
}

export function groupFitIssuesByRoom(issues: FitIssue[]) {
  const groups = new globalThis.Map<string, FitIssue[]>();
  for (const issue of issues) {
    const current = groups.get(issue.roomLabel) ?? [];
    current.push(issue);
    groups.set(issue.roomLabel, current);
  }
  return Array.from(groups.entries());
}

export function placementFootprint(placement: StudioPlacementFootprintSource) {
  const template = planTemplateByKey(placement.templateKey);
  return placement.footprintOverrideIn
    ? {
        lengthIn: placement.footprintOverrideIn.lengthIn,
        widthIn: placement.footprintOverrideIn.widthIn,
        measured: true,
      }
    : placementFootprintFromDimensions(
        template
          ? {
              lengthIn: template.lengthIn,
              widthIn: template.widthIn,
              heightIn: template.heightIn,
            }
          : undefined,
      );
}

export function placementMeasurementConfidence(
  placement: StudioPlanPlacement,
  itemsById: ReadonlyMap<string, StudioMoveItem>,
): MeasurementConfidence | undefined {
  if (placement.templateKey) {
    return "medium";
  }
  if (placement.itemId) {
    const item = itemsById.get(placement.itemId);
    const dimensionsConfidence = itemDimensionsConfidenceForRead({
      dimensionsIn: item?.dimensionsIn,
      dimensionsConfidence: item?.dimensionsConfidence,
    });
    if (dimensionsConfidence) {
      return dimensionsConfidence;
    }
    return placement.footprintOverrideIn ? "medium" : "none";
  }
  return placement.footprintOverrideIn ? "manual" : "none";
}

export function placementCanvasLabel(
  placement: StudioPlanPlacement,
  itemsById: ReadonlyMap<string, StudioMoveItem>,
) {
  const template = planTemplateByKey(placement.templateKey);
  if (template) {
    return template.label;
  }
  if (placement.itemId) {
    return itemsById.get(placement.itemId)?.name ?? placement.shortId;
  }
  return placement.shortId;
}

export function parentPlacementAtPoint<TPlacement extends StudioPlanPlacement>(
  point: Point,
  placements: readonly TPlacement[],
): TPlacement | undefined {
  return [...placements]
    .filter((placement) => !placement.parentPlacementId)
    .sort((a, b) => b.zOrder - a.zOrder)
    .find((placement) => pointInsidePlacement(point, placement));
}

export function pointInsidePlacement(
  point: Point,
  placement: StudioPlanPlacement,
) {
  return pointInStudioPolygon(
    point,
    placementCorners({
      x: placement.x,
      y: placement.y,
      rotationDeg: placement.rotationDeg,
      footprint: placementFootprint(placement),
    }),
  );
}

// Layout Studio ray-casting point-in-polygon check (half-open screen-coordinate
// boundary: left/top edges return true, right/bottom edges return false).
// Kept distinct from the boundary-inclusive `pointInPolygon` in `@/lib/plan-geometry`.
export function pointInStudioPolygon(point: Point, polygon: Point[]) {
  let inside = false;
  for (
    let index = 0, previousIndex = polygon.length - 1;
    index < polygon.length;
    previousIndex = index, index += 1
  ) {
    const current = polygon[index]!;
    const previous = polygon[previousIndex]!;
    const crosses =
      current.y > point.y !== previous.y > point.y &&
      point.x <
        ((previous.x - current.x) * (point.y - current.y)) /
          (previous.y - current.y) +
          current.x;
    if (crosses) {
      inside = !inside;
    }
  }
  return inside;
}

export function besidePlacementPoint(parent: StudioPlanPlacement): Point {
  const footprint = placementFootprint(parent);
  return {
    x: parent.x + footprint.lengthIn / 2 + 36,
    y: parent.y + footprint.widthIn / 2 + 36,
  };
}

export function pointNearPolygonStart(
  point: Point,
  points: Point[],
  viewBox: StudioViewBox,
) {
  const start = points[0];
  if (!start) {
    return false;
  }
  const closeThresholdIn = Math.max(6, viewBox.width / 120);
  return Math.hypot(point.x - start.x, point.y - start.y) <= closeThresholdIn;
}

export function footprintOverrideFromDimensions(
  dimensions: PlacementDimensions | undefined,
) {
  const footprint = placementFootprintFromDimensions(dimensions);
  if (!footprint.measured) {
    return undefined;
  }
  return {
    lengthIn: footprint.lengthIn,
    widthIn: footprint.widthIn,
  };
}

export function placementDisplayLabel(placement: StudioPlanPlacement) {
  const template = planTemplateByKey(placement.templateKey);
  return `${placement.shortId} — ${template?.label ?? "Placement"}`;
}

export function placementMetric(
  placement: StudioPlanPlacement,
  unitSystem: "imperial" | "metric",
) {
  const footprint = placementFootprint(placement);
  const suffix = footprint.measured ? "" : " estimate";
  return `${formatLengthInches(
    footprint.lengthIn,
    unitSystem,
  )} x ${formatLengthInches(footprint.widthIn, unitSystem)}${suffix}`;
}

export function placementEditDraftToOp(
  draft: StudioPlacementEditDraft,
): PlanOp | null {
  if (draft.placement.locked) {
    return null;
  }

  if (draft.mode === "placementMove") {
    const delta = {
      x: draft.current.x - draft.origin.x,
      y: draft.current.y - draft.origin.y,
    };
    return {
      type: "movePlacement",
      placementId: draft.placement._id,
      x: draft.placement.x + delta.x,
      y: draft.placement.y + delta.y,
      rotationDeg: draft.placement.rotationDeg,
    };
  }

  const angle = radiansToDegrees(
    Math.atan2(
      draft.current.y - draft.placement.y,
      draft.current.x - draft.placement.x,
    ),
  );
  return {
    type: "movePlacement",
    placementId: draft.placement._id,
    x: draft.placement.x,
    y: draft.placement.y,
    rotationDeg: normalizeDegrees(angle + 90),
  };
}

export function rotatePoint(
  point: Point,
  origin: Point,
  rotationDeg: number,
): Point {
  const radians = degreesToRadians(rotationDeg);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  return {
    x: origin.x + dx * cos - dy * sin,
    y: origin.y + dx * sin + dy * cos,
  };
}

export function pointsAttribute(points: readonly Point[]) {
  return points.map((point) => `${point.x},${point.y}`).join(" ");
}

export function rectanglePoints(start: Point, end: Point) {
  return [
    start,
    { x: end.x, y: start.y },
    end,
    { x: start.x, y: end.y },
  ];
}

export function midpoint(start: Point, end: Point): Point {
  return {
    x: (start.x + end.x) / 2,
    y: (start.y + end.y) / 2,
  };
}

export function measurementLabel(
  start: Point,
  end: Point,
  unitSystem: "imperial" | "metric",
) {
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  const angle = normalizeDegrees(
    radiansToDegrees(Math.atan2(end.y - start.y, end.x - start.x)),
  );
  return `${formatLengthInches(length, unitSystem)} @ ${Math.round(angle)}deg`;
}

export function editDraftOrthogonalOrigin(draft: StudioEditDraft): Point | null {
  if (draft.mode === "wallStart" && draft.entity.wall) {
    return { x: draft.entity.wall.x2, y: draft.entity.wall.y2 };
  }
  if (draft.mode === "wallEnd" && draft.entity.wall) {
    return { x: draft.entity.wall.x1, y: draft.entity.wall.y1 };
  }
  if (draft.mode === "wallMove") {
    return draft.origin;
  }
  return null;
}

export function featureLocalToWorld(
  feature: NonNullable<StudioPlanEntity["feature"]>,
  point: Point,
): Point {
  const radians = degreesToRadians(feature.rotationDeg);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    x: feature.x + point.x * cos - point.y * sin,
    y: feature.y + point.x * sin + point.y * cos,
  };
}

export function featureWorldToLocal(
  feature: NonNullable<StudioPlanEntity["feature"]>,
  point: Point,
): Point {
  const radians = degreesToRadians(-feature.rotationDeg);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = point.x - feature.x;
  const dy = point.y - feature.y;
  return {
    x: dx * cos - dy * sin,
    y: dx * sin + dy * cos,
  };
}

export function polygonCreateOp(
  activeTool: StudioDrawingTool,
  level: StudioPlanLevelRef,
  points: Point[],
  zoneKind: StudioZoneKind,
): PlanOp {
  if (activeTool === "zone") {
    return {
      type: "createEntity",
      entity: {
        levelId: level._id,
        entityType: "zone",
        zone: {
          points,
          zoneKind,
        },
      },
    };
  }

  return {
    type: "createEntity",
    entity: {
      levelId: level._id,
      entityType: "room",
      room: { points },
    },
  };
}

export function editDraftToOp(draft: StudioEditDraft): PlanOp | null {
  switch (draft.mode) {
    case "wallStart":
      if (!draft.entity.wall) return null;
      if (
        Math.hypot(
          draft.entity.wall.x2 - draft.current.x,
          draft.entity.wall.y2 - draft.current.y,
        ) < 1
      ) {
        return null;
      }
      return {
        type: "updateEntity",
        entityId: draft.entity._id,
        patch: {
          wall: {
            ...draft.entity.wall,
            x1: draft.current.x,
            y1: draft.current.y,
          },
        },
      };
    case "wallEnd":
      if (!draft.entity.wall) return null;
      if (
        Math.hypot(
          draft.current.x - draft.entity.wall.x1,
          draft.current.y - draft.entity.wall.y1,
        ) < 1
      ) {
        return null;
      }
      return {
        type: "updateEntity",
        entityId: draft.entity._id,
        patch: {
          wall: {
            ...draft.entity.wall,
            x2: draft.current.x,
            y2: draft.current.y,
          },
        },
      };
    case "wallMove": {
      if (!draft.entity.wall) return null;
      const delta = {
        x: draft.current.x - draft.origin.x,
        y: draft.current.y - draft.origin.y,
      };
      return {
        type: "updateEntity",
        entityId: draft.entity._id,
        patch: {
          wall: {
            ...draft.entity.wall,
            x1: draft.entity.wall.x1 + delta.x,
            y1: draft.entity.wall.y1 + delta.y,
            x2: draft.entity.wall.x2 + delta.x,
            y2: draft.entity.wall.y2 + delta.y,
          },
        },
      };
    }
    case "roomVertex": {
      if (!draft.entity.room) return null;
      const points = draft.entity.room.points.map((point, index) =>
        index === draft.vertexIndex ? draft.current : point,
      );
      if (polygonSelfIntersects(points)) return null;
      return {
        type: "updateEntity",
        entityId: draft.entity._id,
        patch: { room: { ...draft.entity.room, points } },
      };
    }
    case "roomVertexInsert": {
      if (!draft.entity.room) return null;
      const points = [
        ...draft.entity.room.points.slice(0, draft.vertexIndex),
        draft.current,
        ...draft.entity.room.points.slice(draft.vertexIndex),
      ];
      if (polygonSelfIntersects(points)) return null;
      return {
        type: "updateEntity",
        entityId: draft.entity._id,
        patch: { room: { ...draft.entity.room, points } },
      };
    }
    case "zoneVertex": {
      if (!draft.entity.zone) return null;
      const points = draft.entity.zone.points.map((point, index) =>
        index === draft.vertexIndex ? draft.current : point,
      );
      if (polygonSelfIntersects(points)) return null;
      return {
        type: "updateEntity",
        entityId: draft.entity._id,
        patch: { zone: { ...draft.entity.zone, points } },
      };
    }
    case "zoneVertexInsert": {
      if (!draft.entity.zone) return null;
      const points = [
        ...draft.entity.zone.points.slice(0, draft.vertexIndex),
        draft.current,
        ...draft.entity.zone.points.slice(draft.vertexIndex),
      ];
      if (polygonSelfIntersects(points)) return null;
      return {
        type: "updateEntity",
        entityId: draft.entity._id,
        patch: { zone: { ...draft.entity.zone, points } },
      };
    }
    case "feature":
      if (!draft.entity.feature) return null;
      return {
        type: "updateEntity",
        entityId: draft.entity._id,
        patch: {
          feature: {
            ...draft.entity.feature,
            x: draft.current.x,
            y: draft.current.y,
          },
        },
      };
    case "featureResize": {
      if (!draft.entity.feature) return null;
      const local = featureWorldToLocal(draft.entity.feature, draft.current);
      return {
        type: "updateEntity",
        entityId: draft.entity._id,
        patch: {
          feature: {
            ...draft.entity.feature,
            widthIn: Math.max(6, Math.abs(local.x) * 2),
            depthIn: Math.max(6, Math.abs(local.y) * 2),
          },
        },
      };
    }
    case "featureRotate": {
      if (!draft.entity.feature) return null;
      const angle =
        radiansToDegrees(
          Math.atan2(
            draft.current.y - draft.entity.feature.y,
            draft.current.x - draft.entity.feature.x,
          ),
        ) + 90;
      return {
        type: "updateEntity",
        entityId: draft.entity._id,
        patch: {
          feature: {
            ...draft.entity.feature,
            rotationDeg: normalizeDegrees(angle),
          },
        },
      };
    }
    case "annotation":
      if (!draft.entity.annotation) return null;
      return {
        type: "updateEntity",
        entityId: draft.entity._id,
        patch: {
          annotation: {
            ...draft.entity.annotation,
            x: draft.current.x,
            y: draft.current.y,
          },
        },
      };
    case "openingCenter":
    case "openingStart":
    case "openingEnd": {
      if (!draft.entity.opening) return null;
      const opening = draft.entity.opening;
      const clampedOpening = clampOpeningToWall({
        opening,
        wall: draft.wall,
        point: draft.current,
        mode:
          draft.mode === "openingCenter"
            ? "center"
            : draft.mode === "openingStart"
              ? "start"
              : "end",
      });
      if (!clampedOpening) return null;

      return {
        type: "updateEntity",
        entityId: draft.entity._id,
        patch: {
          opening: clampedOpening,
        },
      };
    }
  }
}

export function nearestWall<TEntity extends StudioPlanEntity>(
  point: Point,
  walls: readonly TEntity[],
  viewBox: StudioViewBox,
): TEntity | null {
  const maxDistance = Math.max(10, viewBox.width / 80);
  let best: { wall: TEntity; distance: number } | null = null;
  for (const wall of walls) {
    if (!wall.wall) {
      continue;
    }
    const distance = distancePointToSegment(
      point,
      { x: wall.wall.x1, y: wall.wall.y1 },
      { x: wall.wall.x2, y: wall.wall.y2 },
    );
    if (distance <= maxDistance && (!best || distance < best.distance)) {
      best = { wall, distance };
    }
  }
  return best?.wall ?? null;
}

export function featureKindLabel(kind: StudioFeatureKind) {
  switch (kind) {
    case "waterHeater":
      return "Water heater";
    case "swingSet":
      return "Swing set";
    case "picnicTable":
      return "Picnic table";
    case "raisedBed":
      return "Raised bed";
    case "acUnit":
      return "AC unit";
    default:
      return kind;
  }
}

export function defaultFeatureSize(featureKind: StudioFeatureKind) {
  switch (featureKind) {
    case "stairs":
      return { widthIn: 42, depthIn: 96, heightIn: 96 };
    case "tub":
      return { widthIn: 60, depthIn: 30, heightIn: 24 };
    case "shower":
      return { widthIn: 36, depthIn: 36, heightIn: 84 };
    case "counter":
      return { widthIn: 48, depthIn: 24, heightIn: 36 };
    case "fireplace":
      return { widthIn: 48, depthIn: 18, heightIn: 48 };
    case "waterHeater":
      return { widthIn: 24, depthIn: 24, heightIn: 60 };
    case "shed":
      return { widthIn: 96, depthIn: 120, heightIn: 96 };
    case "trampoline":
      return { widthIn: 144, depthIn: 144, heightIn: 36 };
    case "swingSet":
      return { widthIn: 144, depthIn: 96, heightIn: 96 };
    case "picnicTable":
      return { widthIn: 72, depthIn: 60, heightIn: 30 };
    case "grill":
      return { widthIn: 48, depthIn: 24, heightIn: 48 };
    case "raisedBed":
      return { widthIn: 96, depthIn: 48, heightIn: 18 };
    case "acUnit":
      return { widthIn: 36, depthIn: 36, heightIn: 36 };
    case "generator":
      return { widthIn: 36, depthIn: 24, heightIn: 24 };
    case "woodpile":
      return { widthIn: 72, depthIn: 24, heightIn: 48 };
    case "vehicle":
      return { widthIn: 180, depthIn: 70, heightIn: 60 };
    case "rv":
      return { widthIn: 312, depthIn: 96, heightIn: 132 };
    case "trailer":
      return { widthIn: 192, depthIn: 84, heightIn: 96 };
    case "fence":
      return { widthIn: 96, depthIn: 2, heightIn: 60 };
    case "sink":
    case "toilet":
    case "custom":
      return { widthIn: 30, depthIn: 24, heightIn: 30 };
  }
}

export function fencePostPositions(widthIn: number) {
  const spacing = 24;
  const count = Math.max(2, Math.floor(widthIn / spacing) + 1);
  const start = -widthIn / 2;
  const step = widthIn / (count - 1);
  return Array.from({ length: count }, (_, index) => start + index * step);
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function degreesToRadians(degrees: number) {
  return (degrees * Math.PI) / 180;
}

export function radiansToDegrees(radians: number) {
  return (radians * 180) / Math.PI;
}

export function normalizeDegrees(degrees: number) {
  return ((degrees % 360) + 360) % 360;
}

export function planOpErrorMessage(error: unknown) {
  if (error instanceof Error) {
    try {
      const parsed = JSON.parse(error.message) as { reason?: unknown };
      if (typeof parsed.reason === "string" && parsed.reason.trim()) {
        return parsed.reason;
      }
    } catch {
      // Fall through to the normal error message.
    }
    if (error.message.trim()) {
      return error.message;
    }
  }
  return "Layout change could not be applied.";
}

export function displayLabel(
  entity: StudioPlanEntity,
  wallNames: ReadonlyMap<string, WallDisplayName>,
) {
  if (entity.entityType === "wall") {
    return wallNames.get(entity.shortId)?.copyLabel ?? entity.shortId;
  }

  return `${entity.shortId} — ${autoEntityLabel(entity, wallNames)}`;
}

export function autoEntityLabel(
  entity: StudioPlanEntity,
  wallNames: ReadonlyMap<string, WallDisplayName>,
) {
  if (entity.name?.trim()) {
    return entity.name;
  }
  if (entity.entityType === "wall") {
    return wallNames.get(entity.shortId)?.label ?? entity.shortId;
  }
  if (entity.entityType === "room") {
    return `Room ${entity.shortId.replace(/^\D+/, "") || entity.shortId}`;
  }
  if (entity.opening) {
    return entity.opening.kind;
  }
  if (entity.feature) {
    return entity.feature.featureKind;
  }
  if (entity.zone) {
    return entity.zone.zoneKind;
  }
  return entity.entityType;
}

export function entityMetric(
  entity: StudioPlanEntity,
  unitSystem: "imperial" | "metric",
) {
  if (entity.wall) {
    return formatLengthInches(
      Math.hypot(entity.wall.x2 - entity.wall.x1, entity.wall.y2 - entity.wall.y1),
      unitSystem,
    );
  }
  if (entity.room) {
    return formatAreaSquareInches(polygonArea(entity.room.points), unitSystem);
  }
  if (entity.zone) {
    return formatAreaSquareInches(polygonArea(entity.zone.points), unitSystem);
  }
  if (entity.feature) {
    return `${formatLengthInches(
      entity.feature.widthIn,
      unitSystem,
    )} x ${formatLengthInches(entity.feature.depthIn, unitSystem)}`;
  }
  if (entity.opening) {
    return formatLengthInches(entity.opening.widthIn, unitSystem);
  }
  return null;
}
