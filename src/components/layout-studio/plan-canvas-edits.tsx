import { Map } from "lucide-react";
import { pointAlongWall, type Point } from "@/lib/plan-geometry";
import {
  entityDisplayPoint,
  type WallDisplayName,
} from "@/lib/plan-geometry/naming";
import {
  displayLabel,
  editDraftToOp,
  featureLocalToWorld,
  footprintOverrideFromDimensions,
  measurementLabel,
  midpoint,
  placementDisplayLabel,
  placementEditDraftToOp,
  placementFootprint,
  pointsAttribute,
  rectanglePoints,
  rotatePoint,
} from "@/lib/plan-geometry/studio";
import { formatLengthInches } from "@/lib/plan-geometry/units";
import { placementCorners } from "@/lib/plan-placements";
import type {
  EditDraft,
  PlacementEditDraft,
  ContainmentOffer,
  PlacementTraySource,
  PlanEntity,
  PlanPlacement,
} from "./plan-workspace-types";
import type { StudioDrawingTool as DrawingTool } from "@/lib/plan-geometry/studio";

type PlacementPreviewModel = Pick<
  PlanPlacement,
  "footprintOverrideIn" | "templateKey" | "x" | "y" | "rotationDeg"
>;

export function IdChip({
  entity,
  wallNames,
}: {
  entity: PlanEntity;
  wallNames: Map<string, WallDisplayName>;
}) {
  const point = entityDisplayPoint(entity);
  const label = displayLabel(entity, wallNames);
  const width = Math.min(Math.max(label.length * 3.4 + 10, 38), 190);

  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={`Copy ${label}`}
      className="cursor-copy"
      transform={`translate(${point.x + 8} ${point.y - 18})`}
      onClick={(event) => {
        event.stopPropagation();
        void navigator.clipboard?.writeText(label);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          void navigator.clipboard?.writeText(label);
        }
      }}
    >
      <rect
        width={width}
        height="14"
        rx="3"
        fill="var(--primary)"
        stroke="var(--background)"
        strokeWidth="1.5"
      />
      <text
        x="5"
        y="9.5"
        className="fill-primary-foreground text-[5px] font-semibold"
      >
        {label}
      </text>
    </g>
  );
}

export function PlacementIdChip({ placement }: { placement: PlanPlacement }) {
  const label = placementDisplayLabel(placement);
  const width = Math.min(Math.max(label.length * 3.4 + 10, 38), 190);

  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={`Copy ${label}`}
      className="cursor-copy"
      transform={`translate(${placement.x + 8} ${placement.y - 18})`}
      onClick={(event) => {
        event.stopPropagation();
        void navigator.clipboard?.writeText(label);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          void navigator.clipboard?.writeText(label);
        }
      }}
    >
      <rect
        width={width}
        height="14"
        rx="3"
        fill="var(--primary)"
        stroke="var(--background)"
        strokeWidth="1.5"
      />
      <text
        x="5"
        y="9.5"
        className="fill-primary-foreground text-[5px] font-semibold"
      >
        {label}
      </text>
    </g>
  );
}

export function DraftPreview({
  activeTool,
  wallStart,
  rectStart,
  polygonPoints,
  cursorPoint,
  editDraft,
  placementEditDraft,
  placingSource,
  unitSystem,
}: {
  activeTool: DrawingTool;
  wallStart: Point | null;
  rectStart: Point | null;
  polygonPoints: Point[];
  cursorPoint: Point | null;
  editDraft: EditDraft | null;
  placementEditDraft: PlacementEditDraft | null;
  placingSource: PlacementTraySource | null;
  unitSystem: "imperial" | "metric";
}) {
  const previewPoints =
    polygonPoints.length && cursorPoint
      ? [...polygonPoints, cursorPoint]
      : polygonPoints;

  return (
    <g pointerEvents="none">
      {activeTool === "wall" && wallStart && cursorPoint ? (
        <>
          <line
            x1={wallStart.x}
            y1={wallStart.y}
            x2={cursorPoint.x}
            y2={cursorPoint.y}
            stroke="var(--primary)"
            strokeWidth="3"
            strokeDasharray="8 5"
          />
          <DraftLabel
            point={midpoint(wallStart, cursorPoint)}
            label={measurementLabel(wallStart, cursorPoint, unitSystem)}
          />
        </>
      ) : null}
      {activeTool === "roomRect" && rectStart && cursorPoint ? (
        <>
          <polygon
            points={pointsAttribute(rectanglePoints(rectStart, cursorPoint))}
            fill="var(--primary)"
            opacity="0.12"
            stroke="var(--primary)"
            strokeDasharray="8 5"
            strokeWidth="2"
          />
          <DraftLabel
            point={midpoint(rectStart, cursorPoint)}
            label={`${formatLengthInches(
              Math.abs(cursorPoint.x - rectStart.x),
              unitSystem,
            )} x ${formatLengthInches(
              Math.abs(cursorPoint.y - rectStart.y),
              unitSystem,
            )}`}
          />
        </>
      ) : null}
      {(activeTool === "roomPolygon" || activeTool === "zone") &&
      previewPoints.length ? (
        <>
          <polyline
            points={pointsAttribute(previewPoints)}
            fill="none"
            stroke="var(--primary)"
            strokeDasharray="8 5"
            strokeWidth="2"
          />
          {polygonPoints.map((point, index) => (
            <circle
              key={`${point.x}-${point.y}-${index}`}
              cx={point.x}
              cy={point.y}
              r="3"
              fill="var(--primary)"
            />
          ))}
        </>
      ) : null}
      {cursorPoint ? (
        <circle
          cx={cursorPoint.x}
          cy={cursorPoint.y}
          r="2.5"
          fill="var(--accent)"
        />
      ) : null}
      {editDraft ? <EditDraftPreview draft={editDraft} /> : null}
      {placementEditDraft ? (
        <PlacementDraftPreview draft={placementEditDraft} />
      ) : null}
      {placingSource && cursorPoint ? (
        <SourceDropPreview source={placingSource} point={cursorPoint} />
      ) : null}
    </g>
  );
}

function DraftLabel({ point, label }: { point: Point; label: string }) {
  return (
    <text
      x={point.x + 6}
      y={point.y - 6}
      className="fill-primary text-[6px] font-semibold"
      paintOrder="stroke"
      stroke="var(--background)"
      strokeWidth="3"
    >
      {label}
    </text>
  );
}

export function SelectedEditHandles({
  entity,
  walls,
  editDraft,
  onStartEdit,
}: {
  entity: PlanEntity;
  walls: PlanEntity[];
  editDraft: EditDraft | null;
  onStartEdit: (draft: EditDraft) => void;
}) {
  if (editDraft?.entity._id === entity._id) {
    return null;
  }

  if (entity.wall) {
    const midpoint = {
      x: (entity.wall.x1 + entity.wall.x2) / 2,
      y: (entity.wall.y1 + entity.wall.y2) / 2,
    };
    return (
      <g>
        <HandleCircle
          point={{ x: entity.wall.x1, y: entity.wall.y1 }}
          label={`Drag ${entity.shortId} start`}
          onPointerDown={() =>
            onStartEdit({
              entity,
              mode: "wallStart",
              current: { x: entity.wall!.x1, y: entity.wall!.y1 },
            })
          }
        />
        <HandleCircle
          point={{ x: entity.wall.x2, y: entity.wall.y2 }}
          label={`Drag ${entity.shortId} end`}
          onPointerDown={() =>
            onStartEdit({
              entity,
              mode: "wallEnd",
              current: { x: entity.wall!.x2, y: entity.wall!.y2 },
            })
          }
        />
        <HandleCircle
          point={midpoint}
          label={`Move ${entity.shortId}`}
          onPointerDown={() =>
            onStartEdit({
              entity,
              mode: "wallMove",
              origin: midpoint,
              current: midpoint,
            })
          }
        />
      </g>
    );
  }

  if (entity.room) {
    return (
      <g>
        {entity.room.points.map((point, index) => {
          const next =
            entity.room!.points[(index + 1) % entity.room!.points.length];
          const midpoint = {
            x: (point.x + next.x) / 2,
            y: (point.y + next.y) / 2,
          };
          return (
            <HandleCircle
              key={`${entity._id}-edge-${index}`}
              point={midpoint}
              label={`Add ${entity.shortId} vertex after ${index + 1}`}
              variant="secondary"
              onPointerDown={() =>
                onStartEdit({
                  entity,
                  mode: "roomVertexInsert",
                  vertexIndex: index + 1,
                  current: midpoint,
                })
              }
            />
          );
        })}
        {entity.room.points.map((point, index) => (
          <HandleCircle
            key={`${entity._id}-${index}`}
            point={point}
            label={`Drag ${entity.shortId} vertex ${index + 1}`}
            onPointerDown={() =>
              onStartEdit({
                entity,
                mode: "roomVertex",
                vertexIndex: index,
                current: point,
              })
            }
          />
        ))}
      </g>
    );
  }

  if (entity.zone) {
    return (
      <g>
        {entity.zone.points.map((point, index) => {
          const next =
            entity.zone!.points[(index + 1) % entity.zone!.points.length];
          const midpoint = {
            x: (point.x + next.x) / 2,
            y: (point.y + next.y) / 2,
          };
          return (
            <HandleCircle
              key={`${entity._id}-edge-${index}`}
              point={midpoint}
              label={`Add ${entity.shortId} vertex after ${index + 1}`}
              variant="secondary"
              onPointerDown={() =>
                onStartEdit({
                  entity,
                  mode: "zoneVertexInsert",
                  vertexIndex: index + 1,
                  current: midpoint,
                })
              }
            />
          );
        })}
        {entity.zone.points.map((point, index) => (
          <HandleCircle
            key={`${entity._id}-${index}`}
            point={point}
            label={`Drag ${entity.shortId} vertex ${index + 1}`}
            onPointerDown={() =>
              onStartEdit({
                entity,
                mode: "zoneVertex",
                vertexIndex: index,
                current: point,
              })
            }
          />
        ))}
      </g>
    );
  }

  if (entity.feature) {
    return (
      <g>
        <HandleCircle
          point={{ x: entity.feature.x, y: entity.feature.y }}
          label={`Drag ${entity.shortId}`}
          onPointerDown={() =>
            onStartEdit({
              entity,
              mode: "feature",
              current: { x: entity.feature!.x, y: entity.feature!.y },
            })
          }
        />
        <HandleCircle
          point={featureLocalToWorld(entity.feature, {
            x: entity.feature.widthIn / 2,
            y: entity.feature.depthIn / 2,
          })}
          label={`Resize ${entity.shortId}`}
          variant="secondary"
          onPointerDown={() =>
            onStartEdit({
              entity,
              mode: "featureResize",
              current: featureLocalToWorld(entity.feature!, {
                x: entity.feature!.widthIn / 2,
                y: entity.feature!.depthIn / 2,
              }),
            })
          }
        />
        <HandleCircle
          point={featureLocalToWorld(entity.feature, {
            x: 0,
            y: -entity.feature.depthIn / 2 - 18,
          })}
          label={`Rotate ${entity.shortId}`}
          variant="rotate"
          onPointerDown={() =>
            onStartEdit({
              entity,
              mode: "featureRotate",
              current: featureLocalToWorld(entity.feature!, {
                x: 0,
                y: -entity.feature!.depthIn / 2 - 18,
              }),
            })
          }
        />
      </g>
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
    const center = pointAlongWall(
      wall,
      entity.opening.offsetAlongWallIn + entity.opening.widthIn / 2,
    );

    return (
      <g>
        <HandleCircle
          point={start}
          label={`Resize ${entity.shortId} start`}
          onPointerDown={() =>
            onStartEdit({
              entity,
              mode: "openingStart",
              wall,
              current: start,
            })
          }
        />
        <HandleCircle
          point={center}
          label={`Move ${entity.shortId}`}
          onPointerDown={() =>
            onStartEdit({
              entity,
              mode: "openingCenter",
              wall,
              current: center,
            })
          }
        />
        <HandleCircle
          point={end}
          label={`Resize ${entity.shortId} end`}
          onPointerDown={() =>
            onStartEdit({
              entity,
              mode: "openingEnd",
              wall,
              current: end,
            })
          }
        />
      </g>
    );
  }

  if (entity.annotation) {
    return (
      <HandleCircle
        point={{ x: entity.annotation.x, y: entity.annotation.y }}
        label={`Drag ${entity.shortId}`}
        onPointerDown={() =>
          onStartEdit({
            entity,
            mode: "annotation",
            current: { x: entity.annotation!.x, y: entity.annotation!.y },
          })
        }
      />
    );
  }

  return null;
}

export function SelectedPlacementHandles({
  placement,
  editDraft,
  onStartEdit,
}: {
  placement: PlanPlacement;
  editDraft: PlacementEditDraft | null;
  onStartEdit: (draft: PlacementEditDraft) => void;
}) {
  if (editDraft?.placement._id === placement._id || placement.locked) {
    return null;
  }

  const footprint = placementFootprint(placement);
  const rotateHandle = rotatePoint(
    {
      x: placement.x,
      y: placement.y - footprint.widthIn / 2 - 18,
    },
    { x: placement.x, y: placement.y },
    placement.rotationDeg,
  );

  return (
    <g>
      <HandleCircle
        point={{ x: placement.x, y: placement.y }}
        label={`Move ${placement.shortId}`}
        onPointerDown={() =>
          onStartEdit({
            placement,
            mode: "placementMove",
            origin: { x: placement.x, y: placement.y },
            current: { x: placement.x, y: placement.y },
          })
        }
      />
      <HandleCircle
        point={rotateHandle}
        label={`Rotate ${placement.shortId}`}
        variant="rotate"
        onPointerDown={() =>
          onStartEdit({
            placement,
            mode: "placementRotate",
            current: rotateHandle,
          })
        }
      />
    </g>
  );
}

function HandleCircle({
  point,
  label,
  variant = "primary",
  onPointerDown,
}: {
  point: Point;
  label: string;
  variant?: "primary" | "secondary" | "rotate";
  onPointerDown: () => void;
}) {
  return (
    <circle
      role="button"
      aria-label={label}
      tabIndex={0}
      className="cursor-grab"
      cx={point.x}
      cy={point.y}
      r={variant === "primary" ? "5" : "4"}
      fill={variant === "rotate" ? "var(--accent)" : "var(--background)"}
      stroke={variant === "primary" ? "var(--primary)" : "var(--accent)"}
      strokeWidth="2"
      vectorEffect="non-scaling-stroke"
      onPointerDown={(event) => {
        event.stopPropagation();
        onPointerDown();
      }}
    />
  );
}

function EditDraftPreview({ draft }: { draft: EditDraft }) {
  const op = editDraftToOp(draft);
  if (!op || op.type !== "updateEntity") {
    return null;
  }

  if (draft.entity.wall && op.patch.wall) {
    return (
      <line
        x1={op.patch.wall.x1}
        y1={op.patch.wall.y1}
        x2={op.patch.wall.x2}
        y2={op.patch.wall.y2}
        stroke="var(--primary)"
        strokeWidth={op.patch.wall.thicknessIn + 4}
        opacity="0.35"
      />
    );
  }

  if (draft.entity.feature && op.patch.feature) {
    const feature = op.patch.feature;
    return (
      <rect
        x={-feature.widthIn / 2}
        y={-feature.depthIn / 2}
        width={feature.widthIn}
        height={feature.depthIn}
        transform={`translate(${feature.x} ${feature.y}) rotate(${feature.rotationDeg})`}
        fill="var(--primary)"
        opacity="0.12"
        stroke="var(--primary)"
        strokeWidth="2"
      />
    );
  }

  if (draft.entity.room && op.patch.room) {
    return (
      <polygon
        points={pointsAttribute(op.patch.room.points)}
        fill="var(--primary)"
        opacity="0.12"
        stroke="var(--primary)"
        strokeWidth="2"
      />
    );
  }

  if (draft.entity.zone && op.patch.zone) {
    return (
      <polygon
        points={pointsAttribute(op.patch.zone.points)}
        fill="var(--primary)"
        opacity="0.12"
        stroke="var(--primary)"
        strokeWidth="2"
        strokeDasharray="8 5"
      />
    );
  }

  if (
    (draft.mode === "openingCenter" ||
      draft.mode === "openingStart" ||
      draft.mode === "openingEnd") &&
    draft.entity.opening &&
    op.patch.opening
  ) {
    const start = pointAlongWall(
      draft.wall,
      op.patch.opening.offsetAlongWallIn,
    );
    const end = pointAlongWall(
      draft.wall,
      op.patch.opening.offsetAlongWallIn + op.patch.opening.widthIn,
    );
    return (
      <line
        x1={start.x}
        y1={start.y}
        x2={end.x}
        y2={end.y}
        stroke="var(--primary)"
        strokeWidth="7"
        opacity="0.35"
      />
    );
  }

  return (
    <circle
      cx={draft.current.x}
      cy={draft.current.y}
      r="7"
      fill="var(--primary)"
      opacity="0.35"
    />
  );
}

function PlacementDraftPreview({ draft }: { draft: PlacementEditDraft }) {
  const op = placementEditDraftToOp(draft);
  if (!op || op.type !== "movePlacement") {
    return null;
  }

  return (
    <PlacementPreview
      placement={{
        ...draft.placement,
        x: op.x,
        y: op.y,
        rotationDeg: op.rotationDeg,
      }}
      opacity={0.35}
    />
  );
}

function SourceDropPreview({
  source,
  point,
}: {
  source: PlacementTraySource;
  point: Point;
}) {
  const footprintOverride =
    source.kind === "template"
      ? undefined
      : footprintOverrideFromDimensions(source.dimensions);
  return (
    <PlacementPreview
      placement={{
        ...(source.kind === "template"
          ? { templateKey: source.templateKey }
          : {}),
        ...(footprintOverride
          ? { footprintOverrideIn: footprintOverride }
          : {}),
        x: point.x,
        y: point.y,
        rotationDeg: 0,
      }}
      opacity={0.28}
    />
  );
}

export function ContainmentOfferOverlay({
  offer,
  onChoose,
  onCancel,
}: {
  offer: ContainmentOffer;
  onChoose: (choice: "inside" | "onTop" | "beside") => void;
  onCancel: () => void;
}) {
  const x = offer.point.x + 10;
  const y = offer.point.y - 46;
  const choices: Array<{
    key: "inside" | "onTop" | "beside";
    label: string;
  }> = [
    { key: "inside", label: "Inside" },
    { key: "onTop", label: "On top" },
    { key: "beside", label: "Beside" },
  ];
  const subjectLabel =
    offer.kind === "create" ? offer.source.label : offer.child.shortId;

  return (
    <g transform={`translate(${x} ${y})`}>
      <rect
        width="132"
        height="40"
        rx="4"
        fill="var(--card)"
        stroke="var(--border)"
        strokeWidth="1.5"
        filter="drop-shadow(0 2px 4px var(--border))"
      />
      <text x="6" y="10" className="fill-muted-foreground text-[5px]">
        {`${subjectLabel} to ${offer.parent.shortId}`}
      </text>
      {choices.map((choice, index) => (
        <g
          key={choice.key}
          role="button"
          tabIndex={0}
          className="cursor-pointer"
          transform={`translate(${6 + index * 40} 17)`}
          onClick={(event) => {
            event.stopPropagation();
            onChoose(choice.key);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onChoose(choice.key);
            }
          }}
        >
          <rect
            width="36"
            height="16"
            rx="3"
            fill="var(--secondary)"
            stroke="var(--border)"
          />
          <text
            x="18"
            y="10.5"
            textAnchor="middle"
            className="fill-secondary-foreground text-[5px] font-medium"
          >
            {choice.label}
          </text>
        </g>
      ))}
      <g
        role="button"
        tabIndex={0}
        className="cursor-pointer"
        transform="translate(118 3)"
        onClick={(event) => {
          event.stopPropagation();
          onCancel();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onCancel();
          }
        }}
      >
        <text className="fill-muted-foreground text-[7px] font-semibold">
          x
        </text>
      </g>
    </g>
  );
}

function PlacementPreview({
  placement,
  opacity,
}: {
  placement: PlacementPreviewModel;
  opacity: number;
}) {
  const footprint = placementFootprint(placement);
  const corners = placementCorners({
    x: placement.x,
    y: placement.y,
    rotationDeg: placement.rotationDeg,
    footprint,
  });

  return (
    <polygon
      points={pointsAttribute(corners)}
      fill="var(--primary)"
      opacity={opacity}
      stroke="var(--primary)"
      strokeWidth="2"
      strokeDasharray="8 5"
    />
  );
}
