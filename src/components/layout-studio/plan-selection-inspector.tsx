import { useMemo, useState } from "react";
import {
  Clipboard,
  Lock,
  Map,
  Palette,
  RotateCw,
  Trash2,
  Unlock,
} from "lucide-react";
import type { Id } from "../../../convex/_generated/dataModel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type FitIssue, type FitReport } from "@/lib/plan-geometry/fit";
import { type WallDisplayName } from "@/lib/plan-geometry/naming";
import {
  autoEntityLabel,
  displayLabel,
  entityMetric,
  normalizeDegrees,
  placementDisplayLabel,
  placementFootprint,
  placementMeasurementConfidence,
  placementMetric,
} from "@/lib/plan-geometry/studio";
import {
  placementBorderStyle,
  isPlacementDescendant,
} from "@/lib/plan-placements";
import { planTemplateByKey } from "@/lib/plan-templates";
import { type ApplyPlanOpsResult, type PlanOp } from "@/lib/plan-ops";
import type {
  MoveItem,
  PlanEntity,
  PlanPlacement,
} from "./plan-workspace-types";

export function EntityInspector({
  selectedEntity,
  unitSystem,
  fitReport,
  wallNames,
  onApplyOps,
  onDeleteSelected,
  copySelectedLabel,
}: {
  selectedEntity: PlanEntity;
  unitSystem: "imperial" | "metric";
  fitReport: FitReport;
  wallNames: Map<string, WallDisplayName>;
  onApplyOps: (ops: PlanOp[]) => Promise<ApplyPlanOpsResult>;
  onDeleteSelected: () => Promise<void>;
  copySelectedLabel: () => Promise<void>;
}) {
  return (
    <div className="mt-3 space-y-3">
      <div className="grid gap-1">
        <label className="text-xs font-medium" htmlFor="entity-name">
          Name
        </label>
        <Input
          id="entity-name"
          defaultValue={selectedEntity.name ?? ""}
          placeholder={autoEntityLabel(selectedEntity, wallNames)}
          disabled={selectedEntity.locked}
          onBlur={(event) => {
            void onApplyOps([
              {
                type: "renameEntity",
                entityId: selectedEntity._id,
                name: event.currentTarget.value,
              },
            ]);
          }}
        />
      </div>
      <div className="grid gap-2 text-xs">
        <InfoRow label="ID" value={selectedEntity.shortId} />
        <InfoRow label="Type" value={selectedEntity.entityType} />
        <InfoRow
          label="Label"
          value={displayLabel(selectedEntity, wallNames).replace(
            `${selectedEntity.shortId} — `,
            "",
          )}
        />
        <InfoRow
          label="Size"
          value={entityMetric(selectedEntity, unitSystem) ?? "Not measured"}
        />
      </div>
      {selectedEntity.opening &&
      (selectedEntity.opening.kind === "door" ||
        selectedEntity.opening.kind === "passage") ? (
        <DoorFitInspector
          doorShortId={selectedEntity.shortId}
          issues={fitReport.doorIssues.get(selectedEntity.shortId) ?? []}
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={copySelectedLabel}>
          <Clipboard className="size-4" aria-hidden="true" />
          Copy ID
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            onApplyOps([
              {
                type: "updateEntity",
                entityId: selectedEntity._id,
                patch: { locked: !selectedEntity.locked },
              },
            ])
          }
        >
          {selectedEntity.locked ? (
            <Unlock className="size-4" aria-hidden="true" />
          ) : (
            <Lock className="size-4" aria-hidden="true" />
          )}
          {selectedEntity.locked ? "Unlock" : "Lock"}
        </Button>
        <Button
          size="sm"
          variant="destructive"
          disabled={selectedEntity.locked}
          onClick={onDeleteSelected}
        >
          <Trash2 className="size-4" aria-hidden="true" />
          Delete
        </Button>
      </div>
      {selectedEntity.opening?.kind === "door" ? (
        <div>
          <div className="mb-2 text-xs font-medium">Door swing</div>
          <div className="flex flex-wrap gap-2">
            {(["left", "right", "none"] as const).map((swing) => (
              <Button
                key={swing}
                size="xs"
                variant={
                  selectedEntity.opening?.swing === swing
                    ? "secondary"
                    : "outline"
                }
                disabled={selectedEntity.locked}
                onClick={() =>
                  onApplyOps([
                    {
                      type: "updateEntity",
                      entityId: selectedEntity._id,
                      patch: {
                        opening: {
                          ...selectedEntity.opening!,
                          swing,
                        },
                      },
                    },
                  ])
                }
              >
                {swing}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      <div>
        <div className="mb-2 flex items-center gap-2 text-xs font-medium">
          <Palette className="size-3.5" aria-hidden="true" />
          Color
        </div>
        <div className="flex flex-wrap gap-2">
          {["var(--chart-1)", "var(--chart-2)", "var(--chart-4)"].map(
            (color) => (
              <button
                key={color}
                type="button"
                className="size-7 rounded-md border border-border"
                style={{ background: color }}
                disabled={selectedEntity.locked}
                aria-label={`Set color ${color}`}
                onClick={() =>
                  onApplyOps([
                    {
                      type: "updateEntity",
                      entityId: selectedEntity._id,
                      patch: { color },
                    },
                  ])
                }
              />
            ),
          )}
          <Button
            size="xs"
            variant="outline"
            disabled={selectedEntity.locked}
            onClick={() =>
              onApplyOps([
                {
                  type: "updateEntity",
                  entityId: selectedEntity._id,
                  patch: { color: "" },
                },
              ])
            }
          >
            Clear
          </Button>
        </div>
      </div>
    </div>
  );
}

export function PlacementInspector({
  placement,
  placements,
  items,
  fitReport,
  unitSystem,
  onApplyOps,
  onPlacementSelect,
  onCopy,
  onDeleteSelected,
  onLinkTemplateToItem,
}: {
  placement: PlanPlacement;
  placements: PlanPlacement[];
  items: MoveItem[];
  fitReport: FitReport;
  unitSystem: "imperial" | "metric";
  onApplyOps: (ops: PlanOp[]) => Promise<ApplyPlanOpsResult>;
  onPlacementSelect: (placementId: string, additive: boolean) => void;
  onCopy: () => Promise<void>;
  onDeleteSelected: () => Promise<void>;
  onLinkTemplateToItem: (
    placement: PlanPlacement,
    itemId: Id<"items">,
    backfillDimensions: boolean,
  ) => Promise<void>;
}) {
  const [linkItemId, setLinkItemId] = useState<Id<"items"> | "">("");
  const [backfillTemplateDimensions, setBackfillTemplateDimensions] =
    useState(true);
  const [linkingItem, setLinkingItem] = useState(false);
  const template = planTemplateByKey(placement.templateKey);
  const linkedItem = placement.itemId
    ? items.find((item) => item._id === placement.itemId)
    : undefined;
  const itemsById = useMemo(
    () =>
      new globalThis.Map<string, MoveItem>(
        items.map((item) => [item._id, item]),
      ),
    [items],
  );
  const linkableItems = useMemo(
    () =>
      [...items].sort((first, second) => first.name.localeCompare(second.name)),
    [items],
  );
  const footprint = placementFootprint(placement);
  const border = placementBorderStyle(
    footprint,
    placementMeasurementConfidence(placement, itemsById),
  );
  const confidenceLabel = border.marker
    ? "Unknown footprint"
    : border.dashArray
      ? "Estimated footprint"
      : "Measured footprint";
  const children = placements.filter(
    (candidate) => candidate.parentPlacementId === placement._id,
  );
  const candidateParents = placements.filter(
    (candidate) =>
      candidate._id !== placement._id &&
      !isPlacementDescendant(candidate._id, placement._id, placements),
  );
  const parent = placement.parentPlacementId
    ? placements.find(
        (candidate) => candidate._id === placement.parentPlacementId,
      )
    : undefined;
  const placementIssues = fitReport.issues.filter(
    (issue) => issue.placementShortId === placement.shortId,
  );

  return (
    <div className="mt-3 space-y-3">
      <div className="grid gap-2 text-xs">
        <InfoRow label="ID" value={placement.shortId} />
        <InfoRow label="Type" value="placement" />
        <InfoRow
          label="Source"
          value={linkedItem?.name ?? template?.label ?? "Move item"}
        />
        <InfoRow label="Size" value={placementMetric(placement, unitSystem)} />
        <InfoRow label="Confidence" value={confidenceLabel} />
        {parent ? (
          <InfoRow label="Contained by" value={parent.shortId} />
        ) : null}
      </div>
      {placementIssues.length ? (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-2">
          <div className="text-xs font-semibold text-destructive">
            Fit warnings
          </div>
          <div className="mt-2 grid gap-1">
            {placementIssues.map((issue) => (
              <button
                key={`${issue.type}-${issue.message}`}
                type="button"
                className="text-left text-xs leading-5 text-destructive"
                onClick={() =>
                  void navigator.clipboard?.writeText(issue.message)
                }
              >
                {issue.message}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {template ? (
        <div className="rounded-md border border-border p-2">
          <div className="text-xs font-semibold">Link template to item</div>
          <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
            Re-point this placement to real inventory while keeping the same
            position, rotation, color, and containment.
          </p>
          <div className="mt-2 grid gap-2">
            <select
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              aria-label="Inventory item for template placement"
              value={linkItemId}
              disabled={placement.locked || linkingItem}
              onChange={(event) =>
                setLinkItemId(event.currentTarget.value as Id<"items">)
              }
            >
              <option value="">Choose item...</option>
              {linkableItems.map((item) => (
                <option key={item._id} value={item._id}>
                  {item.name}
                  {item.destinationRoom || item.room
                    ? ` (${item.destinationRoom ?? item.room})`
                    : ""}
                </option>
              ))}
            </select>
            <label className="flex items-start gap-2 text-xs">
              <input
                type="checkbox"
                className="mt-0.5 size-3.5 accent-primary"
                checked={backfillTemplateDimensions}
                disabled={placement.locked || linkingItem}
                onChange={(event) =>
                  setBackfillTemplateDimensions(event.currentTarget.checked)
                }
              />
              <span>
                Backfill item dimensions from {template.label} as medium
                confidence.
              </span>
            </label>
            <Button
              size="sm"
              variant="outline"
              disabled={!linkItemId || placement.locked || linkingItem}
              onClick={async () => {
                if (!linkItemId) {
                  return;
                }
                setLinkingItem(true);
                try {
                  await onLinkTemplateToItem(
                    placement,
                    linkItemId,
                    backfillTemplateDimensions,
                  );
                } finally {
                  setLinkingItem(false);
                }
              }}
            >
              {linkingItem ? "Linking..." : "Link item"}
            </Button>
          </div>
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <Input
          aria-label="Placement X"
          type="number"
          defaultValue={placement.x}
          disabled={placement.locked}
          onBlur={(event) =>
            onApplyOps([
              {
                type: "movePlacement",
                placementId: placement._id,
                x: Number(event.currentTarget.value),
                y: placement.y,
                rotationDeg: placement.rotationDeg,
              },
            ])
          }
        />
        <Input
          aria-label="Placement Y"
          type="number"
          defaultValue={placement.y}
          disabled={placement.locked}
          onBlur={(event) =>
            onApplyOps([
              {
                type: "movePlacement",
                placementId: placement._id,
                x: placement.x,
                y: Number(event.currentTarget.value),
                rotationDeg: placement.rotationDeg,
              },
            ])
          }
        />
        <Input
          aria-label="Placement rotation"
          type="number"
          defaultValue={Math.round(placement.rotationDeg)}
          disabled={placement.locked}
          onBlur={(event) =>
            onApplyOps([
              {
                type: "movePlacement",
                placementId: placement._id,
                x: placement.x,
                y: placement.y,
                rotationDeg: Number(event.currentTarget.value),
              },
            ])
          }
        />
        <Input
          aria-label="Placement z order"
          type="number"
          defaultValue={placement.zOrder}
          disabled={placement.locked}
          onBlur={(event) =>
            onApplyOps([
              {
                type: "updatePlacement",
                placementId: placement._id,
                patch: { zOrder: Number(event.currentTarget.value) },
              },
            ])
          }
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={onCopy}>
          <Clipboard className="size-4" aria-hidden="true" />
          Copy ID
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            onApplyOps([
              {
                type: "updatePlacement",
                placementId: placement._id,
                patch: { locked: !placement.locked },
              },
            ])
          }
        >
          {placement.locked ? (
            <Unlock className="size-4" aria-hidden="true" />
          ) : (
            <Lock className="size-4" aria-hidden="true" />
          )}
          {placement.locked ? "Unlock" : "Lock"}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={placement.locked}
          onClick={() =>
            onApplyOps([
              {
                type: "movePlacement",
                placementId: placement._id,
                x: placement.x,
                y: placement.y,
                rotationDeg: normalizeDegrees(placement.rotationDeg + 90),
              },
            ])
          }
        >
          <RotateCw className="size-4" aria-hidden="true" />
          Rotate
        </Button>
        <Button
          size="sm"
          variant="destructive"
          disabled={placement.locked}
          onClick={onDeleteSelected}
        >
          <Trash2 className="size-4" aria-hidden="true" />
          Delete
        </Button>
      </div>
      <div className="rounded-md border border-border p-2">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold">Containment</h4>
          {children.length ? (
            <Badge variant="outline">{children.length} direct</Badge>
          ) : null}
        </div>
        <div className="mt-2 grid gap-2">
          {parent ? (
            <div className="flex flex-wrap gap-2">
              {(["inside", "onTop"] as const).map((mode) => (
                <Button
                  key={mode}
                  size="xs"
                  variant={
                    placement.containmentMode === mode ? "secondary" : "outline"
                  }
                  disabled={placement.locked}
                  onClick={() =>
                    onApplyOps([
                      {
                        type: "setContainment",
                        placementId: placement._id,
                        parentPlacementId: parent._id,
                        containmentMode: mode,
                      },
                    ])
                  }
                >
                  {mode === "inside" ? "Inside" : "On top"}
                </Button>
              ))}
              <Button
                size="xs"
                variant="outline"
                disabled={placement.locked}
                onClick={() =>
                  onApplyOps([
                    {
                      type: "setContainment",
                      placementId: placement._id,
                    },
                    {
                      type: "movePlacement",
                      placementId: placement._id,
                      x: parent.x + 36,
                      y: parent.y + 36,
                      rotationDeg: placement.rotationDeg,
                    },
                  ])
                }
              >
                Pop out
              </Button>
            </div>
          ) : null}
          <select
            className="h-8 rounded-md border border-input bg-background text-xs"
            aria-label="Move placement into another placement"
            value=""
            disabled={placement.locked || !candidateParents.length}
            onChange={(event) => {
              const parentPlacementId = event.currentTarget.value;
              if (!parentPlacementId) {
                return;
              }
              void onApplyOps([
                {
                  type: "setContainment",
                  placementId: placement._id,
                  parentPlacementId,
                  containmentMode: "inside",
                },
              ]);
            }}
          >
            <option value="">Move into...</option>
            {candidateParents.map((candidate) => (
              <option key={candidate._id} value={candidate._id}>
                {candidate.shortId} {placementDisplayLabel(candidate)}
              </option>
            ))}
          </select>
          {children.length ? (
            <div className="grid gap-2">
              {(["inside", "onTop"] as const).map((mode) => {
                const grouped = children.filter(
                  (child) => child.containmentMode === mode,
                );
                if (!grouped.length) {
                  return null;
                }
                return (
                  <div key={mode} className="grid gap-1">
                    <div className="text-[11px] font-medium text-muted-foreground">
                      {mode === "inside" ? "Inside" : "On top"} (
                      {grouped.length})
                    </div>
                    {grouped.map((child, index) => {
                      const childCandidateParents = placements.filter(
                        (candidate) =>
                          candidate._id !== child._id &&
                          !isPlacementDescendant(
                            candidate._id,
                            child._id,
                            placements,
                          ),
                      );

                      return (
                        <div
                          key={child._id}
                          className="rounded-md border border-border p-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              className="truncate text-left text-xs font-medium"
                              onClick={() =>
                                onPlacementSelect(child._id, false)
                              }
                            >
                              {placementDisplayLabel(child)}
                            </button>
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() =>
                                onApplyOps([
                                  {
                                    type: "deletePlacement",
                                    placementId: child._id,
                                  },
                                ])
                              }
                            >
                              Unplace
                            </Button>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1">
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() =>
                                onApplyOps([
                                  {
                                    type: "setContainment",
                                    placementId: child._id,
                                  },
                                  {
                                    type: "movePlacement",
                                    placementId: child._id,
                                    x: placement.x + 36 + index * 12,
                                    y: placement.y + 36 + index * 12,
                                    rotationDeg: child.rotationDeg,
                                  },
                                ])
                              }
                            >
                              Pop out
                            </Button>
                            {(["inside", "onTop"] as const).map((nextMode) => (
                              <Button
                                key={nextMode}
                                size="xs"
                                variant={
                                  child.containmentMode === nextMode
                                    ? "secondary"
                                    : "outline"
                                }
                                onClick={() =>
                                  onApplyOps([
                                    {
                                      type: "setContainment",
                                      placementId: child._id,
                                      parentPlacementId: placement._id,
                                      containmentMode: nextMode,
                                    },
                                  ])
                                }
                              >
                                {nextMode === "inside" ? "Inside" : "On top"}
                              </Button>
                            ))}
                          </div>
                          <select
                            className="mt-2 h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                            aria-label={`Move ${child.shortId} into another placement`}
                            value=""
                            disabled={!childCandidateParents.length}
                            onChange={(event) => {
                              const parentPlacementId =
                                event.currentTarget.value;
                              if (!parentPlacementId) {
                                return;
                              }
                              void onApplyOps([
                                {
                                  type: "setContainment",
                                  placementId: child._id,
                                  parentPlacementId,
                                  containmentMode:
                                    child.containmentMode ?? "inside",
                                },
                              ]);
                            }}
                          >
                            <option value="">Move to...</option>
                            {childCandidateParents.map((candidate) => (
                              <option key={candidate._id} value={candidate._id}>
                                {candidate.shortId}{" "}
                                {placementDisplayLabel(candidate)}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs leading-5 text-muted-foreground">
              No placements are inside or on top of this one yet.
            </p>
          )}
        </div>
      </div>
      <div>
        <div className="mb-2 flex items-center gap-2 text-xs font-medium">
          <Palette className="size-3.5" aria-hidden="true" />
          Color
        </div>
        <div className="flex flex-wrap gap-2">
          {["var(--chart-1)", "var(--chart-2)", "var(--chart-4)"].map(
            (color) => (
              <button
                key={color}
                type="button"
                className="size-7 rounded-md border border-border"
                style={{ background: color }}
                disabled={placement.locked}
                aria-label={`Set color ${color}`}
                onClick={() =>
                  onApplyOps([
                    {
                      type: "updatePlacement",
                      placementId: placement._id,
                      patch: { color },
                    },
                  ])
                }
              />
            ),
          )}
          <Button
            size="xs"
            variant="outline"
            disabled={placement.locked}
            onClick={() =>
              onApplyOps([
                {
                  type: "updatePlacement",
                  placementId: placement._id,
                  patch: { color: "" },
                },
              ])
            }
          >
            Clear
          </Button>
        </div>
      </div>
    </div>
  );
}

function DoorFitInspector({
  doorShortId,
  issues,
}: {
  doorShortId: string;
  issues: FitIssue[];
}) {
  return (
    <div className="rounded-md border border-border p-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-xs font-semibold">Door fit</h4>
        <Badge variant={issues.length ? "destructive" : "outline"}>
          {issues.length}
        </Badge>
      </div>
      {issues.length ? (
        <div className="mt-2 grid gap-1">
          {issues.map((issue) => (
            <button
              key={`${doorShortId}-${issue.placementShortId}`}
              type="button"
              className="rounded-md bg-destructive/10 px-2 py-1 text-left text-xs leading-5 text-destructive"
              onClick={() => void navigator.clipboard?.writeText(issue.message)}
            >
              {issue.message}
            </button>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-xs leading-5 text-muted-foreground">
          No placed items are flagged against this opening.
        </p>
      )}
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );
}
