import dynamic from "next/dynamic";
import { Lock, Map, Trash2, Unlock } from "lucide-react";
import type { Id } from "../../../convex/_generated/dataModel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type FitReport } from "@/lib/plan-geometry/fit";
import { type WallDisplayName } from "@/lib/plan-geometry/naming";
import {
  displayLabel,
  placementDisplayLabel,
} from "@/lib/plan-geometry/studio";
import { type ApplyPlanOpsResult, type PlanOp } from "@/lib/plan-ops";
import type {
  ActivePlanDocument,
  MoveItem,
  PlanEntity,
  PlanPlacement,
} from "./plan-workspace-types";
import { SideRailPanelFallback } from "./plan-side-rail-tabs";

const EntityInspector = dynamic(
  () =>
    import("./plan-selection-inspector").then(
      (module) => module.EntityInspector,
    ),
  { loading: SideRailPanelFallback },
);
const PlacementInspector = dynamic(
  () =>
    import("./plan-selection-inspector").then(
      (module) => module.PlacementInspector,
    ),
  { loading: SideRailPanelFallback },
);

export function PlanInspector({
  document,
  selectedEntities,
  selectedPlacements,
  placements,
  items,
  fitReport,
  unitSystem,
  wallNames,
  onApplyOps,
  onPlacementSelect,
  onDeleteSelected,
  onLinkTemplateToItem,
}: {
  document: ActivePlanDocument;
  selectedEntities: PlanEntity[];
  selectedPlacements: PlanPlacement[];
  placements: PlanPlacement[];
  items: MoveItem[];
  fitReport: FitReport;
  unitSystem: "imperial" | "metric";
  wallNames: Map<string, WallDisplayName>;
  onApplyOps: (ops: PlanOp[]) => Promise<ApplyPlanOpsResult>;
  onPlacementSelect: (placementId: string, additive: boolean) => void;
  onDeleteSelected: () => Promise<void>;
  onLinkTemplateToItem: (
    placement: PlanPlacement,
    itemId: Id<"items">,
    backfillDimensions: boolean,
  ) => Promise<void>;
}) {
  const selectedEntity = selectedEntities[0];
  const selectedPlacement = selectedPlacements[0];
  const selectedCount = selectedEntities.length + selectedPlacements.length;
  const multi = selectedCount > 1;

  async function copySelectedLabel() {
    if (selectedEntity) {
      await navigator.clipboard?.writeText(
        displayLabel(selectedEntity, wallNames),
      );
      return;
    }
    if (selectedPlacement) {
      await navigator.clipboard?.writeText(
        placementDisplayLabel(selectedPlacement),
      );
      return;
    }
  }

  async function setSelectedLock(locked: boolean) {
    if (!selectedCount) {
      return;
    }
    await onApplyOps([
      ...selectedEntities.map((entity) => ({
        type: "updateEntity" as const,
        entityId: entity._id,
        patch: { locked },
      })),
      ...selectedPlacements.map((placement) => ({
        type: "updatePlacement" as const,
        placementId: placement._id,
        patch: { locked },
      })),
    ]);
  }

  return (
    <div className="rounded-md border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Inspector</h3>
        {selectedCount ? (
          <Badge variant="outline">{selectedCount} selected</Badge>
        ) : null}
      </div>

      {!selectedCount ? (
        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          Select a room, wall, opening, feature, zone, annotation, or placement
          to inspect its shared ID and editable properties.
        </p>
      ) : multi ? (
        <div className="mt-3 space-y-3">
          <p className="text-xs text-muted-foreground">
            Bulk actions apply through the plan op layer.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setSelectedLock(true)}
            >
              <Lock className="size-4" aria-hidden="true" />
              Lock
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setSelectedLock(false)}
            >
              <Unlock className="size-4" aria-hidden="true" />
              Unlock
            </Button>
            <Button size="sm" variant="destructive" onClick={onDeleteSelected}>
              <Trash2 className="size-4" aria-hidden="true" />
              Delete
            </Button>
          </div>
        </div>
      ) : selectedPlacement ? (
        <PlacementInspector
          placement={selectedPlacement}
          placements={placements}
          items={items}
          fitReport={fitReport}
          unitSystem={unitSystem}
          onApplyOps={onApplyOps}
          onPlacementSelect={onPlacementSelect}
          onCopy={copySelectedLabel}
          onDeleteSelected={onDeleteSelected}
          onLinkTemplateToItem={onLinkTemplateToItem}
        />
      ) : selectedEntity ? (
        <EntityInspector
          selectedEntity={selectedEntity}
          unitSystem={unitSystem}
          fitReport={fitReport}
          wallNames={wallNames}
          onApplyOps={onApplyOps}
          onDeleteSelected={onDeleteSelected}
          copySelectedLabel={copySelectedLabel}
        />
      ) : null}

      <div className="mt-4 border-t border-border pt-3">
        <h4 className="text-xs font-semibold">Plan settings</h4>
        <div className="mt-2 grid gap-2">
          <Input
            aria-label="Plan name"
            defaultValue={document.plan.name}
            onBlur={(event) =>
              onApplyOps([
                {
                  type: "updatePlanSettings",
                  patch: { name: event.currentTarget.value },
                },
              ])
            }
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              aria-label="North angle"
              type="number"
              defaultValue={document.plan.northAngleDeg}
              onBlur={(event) =>
                onApplyOps([
                  {
                    type: "updatePlanSettings",
                    patch: {
                      northAngleDeg: Number(event.currentTarget.value),
                    },
                  },
                ])
              }
            />
            <Input
              aria-label="Grid snap inches"
              type="number"
              defaultValue={document.plan.gridSnapIn}
              onBlur={(event) =>
                onApplyOps([
                  {
                    type: "updatePlanSettings",
                    patch: { gridSnapIn: Number(event.currentTarget.value) },
                  },
                ])
              }
            />
          </div>
        </div>
      </div>
    </div>
  );
}
