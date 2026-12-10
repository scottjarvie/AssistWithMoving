import { ImageOff, RotateCcw, RotateCw } from "lucide-react";
import { PhotoUploadControl } from "@/components/photo-upload-control";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { normalizeDegrees } from "@/lib/plan-geometry/studio";
import type { ApplyPlanOpsResult, PlanOp } from "@/lib/plan-ops";
import type {
  PlanScope,
  PlanLevel,
  UnderlayCalibration,
  UnderlayPhoto,
} from "./plan-workspace-types";

export function UnderlayPanel({
  householdId,
  moveId,
  level,
  underlayPhoto,
  calibration,
  moving,
  onCalibrationChange,
  onMovingChange,
  onApplyOps,
}: PlanScope & {
  level: PlanLevel | undefined;
  underlayPhoto: UnderlayPhoto | undefined;
  calibration: UnderlayCalibration | null;
  moving: boolean;
  onCalibrationChange: (calibration: UnderlayCalibration | null) => void;
  onMovingChange: (moving: boolean) => void;
  onApplyOps: (ops: PlanOp[]) => Promise<ApplyPlanOpsResult>;
}) {
  const underlay = level?.underlay;
  const calibrating = Boolean(
    level && calibration?.levelId === level._id && underlay,
  );

  function updateUnderlay(patch: Partial<NonNullable<PlanLevel["underlay"]>>) {
    if (!level || !underlay) {
      return;
    }
    void onApplyOps([
      {
        type: "setLevelUnderlay",
        levelId: level._id,
        underlay: {
          ...underlay,
          ...patch,
        },
      },
    ]);
  }

  return (
    <div className="rounded-md border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Blueprint underlay</h3>
        {underlay ? <Badge variant="outline">journaled</Badge> : null}
      </div>
      {level ? (
        <div className="mt-3 grid gap-3">
          <PhotoUploadControl
            householdId={householdId}
            moveId={moveId}
            label="Upload blueprint"
            photoType="blueprint"
            privacyLevel="private"
            visibilityScope="moveCollaborators"
            onUploaded={({ photoId, width, height }) => {
              onMovingChange(false);
              void onApplyOps([
                {
                  type: "setLevelUnderlay",
                  levelId: level._id,
                  underlay: {
                    photoId,
                    opacity: 0.3,
                    originX: 0,
                    originY: 0,
                    scaleInPerPx: 120 / Math.max(width ?? 0, height ?? 0, 1),
                    rotationDeg: 0,
                  },
                },
              ]).then(() =>
                onCalibrationChange({ levelId: level._id, points: [] }),
              );
            }}
          />
          {underlay ? (
            <div className="grid gap-2 text-xs">
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">
                  {underlayPhoto?.caption ?? "Active blueprint"}
                </span>
                <div className="flex gap-1">
                  <Button
                    size="xs"
                    variant={calibrating ? "secondary" : "outline"}
                    onClick={() => {
                      onMovingChange(false);
                      onCalibrationChange(
                        calibrating ? null : { levelId: level._id, points: [] },
                      );
                    }}
                  >
                    {calibrating ? "Calibrating" : "Calibrate"}
                  </Button>
                  <Button
                    size="xs"
                    variant={moving ? "secondary" : "outline"}
                    onClick={() => {
                      onCalibrationChange(null);
                      onMovingChange(!moving);
                    }}
                  >
                    {moving ? "Moving" : "Move"}
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      onCalibrationChange(null);
                      onMovingChange(false);
                      void onApplyOps([
                        {
                          type: "setLevelUnderlay",
                          levelId: level._id,
                        },
                      ]);
                    }}
                  >
                    Remove
                  </Button>
                </div>
              </div>
              {calibrating ? (
                <div className="rounded-md bg-secondary px-2 py-1 text-secondary-foreground">
                  {calibration?.points.length === 1
                    ? "Pick the second point."
                    : "Pick two known-distance points."}
                </div>
              ) : null}
              {moving ? (
                <div className="rounded-md bg-secondary px-2 py-1 text-secondary-foreground">
                  Drag on the canvas, then release to save one underlay move.
                </div>
              ) : null}
              <label className="grid gap-1">
                <span className="text-muted-foreground">Opacity</span>
                <input
                  type="range"
                  min="0.1"
                  max="1"
                  step="0.05"
                  defaultValue={underlay.opacity}
                  onPointerUp={(event) =>
                    updateUnderlay({
                      opacity: Number(event.currentTarget.value),
                    })
                  }
                  onKeyUp={(event) =>
                    updateUnderlay({
                      opacity: Number(event.currentTarget.value),
                    })
                  }
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  type="number"
                  aria-label="Underlay X origin"
                  defaultValue={underlay.originX}
                  onBlur={(event) =>
                    updateUnderlay({
                      originX: Number(event.currentTarget.value),
                    })
                  }
                />
                <Input
                  type="number"
                  aria-label="Underlay Y origin"
                  defaultValue={underlay.originY}
                  onBlur={(event) =>
                    updateUnderlay({
                      originY: Number(event.currentTarget.value),
                    })
                  }
                />
                <Input
                  type="number"
                  step="0.001"
                  aria-label="Underlay inches per pixel"
                  defaultValue={underlay.scaleInPerPx}
                  onBlur={(event) =>
                    updateUnderlay({
                      scaleInPerPx: Number(event.currentTarget.value),
                    })
                  }
                />
                <div className="grid grid-cols-[1fr_auto_auto] gap-1">
                  <Input
                    type="number"
                    aria-label="Underlay rotation"
                    defaultValue={underlay.rotationDeg}
                    onBlur={(event) =>
                      updateUnderlay({
                        rotationDeg: Number(event.currentTarget.value),
                      })
                    }
                  />
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="outline"
                    aria-label="Rotate underlay left 90 degrees"
                    title="Rotate underlay left 90 degrees"
                    onClick={() =>
                      updateUnderlay({
                        rotationDeg: normalizeDegrees(
                          underlay.rotationDeg - 90,
                        ),
                      })
                    }
                  >
                    <RotateCcw className="size-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="outline"
                    aria-label="Rotate underlay right 90 degrees"
                    title="Rotate underlay right 90 degrees"
                    onClick={() =>
                      updateUnderlay({
                        rotationDeg: normalizeDegrees(
                          underlay.rotationDeg + 90,
                        ),
                      })
                    }
                  >
                    <RotateCw className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs leading-5 text-muted-foreground">
              Upload a blueprint, sketch, or listing floor plan for this level.
              It will render under the drawing layer for tracing.
            </p>
          )}
        </div>
      ) : (
        <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
          <ImageOff className="size-4" aria-hidden="true" />
          No active level.
        </div>
      )}
    </div>
  );
}
