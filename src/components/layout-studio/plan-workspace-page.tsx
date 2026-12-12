"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import dynamic from "next/dynamic";
import { Home, MousePointer2, DraftingCompass } from "lucide-react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { FeatureUnavailable } from "@/components/feature-unavailable";
import { MoveWorkspaceHeader } from "@/components/move-workspace-header";
import { useMoveWorkspace } from "@/components/move-workspace-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { wallDisplayNames } from "@/lib/plan-geometry/naming";
import { buildFitReport, planOpErrorMessage } from "@/lib/plan-geometry/studio";
import { planTemplateByKey } from "@/lib/plan-templates";
import { createPlanBatchId, usePlanHistory, type PlanOp } from "@/lib/plan-ops";
import { flagEnabled } from "@/lib/feature-flags";
import { PlanCanvas } from "./plan-canvas";
import { PlanInspector } from "./plan-inspector";
import { usePlanProposalPreview } from "./plan-proposal-preview";
import { PlanSideRailTabs, SideRailPanelFallback } from "./plan-side-rail-tabs";
import { ToolPalette } from "./plan-tool-palette";
import type {
  ActivePlanDocument,
  OpeningKind,
  PlacementTraySource,
  PlanPlacement,
  UnderlayCalibration,
} from "./plan-workspace-types";
import type {
  StudioDrawingTool as DrawingTool,
  StudioFeatureKind as FeatureKind,
  StudioZoneKind as ZoneKind,
} from "@/lib/plan-geometry/studio";

const PlanProposalReview = dynamic(
  () =>
    import("./plan-proposal-review").then(
      (module) => module.PlanProposalReview,
    ),
  { loading: SideRailPanelFallback },
);
const UnderlayPanel = dynamic(
  () => import("./plan-blueprint-setup").then((module) => module.UnderlayPanel),
  { loading: SideRailPanelFallback },
);
const TemplatePlacementPanel = dynamic(
  () =>
    import("./plan-placement-setup").then(
      (module) => module.TemplatePlacementPanel,
    ),
  { loading: SideRailPanelFallback },
);

export function PlanWorkspacePage() {
  const { featureFlags, householdId, moveId, selectedMove } =
    useMoveWorkspace();
  const enabled = flagEnabled(featureFlags, "layoutStudio", false);
  const document = useQuery(
    api.floorPlans.getActiveDocumentForMove,
    enabled && householdId && moveId ? { householdId, moveId } : "skip",
  );
  const createFloorPlan = useMutation(api.floorPlans.createFloorPlan);
  const seedExampleHome = useMutation(api.planOps.seedExampleHome);
  const [busy, setBusy] = useState<"create" | "seed" | null>(null);

  async function handleCreatePlan() {
    if (!householdId || !moveId) {
      return;
    }

    setBusy("create");
    try {
      await createFloorPlan({ householdId, moveId });
    } finally {
      setBusy(null);
    }
  }

  async function handleLoadExampleHome() {
    if (!householdId || !moveId) {
      return;
    }

    setBusy("seed");
    try {
      const planId =
        document?.plan._id ??
        (
          await createFloorPlan({
            householdId,
            moveId,
            name: "Example destination plan",
          })
        ).planId;
      await seedExampleHome({ householdId, moveId, planId });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <MoveWorkspaceHeader
        title="Layout Studio"
        description="Draw the destination home and yard, then use it as the placement map for move day."
      />

      {!enabled ? (
        <FeatureUnavailable
          title="Layout Studio is not enabled"
          description="This experimental planner is behind a feature flag while the data model and renderer settle."
        />
      ) : document === undefined ? (
        <PlanLoadingState />
      ) : document === null ? (
        <PlanEmptyState
          busy={busy}
          onCreatePlan={handleCreatePlan}
          onLoadExampleHome={handleLoadExampleHome}
        />
      ) : (
        <PlanStudioSurface
          document={document}
          unitSystem={selectedMove?.unitSystem ?? "imperial"}
          busy={busy}
          onLoadExampleHome={handleLoadExampleHome}
        />
      )}
    </div>
  );
}

function PlanLoadingState() {
  return (
    <section className="grid min-h-[520px] place-items-center rounded-lg border border-border bg-card">
      <div className="text-sm text-muted-foreground">Loading plan...</div>
    </section>
  );
}

function PlanEmptyState({
  busy,
  onCreatePlan,
  onLoadExampleHome,
}: {
  busy: "create" | "seed" | null;
  onCreatePlan: () => void;
  onLoadExampleHome: () => void;
}) {
  return (
    <section className="grid min-h-[520px] place-items-center rounded-lg border border-dashed border-border bg-card p-6">
      <div className="max-w-xl text-center">
        <div className="mx-auto grid size-12 place-items-center rounded-lg border border-border bg-secondary">
          <Home
            className="size-5 text-secondary-foreground"
            aria-hidden="true"
          />
        </div>
        <h3 className="mt-4 text-lg font-semibold">
          Start the destination plan
        </h3>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Layout Studio turns rooms, walls, doors, and yard zones into a shared
          map for the move. Start blank, or load a sample home so the renderer
          has walls, openings, labels, and a Yard level to inspect.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button onClick={onCreatePlan} disabled={busy !== null}>
            <Home className="size-4" aria-hidden="true" />
            {busy === "create" ? "Creating..." : "Create plan"}
          </Button>
          <Button
            variant="outline"
            onClick={onLoadExampleHome}
            disabled={busy !== null}
          >
            <DraftingCompass className="size-4" aria-hidden="true" />
            {busy === "seed" ? "Loading..." : "Load example home"}
          </Button>
        </div>
      </div>
    </section>
  );
}

function PlanStudioSurface({
  document,
  unitSystem,
  busy,
  onLoadExampleHome,
}: {
  document: ActivePlanDocument;
  unitSystem: "imperial" | "metric";
  busy: "create" | "seed" | null;
  onLoadExampleHome: () => void;
}) {
  const [levelId, setLevelId] = useState<Id<"planLevels"> | null>(
    document.levels[0]?._id ?? null,
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedPlacementIds, setSelectedPlacementIds] = useState<string[]>(
    [],
  );
  const [placingSource, setPlacingSource] =
    useState<PlacementTraySource | null>(null);
  const [opError, setOpError] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<DrawingTool>("select");
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [openingKind, setOpeningKind] = useState<OpeningKind>("door");
  const [featureKind, setFeatureKind] = useState<FeatureKind>("counter");
  const [zoneKind, setZoneKind] = useState<ZoneKind>("driveway");
  const [underlayCalibration, setUnderlayCalibration] =
    useState<UnderlayCalibration | null>(null);
  const [underlayMoveLevelId, setUnderlayMoveLevelId] =
    useState<Id<"planLevels"> | null>(null);
  const [proposalBusy, setProposalBusy] = useState<"apply" | "reject" | null>(
    null,
  );
  const [revertingBatchId, setRevertingBatchId] = useState<string | null>(null);
  const applyOpsMutation = useMutation(api.planOps.applyOps);
  const revertBatchMutation = useMutation(api.planOps.revertBatch);
  const updateItemMutation = useMutation(api.items.update);
  const proposals = useQuery(api.planOps.listProposals, {
    householdId: document.plan.householdId,
    moveId: document.plan.moveId,
    planId: document.plan._id,
    includeReviewed: true,
  });
  const moveItems = useQuery(api.items.listForMove, {
    householdId: document.plan.householdId,
    moveId: document.plan.moveId,
  });
  const moveBoxes = useQuery(api.boxes.listForMove, {
    householdId: document.plan.householdId,
    moveId: document.plan.moveId,
  });
  const historyApplyOps = useCallback(
    (batchId: string, ops: PlanOp[]) =>
      applyOpsMutation({
        householdId: document.plan.householdId,
        moveId: document.plan.moveId,
        planId: document.plan._id,
        batchId,
        ops,
      }),
    [applyOpsMutation, document.plan],
  );
  const historyRevertBatch = useCallback(
    (batchId: string) =>
      revertBatchMutation({
        householdId: document.plan.householdId,
        moveId: document.plan.moveId,
        planId: document.plan._id,
        batchId,
      }),
    [document.plan, revertBatchMutation],
  );
  const { apply: applyHistory, undo } = usePlanHistory({
    applyOps: historyApplyOps,
    revertBatch: historyRevertBatch,
  });
  const activeLevel =
    document.levels.find((level) => level._id === levelId) ??
    document.levels[0];
  const activeUnderlayPhoto = activeLevel?.underlay
    ? document.underlayPhotos.find(
        (photo) => photo._id === activeLevel.underlay?.photoId,
      )
    : undefined;
  const levelEntities = useMemo(
    () =>
      activeLevel
        ? document.entities.filter(
            (entity) => entity.levelId === activeLevel._id,
          )
        : [],
    [activeLevel, document.entities],
  );
  const levelPlacements = useMemo(
    () =>
      activeLevel
        ? document.placements
            .filter((placement) => placement.levelId === activeLevel._id)
            .sort((a, b) => a.zOrder - b.zOrder)
        : [],
    [activeLevel, document.placements],
  );
  const selectedEntities = useMemo(
    () =>
      document.entities.filter((entity) => selectedIds.includes(entity._id)),
    [document.entities, selectedIds],
  );
  const selectedPlacements = useMemo(
    () =>
      document.placements.filter((placement) =>
        selectedPlacementIds.includes(placement._id),
      ),
    [document.placements, selectedPlacementIds],
  );
  const wallNames = useMemo(
    () =>
      wallDisplayNames({
        walls: document.entities
          .filter((entity) => entity.wall)
          .map((entity) => ({
            shortId: entity.shortId,
            name: entity.name,
            wall: entity.wall,
          })),
        rooms: document.entities
          .filter((entity) => entity.room)
          .map((entity) => ({
            shortId: entity.shortId,
            name: entity.name,
            room: entity.room,
          })),
        northAngleDeg: document.plan.northAngleDeg,
      }),
    [document.entities, document.plan.northAngleDeg],
  );
  const fitReport = useMemo(
    () =>
      buildFitReport({
        entities: levelEntities,
        placements: levelPlacements,
        items: moveItems ?? [],
        boxes: moveBoxes ?? [],
      }),
    [levelEntities, levelPlacements, moveBoxes, moveItems],
  );
  const proposalPreview = usePlanProposalPreview(
    document,
    proposals,
    setOpError,
  );

  const { GhostOverlay, selectedProposalPreview } = proposalPreview;

  const applyPlanOps = useCallback(
    async (ops: PlanOp[]) => {
      try {
        const result = await applyHistory(ops, createPlanBatchId("layout"));
        setOpError(null);
        return result;
      } catch (error) {
        setOpError(planOpErrorMessage(error));
        return {
          batchId: "failed",
          created: {
            levelIds: [],
            entityIds: [],
            placementIds: [],
          },
        };
      }
    },
    [applyHistory],
  );

  const toggleSelection = useCallback((entityId: string, additive: boolean) => {
    if (!additive) {
      setSelectedPlacementIds([]);
    }
    setSelectedIds((current) => {
      if (!additive) {
        return [entityId];
      }
      return current.includes(entityId)
        ? current.filter((id) => id !== entityId)
        : [...current, entityId];
    });
  }, []);

  const togglePlacementSelection = useCallback(
    (placementId: string, additive: boolean) => {
      if (!additive) {
        setSelectedIds([]);
      }
      setSelectedPlacementIds((current) => {
        if (!additive) {
          return [placementId];
        }
        return current.includes(placementId)
          ? current.filter((id) => id !== placementId)
          : [...current, placementId];
      });
    },
    [],
  );

  const deleteSelected = useCallback(async () => {
    if (!selectedEntities.length && !selectedPlacements.length) {
      return;
    }
    await applyPlanOps([
      ...selectedEntities.map((entity) => ({
        type: "deleteEntity" as const,
        entityId: entity._id,
      })),
      ...selectedPlacements.map((placement) => ({
        type: "deletePlacement" as const,
        placementId: placement._id,
      })),
    ]);
    setSelectedIds([]);
    setSelectedPlacementIds([]);
  }, [applyPlanOps, selectedEntities, selectedPlacements]);

  const linkTemplatePlacementToItem = useCallback(
    async (
      placement: PlanPlacement,
      itemId: Id<"items">,
      backfillDimensions: boolean,
    ) => {
      const template = planTemplateByKey(placement.templateKey);
      if (!template) {
        return;
      }
      await applyPlanOps([
        {
          type: "updatePlacement",
          placementId: placement._id,
          patch: {
            itemId,
            footprintOverrideIn: {
              lengthIn: template.lengthIn,
              widthIn: template.widthIn,
            },
          },
        },
      ]);
      if (backfillDimensions) {
        await updateItemMutation({
          householdId: document.plan.householdId,
          moveId: document.plan.moveId,
          itemId,
          dimensionsIn: {
            lengthIn: template.lengthIn,
            widthIn: template.widthIn,
            heightIn: template.heightIn,
          },
          dimensionsConfidence: "medium",
        });
      }
    },
    [applyPlanOps, document.plan, updateItemMutation],
  );

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSelectedIds([]);
        setSelectedPlacementIds([]);
        setPlacingSource(null);
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        if (selectedIds.length || selectedPlacementIds.length) {
          event.preventDefault();
          void deleteSelected();
        }
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        void undo();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [deleteSelected, selectedIds.length, selectedPlacementIds.length, undo]);

  return (
    <section className="overflow-hidden rounded-lg border border-border bg-card">
      <h2 className="sr-only">Plan workspace</h2>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Badge variant="secondary">{document.plan.kind}</Badge>
          <span className="truncate text-sm font-medium">
            {document.plan.name}
          </span>
          <span className="text-xs text-muted-foreground">
            {levelEntities.length} entities
          </span>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={onLoadExampleHome}
          disabled={busy !== null}
        >
          <DraftingCompass className="size-4" aria-hidden="true" />
          {busy === "seed" ? "Loading..." : "Load example"}
        </Button>
      </div>
      {opError ? (
        <div className="border-b border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {opError}
        </div>
      ) : null}

      <div className="grid gap-0 lg:grid-cols-[72px_minmax(0,1fr)_260px]">
        <ToolPalette
          activeTool={activeTool}
          onToolChange={setActiveTool}
          snapEnabled={snapEnabled}
          onSnapChange={setSnapEnabled}
          openingKind={openingKind}
          onOpeningKindChange={setOpeningKind}
          featureKind={featureKind}
          onFeatureKindChange={setFeatureKind}
          zoneKind={zoneKind}
          onZoneKindChange={setZoneKind}
          levelType={activeLevel?.levelType ?? "indoor"}
        />
        <PlanCanvas
          key={activeLevel?._id ?? "empty"}
          plan={document.plan}
          level={activeLevel}
          entities={levelEntities}
          placements={levelPlacements}
          items={moveItems ?? []}
          underlayPhoto={activeUnderlayPhoto}
          unitSystem={unitSystem}
          activeTool={activeTool}
          snapEnabled={snapEnabled}
          openingKind={openingKind}
          featureKind={featureKind}
          zoneKind={zoneKind}
          selectedIds={selectedIds}
          selectedPlacementIds={selectedPlacementIds}
          placingSource={placingSource}
          fitReport={fitReport}
          wallNames={wallNames}
          proposalOverlay={
            GhostOverlay && selectedProposalPreview && activeLevel ? (
              <GhostOverlay
                levelId={activeLevel._id}
                entities={levelEntities}
                placements={levelPlacements}
                preview={selectedProposalPreview}
              />
            ) : null
          }
          underlayCalibration={underlayCalibration}
          underlayMoveActive={Boolean(
            activeLevel && underlayMoveLevelId === activeLevel._id,
          )}
          onUnderlayCalibrationChange={setUnderlayCalibration}
          onUnderlayMoveActiveChange={(active) =>
            setUnderlayMoveLevelId(
              active && activeLevel ? activeLevel._id : null,
            )
          }
          onApplyOps={applyPlanOps}
          onSelect={toggleSelection}
          onPlacementSelect={togglePlacementSelection}
          onClearSelection={() => {
            setSelectedIds([]);
            setSelectedPlacementIds([]);
          }}
          onToolChange={setActiveTool}
          onPlacementSourcePlaced={() => setPlacingSource(null)}
        />
        <div className="border-t border-border p-4 lg:border-l lg:border-t-0">
          <PlanSideRailTabs
            review={
              <PlanProposalReview
                plan={document.plan}
                proposals={proposalPreview}
                proposalBusy={proposalBusy}
                revertingBatchId={revertingBatchId}
                setProposalBusy={setProposalBusy}
                setRevertingBatchId={setRevertingBatchId}
                onError={setOpError}
              />
            }
            inspect={
              <div className="space-y-4">
                <PlanInspector
                  document={document}
                  selectedEntities={selectedEntities}
                  selectedPlacements={selectedPlacements}
                  placements={document.placements}
                  items={moveItems ?? []}
                  fitReport={fitReport}
                  unitSystem={unitSystem}
                  wallNames={wallNames}
                  onApplyOps={applyPlanOps}
                  onPlacementSelect={togglePlacementSelection}
                  onDeleteSelected={deleteSelected}
                  onLinkTemplateToItem={linkTemplatePlacementToItem}
                />
                <div>
                  <h3 className="text-sm font-semibold">Levels</h3>
                  <div className="mt-3 grid gap-2">
                    {document.levels.map((level) => (
                      <Button
                        key={level._id}
                        variant={
                          level._id === activeLevel?._id
                            ? "secondary"
                            : "outline"
                        }
                        className="justify-start"
                        onClick={() => setLevelId(level._id)}
                      >
                        {level.name}
                        <Badge className="ml-auto" variant="outline">
                          {level.levelType}
                        </Badge>
                      </Button>
                    ))}
                  </div>
                </div>
                <div className="rounded-md border border-border p-3 text-xs leading-5 text-muted-foreground">
                  <div className="flex items-center gap-2 font-medium text-foreground">
                    <MousePointer2 className="size-4" aria-hidden="true" />
                    Read-only viewer
                  </div>
                  <p className="mt-2">
                    Drag the canvas to pan. Use the zoom controls or mouse wheel
                    to inspect walls, door swings, room areas, and yard zones.
                  </p>
                </div>
              </div>
            }
            blueprint={
              <UnderlayPanel
                householdId={document.plan.householdId}
                moveId={document.plan.moveId}
                level={activeLevel}
                underlayPhoto={activeUnderlayPhoto}
                calibration={underlayCalibration}
                moving={Boolean(
                  activeLevel && underlayMoveLevelId === activeLevel._id,
                )}
                onCalibrationChange={setUnderlayCalibration}
                onMovingChange={(moving) =>
                  setUnderlayMoveLevelId(
                    moving && activeLevel ? activeLevel._id : null,
                  )
                }
                onApplyOps={applyPlanOps}
              />
            }
            place={
              <TemplatePlacementPanel
                householdId={document.plan.householdId}
                moveId={document.plan.moveId}
                level={activeLevel}
                placements={document.placements}
                items={moveItems ?? []}
                boxes={moveBoxes ?? []}
                placingSource={placingSource}
                onBeginPlacement={(source) => {
                  setActiveTool("select");
                  setPlacingSource(source);
                }}
                onCancelPlacement={() => setPlacingSource(null)}
              />
            }
          />
        </div>
      </div>
    </section>
  );
}
