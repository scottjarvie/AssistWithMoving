import { useCallback, useMemo, useState } from "react";
import { Check } from "lucide-react";
import type { Id } from "../../../convex/_generated/dataModel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatLengthInches } from "@/lib/plan-geometry/units";
import {
  placementFootprintFromDimensions,
  type PlacementDimensions,
} from "@/lib/plan-placements";
import { planTemplates } from "@/lib/plan-templates";
import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type {
  MoveBoxRow,
  MoveItem,
  PlacementTraySource,
  PlanScope,
  PlanLevel,
  PlanPlacement,
  PlannedItem,
} from "./plan-workspace-types";

export function TemplatePlacementPanel({
  householdId,
  moveId,
  level,
  placements,
  items,
  boxes,
  placingSource,
  onBeginPlacement,
  onCancelPlacement,
}: PlanScope & {
  level: PlanLevel | undefined;
  placements: PlanPlacement[];
  items: MoveItem[];
  boxes: MoveBoxRow[];
  placingSource: PlacementTraySource | null;
  onBeginPlacement: (source: PlacementTraySource) => void;
  onCancelPlacement: () => void;
}) {
  const plannedItems = useQuery(api.plannedItems.listForMove, {
    householdId,
    moveId,
  });
  const [activeTab, setActiveTab] = useState<
    "templates" | "items" | "planned" | "boxes"
  >("templates");
  const [query, setQuery] = useState("");
  const [placedFilter, setPlacedFilter] = useState<
    "all" | "unplaced" | "placed"
  >("all");
  const [roomFilter, setRoomFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const placedItemIds = useMemo(
    () =>
      new Set(
        placements
          .map((placement) => placement.itemId)
          .filter((id): id is Id<"items"> => Boolean(id)),
      ),
    [placements],
  );
  const placedBoxIds = useMemo(
    () =>
      new Set(
        placements
          .map((placement) => placement.boxId)
          .filter((id): id is Id<"boxes"> => Boolean(id)),
      ),
    [placements],
  );
  const placedPlannedItemIds = useMemo(
    () =>
      new Set(
        placements
          .map((placement) => placement.plannedItemId)
          .filter((id): id is Id<"plannedItems"> => Boolean(id)),
      ),
    [placements],
  );
  const sources = useMemo(() => {
    if (activeTab === "items") {
      return items.map(itemTraySource);
    }
    if (activeTab === "planned") {
      return (plannedItems ?? []).map(plannedItemTraySource);
    }
    if (activeTab === "boxes") {
      return boxes.map(boxTraySource);
    }
    return planTemplates.map(templateTraySource);
  }, [activeTab, boxes, items, plannedItems]);
  const sourcePlaced = useCallback(
    (source: PlacementTraySource) => {
      if (source.kind === "template") {
        return false;
      }
      if (source.kind === "item") {
        return placedItemIds.has(source.itemId);
      }
      if (source.kind === "planned") {
        return placedPlannedItemIds.has(source.plannedItemId);
      }
      return placedBoxIds.has(source.boxId);
    },
    [placedBoxIds, placedItemIds, placedPlannedItemIds],
  );
  const visibleSources = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return sources.filter((source) => {
      if (
        normalized &&
        !`${source.label} ${source.meta}`.toLowerCase().includes(normalized)
      ) {
        return false;
      }
      if (roomFilter !== "all" && source.room !== roomFilter) {
        return false;
      }
      if (categoryFilter !== "all" && source.category !== categoryFilter) {
        return false;
      }
      if (placedFilter === "placed" && !sourcePlaced(source)) {
        return false;
      }
      if (placedFilter === "unplaced" && sourcePlaced(source)) {
        return false;
      }
      return true;
    });
  }, [categoryFilter, placedFilter, query, roomFilter, sourcePlaced, sources]);
  const roomOptions = useMemo(
    () =>
      Array.from(
        new Set(sources.map((source) => source.room).filter(Boolean)),
      ).sort(),
    [sources],
  );
  const categoryOptions = useMemo(
    () => Array.from(new Set(sources.map((source) => source.category))).sort(),
    [sources],
  );

  return (
    <div className="rounded-md border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Place</h3>
        <Badge variant="outline">{visibleSources.length}</Badge>
      </div>
      <div className="mt-3 grid grid-cols-4 gap-1">
        {(["templates", "items", "planned", "boxes"] as const).map((tab) => (
          <Button
            key={tab}
            size="xs"
            variant={activeTab === tab ? "secondary" : "outline"}
            onClick={() => setActiveTab(tab)}
          >
            {tab}
          </Button>
        ))}
      </div>
      <Input
        className="mt-2 h-8"
        aria-label="Filter placement tray"
        placeholder="Filter"
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
      />
      <div className="mt-2 grid grid-cols-2 gap-2">
        <select
          className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          aria-label="Filter placement tray by placed state"
          value={placedFilter}
          onChange={(event) =>
            setPlacedFilter(event.currentTarget.value as typeof placedFilter)
          }
        >
          <option value="all">All states</option>
          <option value="unplaced">Unplaced</option>
          <option value="placed">Placed</option>
        </select>
        <select
          className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          aria-label="Filter placement tray by category"
          value={categoryFilter}
          onChange={(event) => setCategoryFilter(event.currentTarget.value)}
        >
          <option value="all">All categories</option>
          {categoryOptions.map((category) => (
            <option key={category} value={category}>
              {category}
            </option>
          ))}
        </select>
        <select
          className="col-span-2 h-8 rounded-md border border-input bg-background px-2 text-xs"
          aria-label="Filter placement tray by room"
          value={roomFilter}
          onChange={(event) => setRoomFilter(event.currentTarget.value)}
        >
          <option value="all">All rooms</option>
          {roomOptions.map((room) => (
            <option key={room} value={room}>
              {room}
            </option>
          ))}
        </select>
      </div>
      {placingSource ? (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-md bg-secondary px-2 py-1 text-xs text-secondary-foreground">
          <span className="truncate">Drop {placingSource.label}</span>
          <Button size="xs" variant="ghost" onClick={onCancelPlacement}>
            Cancel
          </Button>
        </div>
      ) : null}
      <div className="mt-3 grid max-h-64 gap-2 overflow-y-auto pr-1">
        {visibleSources.map((source) => {
          const placed = sourcePlaced(source);
          const beginPlacement = () => {
            if (!level) {
              return;
            }
            onBeginPlacement(source);
          };

          return (
            <Button
              key={source.key}
              size="sm"
              variant={
                placingSource?.key === source.key || placed
                  ? "secondary"
                  : "outline"
              }
              className="h-auto justify-start px-2 py-2 text-left"
              disabled={!level}
              onPointerDown={beginPlacement}
              onMouseDown={(event) => {
                if (event.button !== 0) {
                  return;
                }
                beginPlacement();
              }}
              onClick={beginPlacement}
            >
              <span className="grid w-full gap-1">
                <span className="flex min-w-0 items-center gap-2">
                  {placed ? (
                    <Check className="size-3.5 shrink-0" aria-hidden="true" />
                  ) : null}
                  <span className="truncate text-xs font-medium">
                    {source.label}
                  </span>
                  {!source.hasSize ? (
                    <Badge className="ml-auto shrink-0" variant="outline">
                      no size
                    </Badge>
                  ) : null}
                </span>
                <span className="truncate text-[11px] text-muted-foreground">
                  {source.meta}
                </span>
              </span>
            </Button>
          );
        })}
        {!visibleSources.length ? (
          <div className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">
            No {activeTab} match the filter.
          </div>
        ) : null}
      </div>
    </div>
  );
}

function templateTraySource(
  template: (typeof planTemplates)[number],
): PlacementTraySource {
  return {
    kind: "template",
    key: `template:${template.key}`,
    label: template.label,
    meta: `${formatLengthInches(
      template.lengthIn,
      "imperial",
    )} x ${formatLengthInches(template.widthIn, "imperial")}`,
    category: template.category,
    hasSize: true,
    templateKey: template.key,
    dimensions: {
      lengthIn: template.lengthIn,
      widthIn: template.widthIn,
      heightIn: template.heightIn,
    },
  };
}

function itemTraySource(item: MoveItem): PlacementTraySource {
  const room = item.destinationRoom ?? item.room ?? item.category ?? "No room";
  const quantity = item.quantity > 1 ? `Qty ${item.quantity}` : item.status;
  const footprint = placementFootprintFromDimensions(item.dimensionsIn);
  return {
    kind: "item",
    key: `item:${item._id}`,
    label: item.name,
    meta: `${room} | ${quantity} | ${dimensionsSummary(item.dimensionsIn)}`,
    category: item.category ?? "uncategorized",
    room,
    hasSize: footprint.measured,
    itemId: item._id,
    dimensions: item.dimensionsIn,
  };
}

function plannedItemTraySource(item: PlannedItem): PlacementTraySource {
  const footprint = placementFootprintFromDimensions(item.dimensionsIn);
  return {
    kind: "planned",
    key: `planned:${item._id}`,
    label: item.name,
    meta: `planned | ${item.status} | ${dimensionsSummary(item.dimensionsIn)}`,
    category: item.category ?? "planned",
    hasSize: footprint.measured,
    plannedItemId: item._id,
    dimensions: item.dimensionsIn,
  };
}

function boxTraySource(row: MoveBoxRow): PlacementTraySource {
  const label = row.box.label
    ? `${row.box.code} ${row.box.label}`
    : row.box.code;
  const room = row.box.destinationRoom ?? row.box.room ?? "No room";
  const footprint = placementFootprintFromDimensions(row.box.dimensionsIn);
  return {
    kind: "box",
    key: `box:${row.box._id}`,
    label,
    meta: `${room} | ${row.itemCount} items | ${dimensionsSummary(
      row.box.dimensionsIn,
    )}`,
    category: "box",
    room,
    hasSize: footprint.measured,
    boxId: row.box._id,
    dimensions: row.box.dimensionsIn,
  };
}

function dimensionsSummary(dimensions: PlacementDimensions | undefined) {
  const footprint = placementFootprintFromDimensions(dimensions);
  if (!footprint.measured) {
    return "unknown size";
  }
  return `${formatLengthInches(
    footprint.lengthIn,
    "imperial",
  )} x ${formatLengthInches(footprint.widthIn, "imperial")}`;
}
