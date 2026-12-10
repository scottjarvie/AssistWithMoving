import { pointAlongWall } from "@/lib/plan-geometry";
import {
  placementFootprint,
  pointsAttribute,
} from "@/lib/plan-geometry/studio";
import { placementCorners } from "@/lib/plan-placements";
import {
  type ProposalEntity,
  type ProposalPlacement,
  type ProposalPreview,
} from "@/lib/plan-proposals";
import type { PlanEntity, PlanPlacement } from "./plan-workspace-types";

export { simulatePlanProposal } from "@/lib/plan-proposals";

type GhostEntity = PlanEntity | ProposalEntity;
type GhostPlacement = PlanPlacement | ProposalPlacement;
type ProposalGhostTone = "create" | "update" | "delete";

export function ProposalGhostOverlay({
  levelId,
  entities,
  placements,
  preview,
}: {
  levelId: string;
  entities: PlanEntity[];
  placements: PlanPlacement[];
  preview: ProposalPreview;
}) {
  const createdEntityIds = new Set(preview.createdEntityIds);
  const updatedEntityIds = new Set(preview.updatedEntityIds);
  const deletedEntityIds = new Set(preview.deletedEntityIds);
  const createdPlacementIds = new Set(preview.createdPlacementIds);
  const updatedPlacementIds = new Set(preview.updatedPlacementIds);
  const deletedPlacementIds = new Set(preview.deletedPlacementIds);
  const currentDeletedEntities = entities.filter((entity) =>
    deletedEntityIds.has(entity._id),
  );
  const nextEntities = preview.entities.filter(
    (entity) =>
      entity.levelId === levelId &&
      (createdEntityIds.has(entity._id) || updatedEntityIds.has(entity._id)),
  );
  const currentDeletedPlacements = placements.filter((placement) =>
    deletedPlacementIds.has(placement._id),
  );
  const nextPlacements = preview.placements.filter(
    (placement) =>
      placement.levelId === levelId &&
      (createdPlacementIds.has(placement._id) ||
        updatedPlacementIds.has(placement._id)),
  );
  const walls = [...entities, ...preview.entities].filter(
    (entity) => entity.entityType === "wall" && entity.wall,
  );

  if (
    !currentDeletedEntities.length &&
    !nextEntities.length &&
    !currentDeletedPlacements.length &&
    !nextPlacements.length
  ) {
    return null;
  }

  return (
    <g pointerEvents="none">
      {currentDeletedEntities.map((entity) => (
        <ProposalGhostEntityShape
          key={`proposal-delete-entity-${entity._id}`}
          entity={entity}
          walls={walls}
          tone="delete"
        />
      ))}
      {currentDeletedPlacements.map((placement) => (
        <ProposalGhostPlacementShape
          key={`proposal-delete-placement-${placement._id}`}
          placement={placement}
          tone="delete"
        />
      ))}
      {nextEntities.map((entity) => (
        <ProposalGhostEntityShape
          key={`proposal-next-entity-${entity._id}`}
          entity={entity}
          walls={walls}
          tone={createdEntityIds.has(entity._id) ? "create" : "update"}
        />
      ))}
      {nextPlacements.map((placement) => (
        <ProposalGhostPlacementShape
          key={`proposal-next-placement-${placement._id}`}
          placement={placement}
          tone={createdPlacementIds.has(placement._id) ? "create" : "update"}
        />
      ))}
    </g>
  );
}

function ProposalGhostEntityShape({
  entity,
  walls,
  tone,
}: {
  entity: GhostEntity;
  walls: GhostEntity[];
  tone: ProposalGhostTone;
}) {
  const stroke = proposalGhostStroke(tone);
  const fill = tone === "delete" ? "var(--destructive)" : stroke;

  if (entity.room) {
    return (
      <polygon
        points={pointsAttribute(entity.room.points)}
        fill={fill}
        opacity={tone === "delete" ? "0.1" : "0.16"}
        stroke={stroke}
        strokeWidth="3"
        strokeDasharray={tone === "delete" ? "3 4" : "9 5"}
        vectorEffect="non-scaling-stroke"
      />
    );
  }

  if (entity.zone) {
    return (
      <polygon
        points={pointsAttribute(entity.zone.points)}
        fill={fill}
        opacity={tone === "delete" ? "0.1" : "0.14"}
        stroke={stroke}
        strokeWidth="3"
        strokeDasharray={tone === "delete" ? "3 4" : "9 5"}
        vectorEffect="non-scaling-stroke"
      />
    );
  }

  if (entity.wall) {
    return (
      <line
        x1={entity.wall.x1}
        y1={entity.wall.y1}
        x2={entity.wall.x2}
        y2={entity.wall.y2}
        stroke={stroke}
        strokeWidth={entity.wall.thicknessIn + 5}
        strokeLinecap="butt"
        strokeDasharray={tone === "delete" ? "3 4" : "9 5"}
        opacity={tone === "delete" ? "0.55" : "0.7"}
      />
    );
  }

  if (entity.opening) {
    const wall = walls.find(
      (candidate) => candidate.shortId === entity.opening?.wallShortId,
    )?.wall;
    if (!wall) {
      return null;
    }
    const start = pointAlongWall(wall, entity.opening.offsetAlongWallIn);
    const end = pointAlongWall(
      wall,
      entity.opening.offsetAlongWallIn + entity.opening.widthIn,
    );
    return (
      <line
        x1={start.x}
        y1={start.y}
        x2={end.x}
        y2={end.y}
        stroke={stroke}
        strokeWidth="7"
        strokeDasharray={tone === "delete" ? "3 4" : "9 5"}
        opacity="0.72"
      />
    );
  }

  if (entity.feature) {
    return (
      <rect
        x={-entity.feature.widthIn / 2}
        y={-entity.feature.depthIn / 2}
        width={entity.feature.widthIn}
        height={entity.feature.depthIn}
        transform={`translate(${entity.feature.x} ${entity.feature.y}) rotate(${entity.feature.rotationDeg})`}
        fill={fill}
        opacity={tone === "delete" ? "0.12" : "0.18"}
        stroke={stroke}
        strokeWidth="3"
        strokeDasharray={tone === "delete" ? "3 4" : "9 5"}
        vectorEffect="non-scaling-stroke"
      />
    );
  }

  if (entity.annotation) {
    return (
      <text
        x={entity.annotation.x}
        y={entity.annotation.y}
        className="font-semibold"
        fill={stroke}
        fontSize={entity.annotation.fontSizeIn ?? 7}
        opacity="0.82"
        paintOrder="stroke"
        stroke="var(--background)"
        strokeWidth="3"
      >
        {entity.annotation.text}
      </text>
    );
  }

  return null;
}

function ProposalGhostPlacementShape({
  placement,
  tone,
}: {
  placement: GhostPlacement;
  tone: ProposalGhostTone;
}) {
  const stroke = proposalGhostStroke(tone);
  const footprint = placementFootprint(placement);
  const corners = placementCorners({
    x: placement.x,
    y: placement.y,
    rotationDeg: placement.rotationDeg,
    footprint,
  });

  return (
    <g>
      <polygon
        points={pointsAttribute(corners)}
        fill={stroke}
        opacity={tone === "delete" ? "0.1" : "0.18"}
        stroke={stroke}
        strokeWidth="3"
        strokeDasharray={tone === "delete" ? "3 4" : "9 5"}
        vectorEffect="non-scaling-stroke"
      />
      <text
        x={placement.x}
        y={placement.y + 2}
        textAnchor="middle"
        className="text-[5px] font-semibold"
        fill={stroke}
        paintOrder="stroke"
        stroke="var(--background)"
        strokeWidth="3"
      >
        {placement.shortId}
      </text>
    </g>
  );
}

function proposalGhostStroke(tone: ProposalGhostTone) {
  if (tone === "delete") {
    return "var(--destructive)";
  }
  if (tone === "update") {
    return "var(--accent)";
  }
  return "var(--primary)";
}
