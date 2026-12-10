"use client";

// Bulk and assistant-assisted rough-unit intake: paste parsing, the editable
// preview, the assistant handoff and the scoped create/update batch with
// partial-save retry. The load planner loads this module only when someone
// opens the intake (see RoughMovableUnitIntakeLauncher), so none of it ships
// in the default load-plan bundle.

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { ClipboardPaste, PackageCheck } from "lucide-react";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { CopyTextButton } from "@/components/copy-text-button";
import { MetricPill } from "@/components/load-planner-metric-pill";
import {
  formatKnownVolume,
  formatKnownWeight,
  type BoxRecord,
  type RoughMovableUnitIntakeProps,
} from "@/components/load-planner-types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  buildRoughMovableUnitAssistantPrompt,
  findDuplicateBoxCodes,
  findDuplicateLooseUnitKeys,
  formatCodeList,
  looseUnitKeyFromExistingUnit,
  looseUnitKeyFromRow,
  normalizeBoxCodeForLookup,
  parsedDimensions,
  parseRoughMovableUnitText,
  positiveNumber,
  resolveRoughLoadAssignment,
  roughLoadAssignmentPatch,
  roughVolumeEstimate,
  serializeRoughMovableUnitRowsForAssistant,
  summarizeRoughMovableUnitRows,
  type RoughMovableUnitRow,
} from "@/lib/movable-unit-intake";
import type { MovableUnit } from "@/lib/movable-units";

function updateRoughMovableUnitRow(
  rows: RoughMovableUnitRow[],
  id: string,
  patch: Partial<RoughMovableUnitRow>,
) {
  return rows.map((row) => (row.id === id ? { ...row, ...patch } : row));
}

export function RoughMovableUnitIntake({
  existingBoxes,
  existingLooseUnits,
  householdId,
  moveId,
  onCreated,
  resourcesWithZones,
  focusOnMount = false,
}: RoughMovableUnitIntakeProps) {
  const pasteTextareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const textarea = pasteTextareaRef.current;
    if (!focusOnMount || !textarea) return;
    // Only take focus if nobody moved it while the chunk loaded: focus is
    // still on the loading anchor around the intake, or on nothing.
    const active = document.activeElement;
    const focusIsUnclaimed =
      !active ||
      active === document.body ||
      (active instanceof HTMLElement &&
        active.dataset.roughIntakeAnchor !== undefined);
    if (focusIsUnclaimed) {
      textarea.focus();
    }
  }, [focusOnMount]);
  const [pasteText, setPasteText] = useState("");
  const [rows, setRows] = useState<RoughMovableUnitRow[]>([]);
  const [creating, setCreating] = useState(false);
  const createBox = useMutation(api.boxes.create);
  const updateBox = useMutation(api.boxes.update);
  const createItem = useMutation(api.items.create);
  const updateItem = useMutation(api.items.update);
  const existingBoxesByCode = useMemo(() => {
    const map = new Map<string, BoxRecord["box"]>();
    for (const record of existingBoxes ?? []) {
      const code = normalizeBoxCodeForLookup(record.box.code);
      if (code) {
        map.set(code, record.box);
      }
    }
    return map;
  }, [existingBoxes]);
  const existingLooseUnitsByKey = useMemo(() => {
    const map = new Map<string, MovableUnit>();
    const duplicateKeys = new Set<string>();
    for (const unit of existingLooseUnits) {
      const key = looseUnitKeyFromExistingUnit(unit);
      if (!key) continue;
      if (map.has(key)) {
        duplicateKeys.add(key);
        continue;
      }
      map.set(key, unit);
    }
    for (const duplicateKey of duplicateKeys) {
      map.delete(duplicateKey);
    }
    return map;
  }, [existingLooseUnits]);

  const selectedRows = useMemo(
    () => rows.filter((row) => row.selected && row.name.trim()),
    [rows],
  );
  const assistantPrompt = useMemo(() => {
    const editedList = selectedRows.length
      ? serializeRoughMovableUnitRowsForAssistant(selectedRows)
      : "";
    return buildRoughMovableUnitAssistantPrompt({
      householdId,
      moveId,
      roughList: editedList || pasteText,
    });
  }, [householdId, moveId, pasteText, selectedRows]);
  const assistantPromptHasList = Boolean(
    selectedRows.length || pasteText.trim(),
  );
  const selectedBoxCount = selectedRows.filter(
    (row) => row.kind === "box",
  ).length;
  const selectedLooseCount = selectedRows.length - selectedBoxCount;
  const selectedExistingBoxCount = selectedRows.filter(
    (row) =>
      row.kind === "box" &&
      existingBoxesByCode.has(normalizeBoxCodeForLookup(row.code)),
  ).length;
  const selectedDuplicateBoxCodes = useMemo(
    () => findDuplicateBoxCodes(selectedRows),
    [selectedRows],
  );
  const duplicateBoxCodes = useMemo(
    () => new Set(findDuplicateBoxCodes(rows)),
    [rows],
  );
  const selectedDuplicateLooseUnitKeys = useMemo(
    () => findDuplicateLooseUnitKeys(selectedRows),
    [selectedRows],
  );
  const duplicateLooseUnitKeys = useMemo(
    () => new Set(findDuplicateLooseUnitKeys(rows)),
    [rows],
  );
  const selectedExistingLooseMatchCount = selectedRows.filter((row) => {
    if (row.kind !== "looseItem") return false;
    const key = looseUnitKeyFromRow(row);
    return Boolean(
      key &&
        !selectedDuplicateLooseUnitKeys.includes(key) &&
        existingLooseUnitsByKey.has(key),
    );
  }).length;
  const parsedSummary = useMemo(
    () => summarizeRoughMovableUnitRows(selectedRows, resourcesWithZones),
    [resourcesWithZones, selectedRows],
  );

  function handleParse() {
    setRows(parseRoughMovableUnitText(pasteText));
  }

  async function handleCreateSelected() {
    if (!householdId || !moveId || !selectedRows.length) {
      return;
    }
    if (selectedDuplicateBoxCodes.length) {
      onCreated(
        `Resolve duplicate box codes before saving: ${formatCodeList(
          selectedDuplicateBoxCodes,
        )} ${
          selectedDuplicateBoxCodes.length === 1 ? "appears" : "appear"
        } more than once in this pasted list.`,
      );
      return;
    }

    setCreating(true);
    const savedRowIds: string[] = [];
    let createdCount = 0;
    let updatedCount = 0;
    let autoCodedBoxCount = 0;
    let assignedFromLoadHints = 0;
    let unresolvedLoadHints = 0;
    try {
      for (const row of selectedRows) {
        const estimatedWeightLb = positiveNumber(row.estimatedWeightLb);
        const dimensionsIn = parsedDimensions(row);
        const estimatedVolumeCuFt = roughVolumeEstimate({
          explicitVolume: row.estimatedVolumeCuFt,
          dimensionsIn,
        });
        const sourceDescription = `Rough movable unit from paste: ${row.sourceLine}`;
        const loadAssignment = resolveRoughLoadAssignment(
          row,
          resourcesWithZones,
        );
        const assignmentPatch = roughLoadAssignmentPatch(loadAssignment);
        if (row.loadTarget.trim()) {
          if (loadAssignment.resourceId) {
            assignedFromLoadHints += 1;
          } else {
            unresolvedLoadHints += 1;
          }
        }

        if (row.kind === "box") {
          const existingBox = existingBoxesByCode.get(
            normalizeBoxCodeForLookup(row.code),
          );
          if (existingBox) {
            await updateBox({
              householdId,
              moveId,
              boxId: existingBox._id,
              label: row.name.trim(),
              ...(row.room.trim() ? { room: row.room.trim() } : {}),
              ...(estimatedWeightLb !== undefined ? { estimatedWeightLb } : {}),
              ...(estimatedVolumeCuFt !== undefined
                ? { estimatedVolumeCuFt }
                : {}),
              ...(dimensionsIn ? { dimensionsIn } : {}),
              ...assignmentPatch,
            });
            updatedCount += 1;
            savedRowIds.push(row.id);
            continue;
          }

          const boxCode = row.code.trim();
          await createBox({
            householdId,
            moveId,
            ...(boxCode ? { code: boxCode } : {}),
            label: row.name.trim() || undefined,
            room: row.room.trim() || undefined,
            description: sourceDescription,
            status: "open",
            estimatedWeightLb,
            estimatedVolumeCuFt,
            dimensionsIn,
            ...assignmentPatch,
          });
          createdCount += 1;
          if (!normalizeBoxCodeForLookup(row.code)) {
            autoCodedBoxCount += 1;
          }
          savedRowIds.push(row.id);
          continue;
        }

        const requiresPersonalTransport = row.requiresPersonalTransport;
        const looseUnitKey = looseUnitKeyFromRow(row);
        const existingLooseUnit = selectedDuplicateLooseUnitKeys.includes(
          looseUnitKey,
        )
          ? undefined
          : existingLooseUnitsByKey.get(looseUnitKey);
        if (existingLooseUnit) {
          await updateItem({
            householdId,
            moveId,
            itemId: existingLooseUnit.recordId as Id<"items">,
            ...(row.room.trim() ? { room: row.room.trim() } : {}),
            ...(estimatedWeightLb !== undefined ? { estimatedWeightLb } : {}),
            ...(estimatedVolumeCuFt !== undefined
              ? { estimatedVolumeCuFt }
              : {}),
            ...(dimensionsIn ? { dimensionsIn } : {}),
            ...(estimatedWeightLb !== undefined
              ? { weightConfidence: "low" as const }
              : {}),
            ...(estimatedVolumeCuFt !== undefined
              ? { volumeConfidence: "low" as const }
              : {}),
            ...(dimensionsIn ? { dimensionsConfidence: "low" as const } : {}),
            ...(requiresPersonalTransport
              ? {
                  disposition: "personalTransport" as const,
                  requiresPersonalTransport: true,
                }
              : {}),
            ...assignmentPatch,
            needsReview: true,
          });
          updatedCount += 1;
          savedRowIds.push(row.id);
          continue;
        }

        const quantity = positiveNumber(row.quantity) ?? 1;
        await createItem({
          householdId,
          moveId,
          name: row.name.trim(),
          room: row.room.trim() || undefined,
          category: "Large movable unit",
          description: sourceDescription,
          disposition: requiresPersonalTransport
            ? "personalTransport"
            : "mover",
          status: "active",
          quantity,
          estimatedWeightLb,
          estimatedVolumeCuFt,
          dimensionsIn,
          weightConfidence: estimatedWeightLb ? "low" : undefined,
          volumeConfidence: estimatedVolumeCuFt ? "low" : undefined,
          dimensionsConfidence: dimensionsIn ? "low" : undefined,
          requiresPersonalTransport,
          ...assignmentPatch,
          createdVia: "bulkImport",
          needsReview: true,
          reviewFlags: ["movableUnitReview"],
          aiTags: [
            "movable-unit",
            "loose-item",
            ...(requiresPersonalTransport ? ["personal-transport"] : []),
          ],
        });
        createdCount += 1;
        savedRowIds.push(row.id);
      }

      const autoCodeNote = autoCodedBoxCount
        ? ` ${autoCodedBoxCount} new ${autoCodedBoxCount === 1 ? "box" : "boxes"} will receive the next B-### ${autoCodedBoxCount === 1 ? "code" : "codes"}.`
        : "";
      const loadHintNote = assignedFromLoadHints
        ? ` ${assignedFromLoadHints} load ${assignedFromLoadHints === 1 ? "hint was" : "hints were"} matched to move resources.`
        : "";
      const unresolvedLoadHintNote = unresolvedLoadHints
        ? ` ${unresolvedLoadHints} load ${unresolvedLoadHints === 1 ? "hint needs" : "hints need"} review because no matching resource was found.`
        : "";
      onCreated(
        `${selectedRows.length} movable ${selectedRows.length === 1 ? "unit" : "units"} saved from the rough list (${createdCount} created, ${updatedCount} updated).${autoCodeNote}${loadHintNote}${unresolvedLoadHintNote}`,
      );
      setPasteText("");
      setRows([]);
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : "Could not create the pasted movable units yet.";
      if (savedRowIds.length) {
        const remainingCount = selectedRows.length - savedRowIds.length;
        setRows((currentRows) =>
          currentRows.filter((row) => !savedRowIds.includes(row.id)),
        );
        onCreated(
          `${savedRowIds.length} movable ${savedRowIds.length === 1 ? "unit was" : "units were"} saved before the batch stopped. ${remainingCount} ${remainingCount === 1 ? "row still needs" : "rows still need"} review before retry. ${errorMessage}`,
        );
      } else {
        onCreated(
          `No movable units were saved. Review the rough rows and try again. ${errorMessage}`,
        );
      }
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="rounded-md border border-border bg-muted/15 p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-medium">
            <ClipboardPaste
              className="size-4 text-primary"
              aria-hidden="true"
            />
            Rough unit intake
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Paste boxes and large loose pieces first; add exact contents later.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!pasteText.trim() || creating}
            onClick={handleParse}
          >
            Parse list
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!moveId || !selectedRows.length || creating}
            onClick={() => void handleCreateSelected()}
          >
            <PackageCheck aria-hidden="true" />
            {creating ? "Creating" : "Create units"}
          </Button>
        </div>
      </div>

      <Textarea
        ref={pasteTextareaRef}
        className="mt-3 min-h-24"
        value={pasteText}
        aria-label="Rough movable unit list"
        onChange={(event) => setPasteText(event.target.value)}
        placeholder="Garage: 12 medium boxes 30 lb 18x16x12, treadmill 220 lb 72x34x58, table saw"
      />
      <p className="mt-2 text-xs leading-5 text-muted-foreground">
        Supports box ranges, rough weights and sizes, and load hints like
        {" -> "}Moving truck / Front.
      </p>

      <div className="mt-3 flex flex-wrap items-start justify-between gap-3 rounded-md border border-border bg-background/70 p-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-medium">
            <ClipboardPaste
              className="size-4 text-primary"
              aria-hidden="true"
            />
            Assistant handoff
          </div>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Copy this when you want your assistant to rough in boxes and large
            loose items through MCP.{" "}
            {assistantPromptHasList
              ? "It includes the current rough list."
              : "Paste a list first if you want it included."}
          </p>
        </div>
        <CopyTextButton
          text={assistantPrompt}
          label={assistantPromptHasList ? "Copy list for AI" : "Copy AI handoff"}
          ariaLabel="Copy rough movable unit handoff"
        />
      </div>

      {rows.length ? (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background/70 px-3 py-2">
            <div className="text-sm font-medium">Review parsed units</div>
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="secondary">{selectedRows.length} selected</Badge>
              <Badge variant="outline">{selectedBoxCount} boxes</Badge>
              <Badge variant="outline">{selectedLooseCount} loose</Badge>
              {selectedExistingBoxCount ? (
                <Badge variant="secondary">
                  {selectedExistingBoxCount} updates
                </Badge>
              ) : null}
              {selectedDuplicateBoxCodes.length ? (
                <Badge variant="destructive">
                  {selectedDuplicateBoxCodes.length} duplicate{" "}
                  {selectedDuplicateBoxCodes.length === 1 ? "code" : "codes"}
                </Badge>
              ) : null}
              {selectedDuplicateLooseUnitKeys.length ? (
                <Badge variant="outline" className="border-amber-500/50">
                  {selectedDuplicateLooseUnitKeys.length} duplicate loose
                </Badge>
              ) : null}
              {selectedExistingLooseMatchCount ? (
                <Badge variant="secondary">
                  {selectedExistingLooseMatchCount} loose{" "}
                  {selectedExistingLooseMatchCount === 1 ? "update" : "updates"}
                </Badge>
              ) : null}
            </div>
          </div>
          {selectedDuplicateBoxCodes.length ? (
            <div
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              role="alert"
            >
              Resolve duplicate box codes before saving:{" "}
              {formatCodeList(selectedDuplicateBoxCodes)}.
            </div>
          ) : null}
          {selectedDuplicateLooseUnitKeys.length ? (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
              Review duplicate loose movable units before saving. If these are
              separate pieces, leave them as separate rows or rename them. If
              they are the same thing, combine them into quantity.
            </div>
          ) : null}
          {selectedExistingLooseMatchCount ? (
            <div className="rounded-md border border-primary/25 bg-primary/5 px-3 py-2 text-sm text-muted-foreground">
              Exact loose-item matches will update the existing movable unit
              instead of creating a duplicate.
            </div>
          ) : null}
          <div
            className="grid gap-2 rounded-md border border-border bg-background/70 p-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8"
            role="group"
            aria-label="Parsed rough list summary"
          >
            <MetricPill label="Selected" value={parsedSummary.selected} />
            <MetricPill
              label="Rough weight"
              value={formatKnownWeight(parsedSummary.knownWeightLb)}
            />
            <MetricPill
              label="Rough volume"
              value={formatKnownVolume(parsedSummary.knownVolumeCuFt)}
            />
            <MetricPill
              label="No weight"
              value={parsedSummary.missingWeight}
            />
            <MetricPill
              label="No size"
              value={parsedSummary.missingDimensions}
            />
            <MetricPill
              label="No load hint"
              value={parsedSummary.missingLoadHint}
            />
            <MetricPill
              label="Load matched"
              value={parsedSummary.matchedLoadHints}
            />
            <MetricPill
              label="Load review"
              value={parsedSummary.unresolvedLoadHints}
            />
          </div>

          <div className="@container min-w-0">
            <table aria-label="Movable units ready to import" role="table" className="block w-full text-left text-sm @min-[58rem]:table @min-[58rem]:rounded-md @min-[58rem]:border">
              <thead role="rowgroup" className="hidden bg-muted/35 text-xs text-muted-foreground @min-[58rem]:table-header-group">
                <tr>
                  <th className="w-14 px-3 py-2 font-medium">Use</th>
                  <th className="w-32 px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 font-medium">Name / code</th>
                  <th className="w-40 px-3 py-2 font-medium">Room</th>
                  <th className="w-64 px-3 py-2 font-medium">
                    Weight / size / volume
                  </th>
                  <th className="w-72 px-3 py-2 font-medium">Handling</th>
                  <th className="px-3 py-2 font-medium">Source</th>
                </tr>
              </thead>
              <tbody role="rowgroup" className="grid gap-3 @min-[58rem]:table-row-group">
                {rows.map((row) => {
                  const existingBox =
                    row.kind === "box"
                      ? existingBoxesByCode.get(
                          normalizeBoxCodeForLookup(row.code),
                        )
                      : undefined;
                  return (
                    <RoughMovableUnitRowEditor
                      duplicateCode={
                        row.kind === "box" &&
                        Boolean(normalizeBoxCodeForLookup(row.code)) &&
                        duplicateBoxCodes.has(normalizeBoxCodeForLookup(row.code))
                      }
                      duplicateLooseUnit={
                        row.kind === "looseItem" &&
                        Boolean(looseUnitKeyFromRow(row)) &&
                        duplicateLooseUnitKeys.has(looseUnitKeyFromRow(row))
                      }
                      existingBox={existingBox}
                      existingLooseUnitMatch={
                        row.kind === "looseItem" &&
                        Boolean(looseUnitKeyFromRow(row)) &&
                        !duplicateLooseUnitKeys.has(looseUnitKeyFromRow(row)) &&
                        existingLooseUnitsByKey.has(looseUnitKeyFromRow(row))
                      }
                      key={row.id}
                      row={row}
                      onChange={(patch) =>
                        setRows(updateRoughMovableUnitRow(rows, row.id, patch))
                      }
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function RoughMovableUnitRowEditor({
  duplicateCode = false,
  duplicateLooseUnit = false,
  existingBox,
  existingLooseUnitMatch = false,
  row,
  onChange,
}: {
  duplicateCode?: boolean;
  duplicateLooseUnit?: boolean;
  existingBox?: BoxRecord["box"];
  existingLooseUnitMatch?: boolean;
  row: RoughMovableUnitRow;
  onChange: (patch: Partial<RoughMovableUnitRow>) => void;
}) {
  return (
    <tr role="row" className="grid min-w-0 gap-2 rounded-md border border-border p-3 align-top [overflow-wrap:anywhere] @min-[58rem]:table-row @min-[58rem]:p-0">
      <td role="cell" className="block min-w-0 @min-[58rem]:table-cell @min-[58rem]:px-3 @min-[58rem]:py-3">
        <span className="mb-1 block text-xs font-medium text-muted-foreground @min-[58rem]:hidden">Use</span>
        <input
          type="checkbox"
          className="size-3.5 accent-primary"
          checked={row.selected}
          aria-label={`Use ${row.name}`}
          onChange={(event) => onChange({ selected: event.target.checked })}
        />
      </td>
      <td role="cell" className="block min-w-0 @min-[58rem]:table-cell @min-[58rem]:px-3 @min-[58rem]:py-3">
        <span className="mb-1 block text-xs font-medium text-muted-foreground @min-[58rem]:hidden">Type</span>
        <select
          className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
          value={row.kind}
          aria-label={`Type for ${row.name}`}
          onChange={(event) =>
            onChange({
              kind: event.target.value as RoughMovableUnitRow["kind"],
            })
          }
        >
          <option value="box">Box</option>
          <option value="looseItem">Loose item</option>
        </select>
      </td>
      <td role="cell" className="block min-w-0 @min-[58rem]:table-cell space-y-2 @min-[58rem]:px-3 @min-[58rem]:py-3">
        <span className="mb-1 block text-xs font-medium text-muted-foreground @min-[58rem]:hidden">Name / code</span>
        <Input
          value={row.name}
          aria-label={`Name for ${row.name}`}
          onChange={(event) => onChange({ name: event.target.value })}
        />
        {row.kind === "box" ? (
          <div className="space-y-1.5">
            <Input
              value={row.code}
              aria-label={`Box code for ${row.name}`}
              placeholder="Auto code"
              onChange={(event) => onChange({ code: event.target.value })}
            />
            <div className="flex flex-wrap gap-1.5">
              {existingBox ? (
                <Badge variant="secondary" className="text-[11px]">
                  Updates {existingBox.code}
                </Badge>
              ) : row.code.trim() ? (
                <Badge variant="outline" className="text-[11px]">
                  New box
                </Badge>
              ) : (
                <Badge variant="outline" className="text-[11px]">
                  Auto code on save
                </Badge>
              )}
              {duplicateCode ? (
                <Badge variant="destructive" className="text-[11px]">
                  Duplicate code
                </Badge>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            <Input
              value={row.quantity}
              inputMode="decimal"
              aria-label={`Quantity for ${row.name}`}
              onChange={(event) => onChange({ quantity: event.target.value })}
            />
            <div className="flex flex-wrap gap-1.5">
              {duplicateLooseUnit ? (
                <Badge
                  variant="outline"
                  className="border-amber-500/50 text-[11px]"
                >
                  Duplicate loose
                </Badge>
              ) : null}
              {existingLooseUnitMatch ? (
                <Badge variant="secondary" className="text-[11px]">
                  Updates existing loose
                </Badge>
              ) : null}
            </div>
          </div>
        )}
      </td>
      <td role="cell" className="block min-w-0 @min-[58rem]:table-cell @min-[58rem]:px-3 @min-[58rem]:py-3">
        <span className="mb-1 block text-xs font-medium text-muted-foreground @min-[58rem]:hidden">Room</span>
        <Input
          value={row.room}
          aria-label={`Room for ${row.name}`}
          onChange={(event) => onChange({ room: event.target.value })}
        />
      </td>
      <td role="cell" className="block min-w-0 @min-[58rem]:table-cell space-y-2 @min-[58rem]:px-3 @min-[58rem]:py-3">
        <span className="mb-1 block text-xs font-medium text-muted-foreground @min-[58rem]:hidden">Weight / size / volume</span>
        <Input
          value={row.estimatedWeightLb}
          inputMode="decimal"
          aria-label={`Estimated weight for ${row.name}`}
          placeholder="lb"
          onChange={(event) =>
            onChange({ estimatedWeightLb: event.target.value })
          }
        />
        <div className="grid grid-cols-3 gap-1.5">
          <Input
            value={row.lengthIn}
            inputMode="decimal"
            aria-label={`Length for ${row.name}`}
            placeholder="L"
            onChange={(event) => onChange({ lengthIn: event.target.value })}
          />
          <Input
            value={row.widthIn}
            inputMode="decimal"
            aria-label={`Width for ${row.name}`}
            placeholder="W"
            onChange={(event) => onChange({ widthIn: event.target.value })}
          />
          <Input
            value={row.heightIn}
            inputMode="decimal"
            aria-label={`Height for ${row.name}`}
            placeholder="H"
            onChange={(event) => onChange({ heightIn: event.target.value })}
          />
        </div>
        <Input
          value={row.estimatedVolumeCuFt}
          inputMode="decimal"
          aria-label={`Estimated volume for ${row.name}`}
          placeholder="cu ft"
          onChange={(event) =>
            onChange({ estimatedVolumeCuFt: event.target.value })
          }
        />
      </td>
      <td role="cell" className="block min-w-0 @min-[58rem]:table-cell @min-[58rem]:px-3 @min-[58rem]:py-3">
        <span className="mb-1 block text-xs font-medium text-muted-foreground @min-[58rem]:hidden">Handling</span>
        <div className="space-y-2">
          {row.kind === "looseItem" ? (
            <label className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
              <input
                type="checkbox"
                className="mt-1 size-3.5 accent-primary"
                checked={row.requiresPersonalTransport}
                aria-label={`Personal transport for ${row.name}`}
                onChange={(event) =>
                  onChange({ requiresPersonalTransport: event.target.checked })
                }
              />
              <span>Goes with owner, not movers</span>
            </label>
          ) : null}
          <Input
            value={row.loadTarget}
            aria-label={`Load for ${row.name}`}
            placeholder="Load/resource"
            onChange={(event) => onChange({ loadTarget: event.target.value })}
          />
          <Input
            value={row.zoneTarget}
            aria-label={`Zone for ${row.name}`}
            placeholder="Zone/section"
            onChange={(event) => onChange({ zoneTarget: event.target.value })}
          />
          <p className="text-xs leading-5 text-muted-foreground">
            Matches an existing truck, trailer, car, or storage resource on
            save.
          </p>
        </div>
      </td>
      <td role="cell" className="block min-w-0 @min-[58rem]:table-cell @min-[58rem]:px-3 @min-[58rem]:py-3">
        <span className="mb-1 block text-xs font-medium text-muted-foreground @min-[58rem]:hidden">Source</span>
        <p className="line-clamp-3 break-words text-xs leading-5 text-muted-foreground">
          {row.sourceLine}
        </p>
      </td>
    </tr>
  );
}

export default RoughMovableUnitIntake;
