import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAction } from "convex/react";
import { Map, Maximize2, Ruler, ZoomIn, ZoomOut } from "lucide-react";
import { api } from "../../../convex/_generated/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  clampOpeningToWall,
  polygonArea,
  polygonSelfIntersects,
  snapToGrid,
  wallOffsetAtPoint,
  type Point,
} from "@/lib/plan-geometry";
import { type FitReport } from "@/lib/plan-geometry/fit";
import { type WallDisplayName } from "@/lib/plan-geometry/naming";
import {
  besidePlacementPoint,
  defaultFeatureSize,
  editDraftOrthogonalOrigin,
  editDraftToOp,
  entityBounds,
  footprintOverrideFromDimensions,
  groupFitIssuesByRoom,
  measurementLabel,
  nearestWall,
  normalizeDegrees,
  parentPlacementAtPoint,
  placementEditDraftToOp,
  pointNearPolygonStart,
  polygonCreateOp,
  rectanglePoints,
} from "@/lib/plan-geometry/studio";
import { formatLengthInches } from "@/lib/plan-geometry/units";
import {
  calibratedUnderlayScale,
  parsePlanLengthInput,
} from "@/lib/plan-geometry/underlay";
import { isPlacementDescendant } from "@/lib/plan-placements";
import { type ApplyPlanOpsResult, type PlanOp } from "@/lib/plan-ops";
import type {
  ActivePlanDocument,
  EditDraft,
  MoveItem,
  OpeningKind,
  PlacementEditDraft,
  ContainmentOffer,
  PlacementTraySource,
  PlanEntity,
  PlanLevel,
  PlanPlacement,
  UnderlayCalibration,
  UnderlayPhoto,
} from "./plan-workspace-types";
import {
  PlanCanvasScene,
  PlanUnderlayImage,
  UnderlayCalibrationOverlay,
} from "./plan-canvas-scene";
import {
  ContainmentOfferOverlay,
  DraftPreview,
  IdChip,
  PlacementIdChip,
  SelectedEditHandles,
  SelectedPlacementHandles,
} from "./plan-canvas-edits";
import type {
  StudioDrawingTool as DrawingTool,
  StudioFeatureKind as FeatureKind,
  StudioZoneKind as ZoneKind,
  StudioViewBox as ViewBox,
} from "@/lib/plan-geometry/studio";

type UnderlayMoveDraft = {
  pointerId: number;
  start: Point;
  current: Point;
  originX: number;
  originY: number;
};

export function PlanCanvas({
  plan,
  level,
  entities,
  placements,
  items,
  underlayPhoto,
  unitSystem,
  activeTool,
  snapEnabled,
  openingKind,
  featureKind,
  zoneKind,
  selectedIds,
  selectedPlacementIds,
  placingSource,
  fitReport,
  wallNames,
  proposalOverlay,
  underlayCalibration,
  underlayMoveActive,
  onUnderlayCalibrationChange,
  onUnderlayMoveActiveChange,
  onApplyOps,
  onSelect,
  onPlacementSelect,
  onClearSelection,
  onToolChange,
  onPlacementSourcePlaced,
}: {
  plan: ActivePlanDocument["plan"];
  level: PlanLevel | undefined;
  entities: PlanEntity[];
  placements: PlanPlacement[];
  items: MoveItem[];
  underlayPhoto: UnderlayPhoto | undefined;
  unitSystem: "imperial" | "metric";
  activeTool: DrawingTool;
  snapEnabled: boolean;
  openingKind: OpeningKind;
  featureKind: FeatureKind;
  zoneKind: ZoneKind;
  selectedIds: string[];
  selectedPlacementIds: string[];
  placingSource: PlacementTraySource | null;
  fitReport: FitReport;
  wallNames: Map<string, WallDisplayName>;
  proposalOverlay: ReactNode;
  underlayCalibration: UnderlayCalibration | null;
  underlayMoveActive: boolean;
  onUnderlayCalibrationChange: (
    calibration: UnderlayCalibration | null,
  ) => void;
  onUnderlayMoveActiveChange: (active: boolean) => void;
  onApplyOps: (ops: PlanOp[]) => Promise<ApplyPlanOpsResult>;
  onSelect: (entityId: string, additive: boolean) => void;
  onPlacementSelect: (placementId: string, additive: boolean) => void;
  onClearSelection: () => void;
  onToolChange: (tool: DrawingTool) => void;
  onPlacementSourcePlaced: () => void;
}) {
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [hoverPlacementId, setHoverPlacementId] = useState<string | null>(null);
  const bounds = useMemo(() => entityBounds(entities), [entities]);
  const [viewBox, setViewBox] = useState<ViewBox>(bounds);
  const [wallStart, setWallStart] = useState<Point | null>(null);
  const [cursorPoint, setCursorPoint] = useState<Point | null>(null);
  const [rectStart, setRectStart] = useState<Point | null>(null);
  const [polygonPoints, setPolygonPoints] = useState<Point[]>([]);
  const [hint, setHint] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<EditDraft | null>(null);
  const [placementEditDraft, setPlacementEditDraft] =
    useState<PlacementEditDraft | null>(null);
  const [containmentOffer, setContainmentOffer] =
    useState<ContainmentOffer | null>(null);
  const [fitWarningsOpen, setFitWarningsOpen] = useState(false);
  const [underlayMoveDraft, setUnderlayMoveDraft] =
    useState<UnderlayMoveDraft | null>(null);
  const getDisplayUrl = useAction(api.photos.getDisplayUrl);
  const [underlayUrl, setUnderlayUrl] = useState<{
    photoId: string;
    url: string;
  } | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    viewBox: ViewBox;
  } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const svgPointerDownIds = useRef<Set<number>>(new Set());

  function resetView() {
    setViewBox(bounds);
  }

  function zoom(multiplier: number, center?: Point) {
    const target = center ?? {
      x: viewBox.x + viewBox.width / 2,
      y: viewBox.y + viewBox.height / 2,
    };
    const nextWidth = viewBox.width * multiplier;
    const nextHeight = viewBox.height * multiplier;
    const ratioX = (target.x - viewBox.x) / viewBox.width;
    const ratioY = (target.y - viewBox.y) / viewBox.height;
    setViewBox({
      x: target.x - nextWidth * ratioX,
      y: target.y - nextHeight * ratioY,
      width: nextWidth,
      height: nextHeight,
    });
  }

  const clientPointToSvgPoint = useCallback(
    (clientX: number, clientY: number) => {
      const element = svgRef.current;
      if (!element) {
        return null;
      }
      const rect = element.getBoundingClientRect();
      if (
        !rect.width ||
        !rect.height ||
        clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom
      ) {
        return null;
      }
      return {
        x: viewBox.x + ((clientX - rect.left) / rect.width) * viewBox.width,
        y: viewBox.y + ((clientY - rect.top) / rect.height) * viewBox.height,
      };
    },
    [viewBox],
  );

  function svgPoint(
    event: React.PointerEvent<SVGSVGElement> | React.WheelEvent<SVGSVGElement>,
  ) {
    const point = clientPointToSvgPoint(event.clientX, event.clientY);
    if (point) {
      return point;
    }
    return {
      x: viewBox.x + viewBox.width / 2,
      y: viewBox.y + viewBox.height / 2,
    };
  }

  const walls = useMemo(
    () =>
      entities.filter((entity) => entity.entityType === "wall" && entity.wall),
    [entities],
  );
  const wallEndpoints = useMemo(
    () =>
      walls.flatMap(({ wall }) =>
        wall
          ? [
              { x: wall.x1, y: wall.y1 },
              { x: wall.x2, y: wall.y2 },
            ]
          : [],
      ),
    [walls],
  );
  const draftingTool = activeTool !== "select";
  const underlayPhotoId =
    level?.underlay && underlayPhoto ? level.underlay.photoId : null;
  const activeUnderlayCalibration =
    level && underlayCalibration?.levelId === level._id && level.underlay
      ? underlayCalibration
      : null;
  const activeUnderlayMove = Boolean(level?.underlay && underlayMoveActive);
  const underlayPreviewLevel =
    level?.underlay && underlayMoveDraft
      ? {
          ...level,
          underlay: {
            ...level.underlay,
            originX:
              underlayMoveDraft.originX +
              (underlayMoveDraft.current.x - underlayMoveDraft.start.x),
            originY:
              underlayMoveDraft.originY +
              (underlayMoveDraft.current.y - underlayMoveDraft.start.y),
          },
        }
      : level;
  useEffect(() => {
    if (!underlayPhotoId) {
      return;
    }

    let cancelled = false;
    void getDisplayUrl({
      householdId: plan.householdId,
      moveId: plan.moveId,
      photoId: underlayPhotoId,
      variant: "detail",
    })
      .then((display) => {
        if (!cancelled) {
          setUnderlayUrl({ photoId: underlayPhotoId, url: display.url });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setUnderlayUrl((current) =>
            current?.photoId === underlayPhotoId ? null : current,
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [getDisplayUrl, plan.householdId, plan.moveId, underlayPhotoId]);

  const snapPoint = useCallback(
    (point: Point, shiftKey = false, origin?: Point | null) => {
      let next = snapEnabled ? snapToGrid(point, plan.gridSnapIn) : point;
      const endpoint = wallEndpoints.find(
        (candidate) =>
          Math.hypot(candidate.x - next.x, candidate.y - next.y) <= 10,
      );
      if (endpoint) {
        next = endpoint;
      }
      if (shiftKey && origin) {
        const dx = next.x - origin.x;
        const dy = next.y - origin.y;
        next =
          Math.abs(dx) >= Math.abs(dy)
            ? { x: next.x, y: origin.y }
            : { x: origin.x, y: next.y };
      }
      return next;
    },
    [plan.gridSnapIn, snapEnabled, wallEndpoints],
  );

  const commitOps = useCallback(
    async (ops: PlanOp[]) => {
      if (!ops.length) {
        return null;
      }
      return await onApplyOps(ops);
    },
    [onApplyOps],
  );
  const commitPlacementSource = useCallback(
    (
      source: PlacementTraySource,
      point: Point,
      containment?: {
        parentPlacementId: string;
        containmentMode: "inside" | "onTop";
      },
    ) => {
      if (!level) {
        return false;
      }
      const footprintOverride =
        source.kind === "template"
          ? undefined
          : footprintOverrideFromDimensions(source.dimensions);
      void commitOps([
        {
          type: "createPlacement",
          placement: {
            levelId: level._id,
            ...placementSourceFields(source),
            x: point.x,
            y: point.y,
            rotationDeg: 0,
            ...(footprintOverride
              ? { footprintOverrideIn: footprintOverride }
              : {}),
            ...(containment ?? {}),
            zOrder: Date.now(),
          },
        },
      ]).then((result) => {
        const placementId = result?.created.placementIds[0];
        if (placementId) {
          onPlacementSelect(placementId, false);
        }
      });
      setHint(`${source.label} placed.`);
      return true;
    },
    [commitOps, level, onPlacementSelect],
  );
  const placeSourceAt = useCallback(
    (point: Point) => {
      if (!placingSource || !level) {
        return false;
      }
      const parent = parentPlacementAtPoint(point, placements);
      if (parent) {
        setContainmentOffer({
          kind: "create",
          source: placingSource,
          point,
          parent,
        });
        onPlacementSourcePlaced();
        setHint(`Place ${placingSource.label} relative to ${parent.shortId}.`);
        return true;
      }
      commitPlacementSource(placingSource, point);
      onPlacementSourcePlaced();
      return true;
    },
    [
      commitPlacementSource,
      level,
      onPlacementSourcePlaced,
      placingSource,
      placements,
    ],
  );

  useEffect(() => {
    if (!placingSource || !level) {
      return;
    }

    function handleWindowPointerUp(event: PointerEvent) {
      const startedOnCanvas = svgPointerDownIds.current.has(event.pointerId);
      svgPointerDownIds.current.delete(event.pointerId);
      if (startedOnCanvas) {
        return;
      }

      const rawPoint = clientPointToSvgPoint(event.clientX, event.clientY);
      if (!rawPoint) {
        return;
      }

      if (placeSourceAt(snapPoint(rawPoint))) {
        event.preventDefault();
      }
    }

    window.addEventListener("pointerup", handleWindowPointerUp);
    return () => window.removeEventListener("pointerup", handleWindowPointerUp);
  }, [clientPointToSvgPoint, level, placeSourceAt, placingSource, snapPoint]);

  const startEditDraft = useCallback((draft: EditDraft) => {
    setEditDraft(draft);
    setHint("Drag handle, release to commit one undoable change.");
  }, []);
  const startPlacementEditDraft = useCallback((draft: PlacementEditDraft) => {
    setPlacementEditDraft(draft);
    setHint("Drag placement handle, release to commit one undoable change.");
  }, []);

  const editSnapOrigin = editDraft
    ? editDraftOrthogonalOrigin(editDraft)
    : null;
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (isEditableEventTarget(event.target)) {
        return;
      }
      if (event.key === "Escape") {
        setWallStart(null);
        setRectStart(null);
        setPolygonPoints([]);
        setCursorPoint(null);
        setEditDraft(null);
        setPlacementEditDraft(null);
        setUnderlayMoveDraft(null);
        setContainmentOffer(null);
        setHint(null);
        onPlacementSourcePlaced();
        onUnderlayMoveActiveChange(false);
        onToolChange("select");
      }
      if (
        event.key.toLowerCase() === "r" &&
        activeTool === "select" &&
        selectedPlacementIds.length
      ) {
        event.preventDefault();
        const selectedPlacements = placements.filter((placement) =>
          selectedPlacementIds.includes(placement._id),
        );
        const unlockedPlacements = selectedPlacements.filter(
          (placement) => !placement.locked,
        );
        if (!unlockedPlacements.length) {
          setHint("Locked placements cannot be rotated.");
          return;
        }
        void commitOps(
          unlockedPlacements.map((placement) => ({
            type: "movePlacement" as const,
            placementId: placement._id,
            x: placement.x,
            y: placement.y,
            rotationDeg: normalizeDegrees(placement.rotationDeg + 90),
          })),
        );
        setHint(
          unlockedPlacements.length === 1
            ? "Placement rotated."
            : `${unlockedPlacements.length} placements rotated.`,
        );
        return;
      }
      if (event.key.toLowerCase() === "v") onToolChange("select");
      if (event.key.toLowerCase() === "w") onToolChange("wall");
      if (event.key.toLowerCase() === "r") onToolChange("roomRect");
      if (event.key.toLowerCase() === "d") onToolChange("opening");
      if (event.key.toLowerCase() === "t") onToolChange("annotation");
      if (event.key === "Enter" && level && polygonPoints.length >= 3) {
        if (polygonSelfIntersects(polygonPoints)) {
          setHint("Can't close shape: polygon intersects itself.");
          return;
        }
        void commitOps([
          polygonCreateOp(activeTool, level, polygonPoints, zoneKind),
        ]);
        setPolygonPoints([]);
        setCursorPoint(null);
        setHint("Shape added.");
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    activeTool,
    commitOps,
    level,
    onPlacementSourcePlaced,
    onUnderlayMoveActiveChange,
    onToolChange,
    polygonPoints,
    placements,
    selectedPlacementIds,
    zoneKind,
  ]);

  const visiblePlacements = useMemo(
    () => placements.filter((placement) => !placement.parentPlacementId),
    [placements],
  );

  if (!level) {
    return (
      <div className="grid min-h-[560px] place-items-center text-sm text-muted-foreground">
        No level found.
      </div>
    );
  }

  const resolvedUnderlayUrl =
    underlayUrl && underlayUrl.photoId === level.underlay?.photoId
      ? underlayUrl.url
      : null;

  return (
    <div className="relative min-h-[560px] bg-background">
      <div className="absolute left-3 top-3 z-10 flex items-center gap-1 rounded-lg border border-border bg-card/95 p-1 shadow-sm">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Zoom in"
          onClick={() => zoom(0.82)}
        >
          <ZoomIn className="size-4" aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Zoom out"
          onClick={() => zoom(1.22)}
        >
          <ZoomOut className="size-4" aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Reset view"
          onClick={resetView}
        >
          <Maximize2 className="size-4" aria-hidden="true" />
        </Button>
      </div>
      <FitWarningsPanel
        report={fitReport}
        open={fitWarningsOpen}
        onOpenChange={setFitWarningsOpen}
      />
      <div className="absolute bottom-3 left-3 z-10 rounded-md border border-border bg-card/95 px-2 py-1 text-xs text-muted-foreground shadow-sm">
        <Ruler className="mr-1 inline size-3" aria-hidden="true" />
        {hint ?? toolHint(activeTool, level?.levelType)}
      </div>
      <svg
        ref={svgRef}
        role="img"
        aria-label={`${level.name} plan`}
        className="block h-[560px] w-full touch-none"
        viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}
        onWheel={(event) => {
          event.preventDefault();
          zoom(event.deltaY > 0 ? 1.12 : 0.88, svgPoint(event));
        }}
        onPointerDown={(event) => {
          svgPointerDownIds.current.add(event.pointerId);
          const rawPoint = svgPoint(event);
          const point = activeUnderlayCalibration
            ? rawPoint
            : snapPoint(
                rawPoint,
                event.shiftKey,
                editSnapOrigin ?? wallStart ?? rectStart,
              );
          setCursorPoint(point);

          if (editDraft) {
            return;
          }
          if (placementEditDraft) {
            return;
          }

          if (activeUnderlayCalibration && level.underlay) {
            event.stopPropagation();
            const nextPoints = [
              ...activeUnderlayCalibration.points,
              point,
            ].slice(-2);
            if (nextPoints.length < 2) {
              onUnderlayCalibrationChange({
                levelId: level._id,
                points: nextPoints,
              });
              setHint("Pick the second calibration point.");
              return;
            }

            const label = measurementLabel(
              nextPoints[0],
              nextPoints[1],
              unitSystem,
            );
            const answer = window.prompt(
              `Known real-world length for ${label}. Enter inches, or use ft/m suffix.`,
              "120",
            );
            const realLengthIn = parsePlanLengthInput(answer);
            if (!realLengthIn) {
              onUnderlayCalibrationChange({
                levelId: level._id,
                points: nextPoints,
              });
              setHint("Calibration length was not valid.");
              return;
            }

            const planDistance = Math.hypot(
              nextPoints[1].x - nextPoints[0].x,
              nextPoints[1].y - nextPoints[0].y,
            );
            if (planDistance < 1) {
              setHint("Calibration points are too close together.");
              return;
            }

            const nextScale = calibratedUnderlayScale({
              currentScaleInPerPx: level.underlay.scaleInPerPx,
              firstPoint: nextPoints[0],
              secondPoint: nextPoints[1],
              realLengthIn,
            });
            if (!nextScale) {
              setHint("Calibration scale was not valid.");
              return;
            }
            void commitOps([
              {
                type: "setLevelUnderlay",
                levelId: level._id,
                underlay: {
                  ...level.underlay,
                  opacity: 0.3,
                  scaleInPerPx: nextScale,
                },
              },
            ]);
            onUnderlayCalibrationChange(null);
            setHint(
              `Blueprint calibrated to ${formatLengthInches(realLengthIn, unitSystem)}.`,
            );
            return;
          }

          if (activeUnderlayMove && level.underlay) {
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            setUnderlayMoveDraft({
              pointerId: event.pointerId,
              start: rawPoint,
              current: rawPoint,
              originX: level.underlay.originX,
              originY: level.underlay.originY,
            });
            setHint("Drag blueprint underlay, release to save.");
            return;
          }

          if (placeSourceAt(point)) {
            return;
          }

          if (activeTool === "wall") {
            if (!wallStart) {
              setWallStart(point);
              setHint("Click to place the wall end point.");
              return;
            }
            if (Math.hypot(point.x - wallStart.x, point.y - wallStart.y) < 1) {
              setHint("Wall is too short.");
              return;
            }
            void commitOps([
              {
                type: "createEntity",
                entity: {
                  levelId: level._id,
                  entityType: "wall",
                  wall: {
                    x1: wallStart.x,
                    y1: wallStart.y,
                    x2: point.x,
                    y2: point.y,
                    thicknessIn: plan.defaultWallThicknessIn,
                    heightIn:
                      level.ceilingHeightIn ?? plan.defaultCeilingHeightIn,
                  },
                },
              },
            ]);
            setWallStart(point);
            setHint("Wall added. Click again to continue the chain.");
            return;
          }

          if (activeTool === "roomRect") {
            setRectStart(point);
            setHint("Drag to size the room.");
            event.currentTarget.setPointerCapture(event.pointerId);
            return;
          }

          if (activeTool === "roomPolygon" || activeTool === "zone") {
            if (activeTool === "zone" && level.levelType !== "outdoor") {
              setHint("Zones are available on outdoor levels.");
              return;
            }
            if (
              polygonPoints.length >= 3 &&
              pointNearPolygonStart(point, polygonPoints, viewBox)
            ) {
              if (polygonSelfIntersects(polygonPoints)) {
                setHint("Can't close shape: polygon intersects itself.");
                return;
              }
              void commitOps([
                polygonCreateOp(activeTool, level, polygonPoints, zoneKind),
              ]);
              setPolygonPoints([]);
              setCursorPoint(null);
              setHint("Shape added.");
              return;
            }
            setPolygonPoints((current) => [...current, point]);
            setHint("Click more vertices, Enter or double-click to close.");
            return;
          }

          if (activeTool === "opening") {
            const targetWall = nearestWall(point, walls, viewBox);
            if (!targetWall?.wall) {
              setHint("Click closer to a wall to place an opening.");
              return;
            }
            const wallLength = Math.hypot(
              targetWall.wall.x2 - targetWall.wall.x1,
              targetWall.wall.y2 - targetWall.wall.y1,
            );
            const widthIn = Math.min(
              openingKind === "window" ? 48 : 36,
              wallLength,
            );
            const opening = clampOpeningToWall({
              opening: {
                wallShortId: targetWall.shortId,
                offsetAlongWallIn: wallOffsetAtPoint(targetWall.wall, point),
                widthIn,
                kind: openingKind,
                swing: openingKind === "door" ? "right" : "none",
                sillHeightIn: openingKind === "window" ? 30 : undefined,
                headHeightIn: openingKind === "window" ? 78 : undefined,
              },
              wall: targetWall.wall,
              point,
              mode: "center",
            });
            if (!opening) {
              setHint("Wall is too short for an opening.");
              return;
            }
            void commitOps([
              {
                type: "createEntity",
                entity: {
                  levelId: level._id,
                  entityType: "opening",
                  opening,
                },
              },
            ]);
            setHint(`${openingKind} added.`);
            return;
          }

          if (activeTool === "feature") {
            const size = defaultFeatureSize(featureKind);
            void commitOps([
              {
                type: "createEntity",
                entity: {
                  levelId: level._id,
                  entityType: "feature",
                  feature: {
                    x: point.x,
                    y: point.y,
                    rotationDeg: 0,
                    featureKind,
                    widthIn: size.widthIn,
                    depthIn: size.depthIn,
                    heightIn: size.heightIn,
                  },
                },
              },
            ]);
            setHint(`${featureKind} stamped.`);
            return;
          }

          if (activeTool === "annotation") {
            const text = window.prompt("Annotation text");
            if (!text?.trim()) {
              return;
            }
            void commitOps([
              {
                type: "createEntity",
                entity: {
                  levelId: level._id,
                  entityType: "annotation",
                  annotation: {
                    x: point.x,
                    y: point.y,
                    text: text.trim(),
                    fontSizeIn: 6,
                  },
                },
              },
            ]);
            setHint("Annotation added.");
            return;
          }

          event.currentTarget.setPointerCapture(event.pointerId);
          dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            viewBox,
          };
        }}
        onPointerMove={(event) => {
          const rawPoint = svgPoint(event);
          const point = activeUnderlayCalibration
            ? rawPoint
            : snapPoint(
                rawPoint,
                event.shiftKey,
                editSnapOrigin ?? wallStart ?? rectStart,
              );
          if (editDraft) {
            setEditDraft({ ...editDraft, current: point } as EditDraft);
            return;
          }
          if (placementEditDraft) {
            setPlacementEditDraft({
              ...placementEditDraft,
              current: point,
            } as PlacementEditDraft);
            return;
          }
          if (underlayMoveDraft) {
            setUnderlayMoveDraft({
              ...underlayMoveDraft,
              current: rawPoint,
            });
            return;
          }
          if (draftingTool || placingSource) {
            setCursorPoint(point);
            if (placingSource) {
              setHint(`Drop ${placingSource.label} on the plan.`);
            } else if (activeTool === "wall" && wallStart) {
              setHint(`Wall ${measurementLabel(wallStart, point, unitSystem)}`);
            } else if (activeTool === "roomRect" && rectStart) {
              const width = Math.abs(point.x - rectStart.x);
              const depth = Math.abs(point.y - rectStart.y);
              setHint(
                `Room ${formatLengthInches(width, unitSystem)} x ${formatLengthInches(
                  depth,
                  unitSystem,
                )}`,
              );
            } else if (
              (activeTool === "roomPolygon" || activeTool === "zone") &&
              polygonPoints.length
            ) {
              const previewPoints = [...polygonPoints, point];
              setHint(
                polygonSelfIntersects(previewPoints)
                  ? "Can't close shape: polygon intersects itself."
                  : `${previewPoints.length} points. Enter or double-click to close.`,
              );
            }
          }
          if (rectStart) {
            return;
          }
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== event.pointerId) {
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          setViewBox({
            ...drag.viewBox,
            x:
              drag.viewBox.x -
              ((event.clientX - drag.startX) / rect.width) * drag.viewBox.width,
            y:
              drag.viewBox.y -
              ((event.clientY - drag.startY) / rect.height) *
                drag.viewBox.height,
          });
        }}
        onPointerUp={(event) => {
          svgPointerDownIds.current.delete(event.pointerId);
          if (placingSource) {
            const rawPoint = svgPoint(event);
            const point = snapPoint(rawPoint);
            if (placeSourceAt(point)) {
              return;
            }
          }
          if (underlayMoveDraft && level.underlay) {
            const dx = underlayMoveDraft.current.x - underlayMoveDraft.start.x;
            const dy = underlayMoveDraft.current.y - underlayMoveDraft.start.y;
            void commitOps([
              {
                type: "setLevelUnderlay",
                levelId: level._id,
                underlay: {
                  ...level.underlay,
                  originX: underlayMoveDraft.originX + dx,
                  originY: underlayMoveDraft.originY + dy,
                },
              },
            ]);
            setUnderlayMoveDraft(null);
            setHint("Blueprint moved.");
            return;
          }
          if (placementEditDraft) {
            const op = placementEditDraftToOp(placementEditDraft);
            const parent =
              placementEditDraft.mode === "placementMove"
                ? parentPlacementAtPoint(
                    placementEditDraft.current,
                    placements.filter(
                      (placement) =>
                        placement._id !== placementEditDraft.placement._id,
                    ),
                  )
                : undefined;
            if (
              parent &&
              !isPlacementDescendant(
                parent._id,
                placementEditDraft.placement._id,
                placements,
              )
            ) {
              setContainmentOffer({
                kind: "move",
                child: placementEditDraft.placement,
                point: placementEditDraft.current,
                parent,
              });
              setPlacementEditDraft(null);
              setHint(
                `Move ${placementEditDraft.placement.shortId} relative to ${parent.shortId}.`,
              );
              return;
            }
            if (op) {
              void commitOps([op]);
              setHint("Placement updated.");
            }
            setPlacementEditDraft(null);
            return;
          }
          if (editDraft) {
            const op = editDraftToOp(editDraft);
            if (op) {
              void commitOps([op]);
              setHint("Geometry updated.");
            }
            setEditDraft(null);
            return;
          }
          if (rectStart && cursorPoint) {
            const points = rectanglePoints(rectStart, cursorPoint);
            if (polygonArea(points) >= 4) {
              void commitOps([
                {
                  type: "createEntity",
                  entity: {
                    levelId: level._id,
                    entityType: "room",
                    room: { points },
                  },
                },
              ]);
              setHint("Room added.");
            } else {
              setHint("Room is too small.");
            }
            setRectStart(null);
            setCursorPoint(null);
          }
          dragRef.current = null;
        }}
        onPointerCancel={(event) => {
          svgPointerDownIds.current.delete(event.pointerId);
          dragRef.current = null;
        }}
        onDoubleClick={() => {
          if (activeTool === "wall" && wallStart) {
            setWallStart(null);
            setCursorPoint(null);
            setHint("Wall chain finished.");
            return;
          }
          if (
            (activeTool === "roomPolygon" || activeTool === "zone") &&
            polygonPoints.length >= 3
          ) {
            if (polygonSelfIntersects(polygonPoints)) {
              setHint("Can't close shape: polygon intersects itself.");
              return;
            }
            void commitOps([
              polygonCreateOp(activeTool, level, polygonPoints, zoneKind),
            ]);
            setPolygonPoints([]);
            setCursorPoint(null);
            setHint("Shape added.");
          }
        }}
      >
        <defs>
          <pattern
            id="plan-grid"
            width="24"
            height="24"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M 24 0 L 0 0 0 24"
              fill="none"
              stroke="var(--border)"
              strokeWidth="0.8"
              opacity="0.45"
            />
          </pattern>
          <pattern
            id="plan-zone-driveway"
            width="18"
            height="18"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="18" height="18" fill="var(--muted)" />
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="18"
              stroke="var(--muted-foreground)"
              strokeWidth="2"
              opacity="0.35"
            />
          </pattern>
          <pattern
            id="plan-zone-patio"
            width="24"
            height="24"
            patternUnits="userSpaceOnUse"
          >
            <rect width="24" height="24" fill="var(--card)" />
            <path
              d="M 0 0 H 24 V 24 H 0 Z M 12 0 V 24 M 0 12 H 24"
              fill="none"
              stroke="var(--border)"
              strokeWidth="1"
            />
          </pattern>
        </defs>
        <rect
          x={viewBox.x}
          y={viewBox.y}
          width={viewBox.width}
          height={viewBox.height}
          fill="var(--background)"
          onClick={onClearSelection}
        />
        <rect
          x={viewBox.x}
          y={viewBox.y}
          width={viewBox.width}
          height={viewBox.height}
          fill="url(#plan-grid)"
        />
        <PlanUnderlayImage
          level={underlayPreviewLevel ?? level}
          photo={underlayPhoto}
          imageUrl={resolvedUnderlayUrl}
          calibrating={Boolean(activeUnderlayCalibration)}
        />
        {activeUnderlayCalibration ? (
          <UnderlayCalibrationOverlay
            points={activeUnderlayCalibration.points}
            cursorPoint={cursorPoint}
          />
        ) : null}
        {level.levelType === "outdoor" &&
        entities.length === 0 &&
        !underlayPhoto ? (
          <text
            x={viewBox.x + viewBox.width / 2}
            y={viewBox.y + viewBox.height / 2}
            textAnchor="middle"
            className="fill-muted-foreground text-[12px] font-medium"
          >
            Driveways, sheds, and where the trampoline lands.
          </text>
        ) : null}
        <PlanCanvasScene
          entities={entities}
          walls={walls}
          placements={placements}
          visiblePlacements={visiblePlacements}
          items={items}
          unitSystem={unitSystem}
          selectedIds={selectedIds}
          selectedPlacementIds={selectedPlacementIds}
          hoverId={hoverId}
          hoverPlacementId={hoverPlacementId}
          fitIssues={fitReport.issues}
          onSelect={onSelect}
          onPlacementSelect={onPlacementSelect}
          onHover={setHoverId}
          onPlacementHover={setHoverPlacementId}
        />
        {proposalOverlay}
        {selectedIds
          .map((id) => entities.find((entity) => entity._id === id))
          .filter((entity): entity is PlanEntity => Boolean(entity))
          .map((entity) => (
            <IdChip key={entity._id} entity={entity} wallNames={wallNames} />
          ))}
        {selectedPlacementIds
          .map((id) =>
            visiblePlacements.find((placement) => placement._id === id),
          )
          .filter((placement): placement is PlanPlacement => Boolean(placement))
          .map((placement) => (
            <PlacementIdChip key={placement._id} placement={placement} />
          ))}
        {activeTool === "select"
          ? selectedIds
              .map((id) => entities.find((entity) => entity._id === id))
              .filter((entity): entity is PlanEntity => Boolean(entity))
              .map((entity) => (
                <SelectedEditHandles
                  key={`handles-${entity._id}`}
                  entity={entity}
                  walls={walls}
                  editDraft={editDraft}
                  onStartEdit={startEditDraft}
                />
              ))
          : null}
        {activeTool === "select"
          ? selectedPlacementIds
              .map((id) =>
                visiblePlacements.find((placement) => placement._id === id),
              )
              .filter((placement): placement is PlanPlacement =>
                Boolean(placement),
              )
              .map((placement) => (
                <SelectedPlacementHandles
                  key={`placement-handles-${placement._id}`}
                  placement={placement}
                  editDraft={placementEditDraft}
                  onStartEdit={startPlacementEditDraft}
                />
              ))
          : null}
        <DraftPreview
          activeTool={activeTool}
          wallStart={wallStart}
          rectStart={rectStart}
          polygonPoints={polygonPoints}
          cursorPoint={cursorPoint}
          editDraft={editDraft}
          placementEditDraft={placementEditDraft}
          placingSource={placingSource}
          unitSystem={unitSystem}
        />
        {containmentOffer ? (
          <ContainmentOfferOverlay
            offer={containmentOffer}
            onChoose={(choice) => {
              if (containmentOffer.kind === "create" && choice === "beside") {
                commitPlacementSource(
                  containmentOffer.source,
                  besidePlacementPoint(containmentOffer.parent),
                );
              } else if (
                containmentOffer.kind === "create" &&
                choice !== "beside"
              ) {
                commitPlacementSource(
                  containmentOffer.source,
                  containmentOffer.point,
                  {
                    parentPlacementId: containmentOffer.parent._id,
                    containmentMode: choice,
                  },
                );
              } else if (
                containmentOffer.kind === "move" &&
                choice === "beside"
              ) {
                void commitOps([
                  {
                    type: "setContainment",
                    placementId: containmentOffer.child._id,
                  },
                  {
                    type: "movePlacement",
                    placementId: containmentOffer.child._id,
                    ...besidePlacementPoint(containmentOffer.parent),
                    rotationDeg: containmentOffer.child.rotationDeg,
                  },
                ]);
              } else if (
                containmentOffer.kind === "move" &&
                choice !== "beside"
              ) {
                void commitOps([
                  {
                    type: "setContainment",
                    placementId: containmentOffer.child._id,
                    parentPlacementId: containmentOffer.parent._id,
                    containmentMode: choice,
                  },
                ]);
              }
              setContainmentOffer(null);
            }}
            onCancel={() => setContainmentOffer(null)}
          />
        ) : null}
      </svg>
    </div>
  );
}

function FitWarningsPanel({
  report,
  open,
  onOpenChange,
}: {
  report: FitReport;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const warnings = report.issues.filter(
    (issue) => issue.severity === "warning",
  );
  const unknownSizeIssues = report.issues.filter(
    (issue) => issue.type === "unknownSize",
  );
  const grouped = groupFitIssuesByRoom(report.issues);

  return (
    <div className="absolute right-3 top-3 z-10 w-[min(22rem,calc(100%-1.5rem))] rounded-lg border border-border bg-card/95 shadow-sm">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left"
        onClick={() => onOpenChange(!open)}
      >
        <span className="text-xs font-semibold">Fit warnings</span>
        <span className="flex items-center gap-2">
          {unknownSizeIssues.length ? (
            <Badge variant="outline">{unknownSizeIssues.length} unknown</Badge>
          ) : null}
          <Badge variant={warnings.length ? "destructive" : "outline"}>
            {warnings.length}
          </Badge>
        </span>
      </button>
      {open ? (
        <div className="max-h-80 overflow-y-auto border-t border-border p-3">
          {report.issues.length ? (
            <div className="grid gap-3">
              {grouped.map(([roomLabel, issues]) => (
                <div key={roomLabel} className="grid gap-1">
                  <div className="text-[11px] font-semibold text-muted-foreground">
                    {roomLabel}
                  </div>
                  {issues.map((issue) => (
                    <button
                      key={`${issue.type}-${issue.placementShortId}-${issue.message}`}
                      type="button"
                      className={
                        issue.severity === "warning"
                          ? "rounded-md bg-destructive/10 px-2 py-1 text-left text-xs leading-5 text-destructive"
                          : "rounded-md bg-secondary px-2 py-1 text-left text-xs leading-5 text-secondary-foreground"
                      }
                      onClick={() =>
                        void navigator.clipboard?.writeText(issue.message)
                      }
                    >
                      {issue.message}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs leading-5 text-muted-foreground">
              No fit warnings for placed items on this level.
            </p>
          )}
          <p className="mt-3 text-[11px] leading-4 text-muted-foreground">
            Door fit assumes items can tilt through openings; tall rigid items
            may differ. This is not multi-room pathfinding. Double-check tight
            fits with a tape measure.
          </p>
          <div className="mt-2 text-[11px] text-muted-foreground">
            Checked in {report.durationMs.toFixed(1)}ms
          </div>
        </div>
      ) : null}
    </div>
  );
}

function isEditableEventTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

function placementSourceFields(source: PlacementTraySource) {
  switch (source.kind) {
    case "template":
      return { templateKey: source.templateKey };
    case "item":
      return { itemId: source.itemId };
    case "planned":
      return { plannedItemId: source.plannedItemId };
    case "box":
      return { boxId: source.boxId };
  }
}

function toolHint(
  tool: DrawingTool,
  levelType: PlanLevel["levelType"] | undefined,
) {
  switch (tool) {
    case "select":
      return "Select or drag to pan";
    case "wall":
      return "Click start, then click end. Shift locks orthogonal.";
    case "roomRect":
      return "Drag a rectangle room.";
    case "roomPolygon":
      return "Click vertices, Enter closes.";
    case "opening":
      return "Click near a wall to place an opening.";
    case "feature":
      return "Click to stamp the selected feature.";
    case "annotation":
      return "Click to add annotation text.";
    case "zone":
      return levelType === "outdoor"
        ? "Click outdoor zone vertices, Enter closes."
        : "Switch to Yard for zones.";
  }
}
