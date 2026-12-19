"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { MovableUnit } from "@/lib/movable-units";
import type { InventoryItem } from "@/lib/inventory-types";
import { When } from "@/components/when";

const grains = ["Day", "Week", "Month", "Year"] as const;
type Grain = (typeof grains)[number];
const sections = ["Overview", "Activity & AI", "History"] as const;
type Section = (typeof sections)[number];
type SortOrder = "newest" | "oldest" | "name";

type ProgressEntry = {
  id: string;
  createdAt: number;
  roomLabel: string;
  name: string;
  href: string;
};

type Row = {
  name: string;
  entries: ProgressEntry[];
  href: string;
  drill?: () => void;
};

type ProgressControls = {
  section: Section;
  room: string;
  grain: Grain;
};

const DEFAULT_SECTION: Section = "Overview";
const DEFAULT_ROOM = "";
const DEFAULT_GRAIN: Grain = "Week";

const NEXT_INTERNAL_HISTORY_KEYS = [
  "__NA",
  "_N",
  "__PRIVATE_NEXTJS_INTERNALS_TREE",
] as const;

function isSection(value: string | null): value is Section {
  return value !== null && (sections as readonly string[]).includes(value);
}

function isGrain(value: string | null): value is Grain {
  return value !== null && (grains as readonly string[]).includes(value);
}

function readProgressFromSearch(search: string): ProgressControls {
  const params = new URLSearchParams(search);
  const rawSection = params.get("progressSection");
  const rawRoom = params.get("progressRoom");
  const rawGrain = params.get("progressGrain");
  return {
    section: isSection(rawSection) ? rawSection : DEFAULT_SECTION,
    room: rawRoom ?? DEFAULT_ROOM,
    grain: isGrain(rawGrain) ? rawGrain : DEFAULT_GRAIN,
  };
}

function sanitizeHistoryState(state: unknown): unknown {
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    return state;
  }
  const next: Record<string, unknown> = {
    ...(state as Record<string, unknown>),
  };
  for (const key of NEXT_INTERNAL_HISTORY_KEYS) {
    delete next[key];
  }
  return next;
}

function syncProgressToUrl(next: ProgressControls) {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  if (next.section === DEFAULT_SECTION) {
    params.delete("progressSection");
  } else {
    params.set("progressSection", next.section);
  }
  if (!next.room) {
    params.delete("progressRoom");
  } else {
    params.set("progressRoom", next.room);
  }
  if (next.grain === DEFAULT_GRAIN) {
    params.delete("progressGrain");
  } else {
    params.set("progressGrain", next.grain);
  }
  const query = params.toString();
  const nextHref = `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
  const currentHref = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (nextHref === currentHref) return;
  window.history.replaceState(
    sanitizeHistoryState(window.history.state),
    "",
    nextHref,
  );
}

export function periodStart(now: number, grain: Grain, offset: number) {
  const d = new Date(now);
  const year = d.getFullYear();
  const month = d.getMonth();
  const day = d.getDate();
  if (grain === "Day") return new Date(year, month, day + offset);
  if (grain === "Week") {
    const weekdayOffset = (d.getDay() + 6) % 7;
    return new Date(year, month, day - weekdayOffset + 7 * offset);
  }
  if (grain === "Month") return new Date(year, month + offset, 1);
  return new Date(year + offset, 0, 1);
}

function filterAndSortEntries(
  entries: readonly ProgressEntry[],
  query: string,
  sort: SortOrder,
): ProgressEntry[] {
  const q = query.trim().toLowerCase();
  const filtered = q
    ? entries.filter(
        (entry) =>
          entry.name.toLowerCase().includes(q) ||
          entry.roomLabel.toLowerCase().includes(q),
      )
    : [...entries];

  filtered.sort((a, b) => {
    if (sort === "oldest") return a.createdAt - b.createdAt;
    if (sort === "name") return a.name.localeCompare(b.name);
    return b.createdAt - a.createdAt;
  });

  return filtered;
}

function formatPeriodHeading(start: Date, grain: Grain): string {
  if (grain === "Year") {
    return start.toLocaleDateString(undefined, { year: "numeric" });
  }
  if (grain === "Month") {
    return start.toLocaleDateString(undefined, {
      month: "long",
      year: "numeric",
    });
  }
  const formatted = start.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return grain === "Week" ? `Week of ${formatted}` : formatted;
}

function Chart({
  row,
  grain,
  today,
  selectedBarIndex,
  drillQuery,
  drillSort,
  onGrainChange,
  onSelectBar,
  onClearPeriod,
  onDrillQueryChange,
  onDrillSortChange,
}: {
  row: Row;
  grain: Grain;
  today: number | null;
  selectedBarIndex: number | null;
  drillQuery: string;
  drillSort: SortOrder;
  onGrainChange: (next: Grain) => void;
  onSelectBar: (index: number) => void;
  onClearPeriod: () => void;
  onDrillQueryChange: (next: string) => void;
  onDrillSortChange: (next: SortOrder) => void;
}) {
  const periods =
    today === null
      ? []
      : (() => {
          const edges = Array.from({ length: 8 }, (_, i) =>
            periodStart(today, grain, i - 6),
          );
          return edges.slice(0, 7).map((start, i) => {
            const startMs = start.getTime();
            const endMs = edges[i + 1].getTime();
            const entries = row.entries.filter(
              (e) => e.createdAt >= startMs && e.createdAt < endMs,
            );
            const label = start.toLocaleDateString(
              undefined,
              grain === "Year"
                ? { year: "numeric" }
                : grain === "Month"
                  ? { month: "short" }
                  : { month: "numeric", day: "numeric" },
            );
            const fullStart = start.toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
              year: "numeric",
            });
            const count = entries.length;
            const ariaLabel = `${fullStart}, ${count} ${count === 1 ? "record" : "records"}${i === 6 ? ", in progress" : ""}`;
            return { label, count, start, entries, ariaLabel };
          });
        })();

  const max = Math.max(1, ...periods.map((p) => p.count));
  const selectedPeriod =
    selectedBarIndex !== null ? (periods[selectedBarIndex] ?? null) : null;
  const drilledEntries = selectedPeriod
    ? filterAndSortEntries(selectedPeriod.entries, drillQuery, drillSort)
    : [];

  return (
    <div className="space-y-3 bg-muted/40 px-3 py-2">
      <div
        role="group"
        aria-label="Time interval"
        className="flex flex-wrap gap-1"
      >
        {grains.map((g) => (
          <button
            type="button"
            key={g}
            className="min-h-11 flex-1 rounded-md px-1 text-sm aria-pressed:bg-primary aria-pressed:text-primary-foreground"
            aria-pressed={grain === g}
            onClick={() => onGrainChange(g)}
          >
            {g}
          </button>
        ))}
      </div>
      {today === null ? (
        <div
          className="h-36 rounded-md bg-muted/40"
          aria-label={row.name + " by date added"}
        />
      ) : (
        <ol
          className="grid grid-cols-7 gap-1 text-center text-xs tabular-nums"
          aria-label={row.name + " by date added"}
        >
          {periods.map(({ label, count, start, ariaLabel }, i) => {
            const isSelected = selectedBarIndex === i;
            return (
              <li key={start.getTime()}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  aria-label={ariaLabel}
                  title={start.toLocaleDateString()}
                  onClick={() => onSelectBar(i)}
                  className="flex min-h-11 w-full flex-col justify-end rounded-md px-0.5 py-1 text-center transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-muted aria-pressed:ring-2 aria-pressed:ring-primary"
                >
                  <span className="flex h-28 w-full flex-col justify-end gap-1">
                    <span>{count}</span>
                    <span
                      aria-hidden="true"
                      className={i === 6 ? "manifest-current" : "bg-primary"}
                      style={{ height: Math.max(2, (80 * count) / max) }}
                    />
                  </span>
                  <span className="mt-2 block">{label}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
      <p className="text-xs text-muted-foreground">
        By date added · Hatched period still in progress
      </p>
      {selectedPeriod ? (
        <div className="space-y-2 rounded-lg border border-border bg-card p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-medium">
                {formatPeriodHeading(selectedPeriod.start, grain)}
              </p>
              <p className="text-xs text-muted-foreground">
                {selectedPeriod.count}{" "}
                {selectedPeriod.count === 1 ? "record" : "records"}
              </p>
            </div>
            <button
              type="button"
              onClick={onClearPeriod}
              className="min-h-11 rounded-md px-2 text-xs font-medium text-primary underline hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
            >
              Clear period
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              aria-label="Search records in period"
              placeholder="Search name or room…"
              value={drillQuery}
              onChange={(event) => onDrillQueryChange(event.target.value)}
              className="h-11 min-w-0 flex-1 rounded-md border border-edge bg-background px-2 text-sm"
            />
            <select
              aria-label="Sort period records"
              value={drillSort}
              onChange={(event) =>
                onDrillSortChange(event.target.value as SortOrder)
              }
              className="h-11 rounded-md border border-edge bg-background px-2 text-sm"
            >
              <option value="newest">Sort: Newest</option>
              <option value="oldest">Sort: Oldest</option>
              <option value="name">Sort: Name A–Z</option>
            </select>
          </div>
          {drilledEntries.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {selectedPeriod.count === 0
                ? "No records added in this period."
                : "No matching records."}
            </p>
          ) : (
            <ul className="divide-y divide-border border-t border-border">
              {drilledEntries.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center justify-between gap-2 py-2 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <Link
                      href={entry.href}
                      className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline wrap-anywhere"
                    >
                      {entry.name}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {entry.roomLabel}
                    </span>
                  </div>
                  <When
                    at={entry.createdAt}
                    className="shrink-0 font-mono text-xs text-muted-foreground"
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
      <Link
        className="inline-flex min-h-11 items-center text-sm text-primary underline"
        href={row.href}
        onClick={(event) => {
          if (
            !event.altKey &&
            !event.shiftKey &&
            !event.ctrlKey &&
            !event.metaKey
          )
            row.drill?.();
        }}
      >
        Open {row.name.toLowerCase()} →
      </Link>
    </div>
  );
}

export function MoveProgress({
  units,
  items,
  moveId,
  onUnits,
}: {
  onUnits: (stat: "boxes" | "loose", room: string) => void;
  units: MovableUnit[];
  items: InventoryItem[];
  moveId: string;
}) {
  const [section, setSection] = useState<Section>(DEFAULT_SECTION);
  const [room, setRoom] = useState(DEFAULT_ROOM);
  const [grain, setGrain] = useState<Grain>(DEFAULT_GRAIN);
  const [expanded, setExpanded] = useState("");
  const [today, setToday] = useState<number | null>(null);
  const [selectedBarIndex, setSelectedBarIndex] = useState<number | null>(null);
  const [drillQuery, setDrillQuery] = useState("");
  const [drillSort, setDrillSort] = useState<SortOrder>("newest");
  const [historyQuery, setHistoryQuery] = useState("");
  const [historySort, setHistorySort] = useState<SortOrder>("newest");

  const controlsRef = useRef<ProgressControls>({
    section: DEFAULT_SECTION,
    room: DEFAULT_ROOM,
    grain: DEFAULT_GRAIN,
  });

  const clearDrillDown = useCallback(() => {
    setSelectedBarIndex(null);
    setDrillQuery("");
  }, []);

  const dataStamp = useMemo(() => {
    let latest = 0;
    for (const unit of units) {
      if (Number.isFinite(unit.createdAt) && unit.createdAt > latest) {
        latest = unit.createdAt;
      }
    }
    for (const item of items) {
      if (Number.isFinite(item._creationTime) && item._creationTime > latest) {
        latest = item._creationTime;
      }
    }
    return `${units.length}:${items.length}:${latest}`;
  }, [units, items]);

  useEffect(() => {
    const syncClock = () => {
      const now = Date.now();
      setToday((prev) => (prev === null || now > prev ? now : prev));
      return now;
    };

    const mountedAt = syncClock();
    const initial = readProgressFromSearch(window.location.search);
    controlsRef.current = initial;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (initial.section !== DEFAULT_SECTION) setSection(initial.section);
    if (initial.room !== DEFAULT_ROOM) setRoom(initial.room);
    if (initial.grain !== DEFAULT_GRAIN) setGrain(initial.grain);

    // Refresh across local calendar boundaries (DST-safe via periodStart) and
    // clean up cleanly on unmount.
    let midnightTimer: number | undefined;
    const scheduleNextMidnight = (fromMs: number) => {
      const nextMidnightMs = periodStart(fromMs, "Day", 1).getTime();
      const delayMs = Math.max(1_000, nextMidnightMs - fromMs + 50);
      midnightTimer = window.setTimeout(() => {
        const refreshed = syncClock();
        scheduleNextMidnight(refreshed);
      }, delayMs);
    };
    scheduleNextMidnight(mountedAt);

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === "hidden") return;
      const refreshed = syncClock();
      if (midnightTimer !== undefined) {
        window.clearTimeout(midnightTimer);
      }
      scheduleNextMidnight(refreshed);
    };

    const onPopState = () => {
      const next = readProgressFromSearch(window.location.search);
      const prev = controlsRef.current;
      const sectionChanged = next.section !== prev.section;
      const roomChanged = next.room !== prev.room;
      const grainChanged = next.grain !== prev.grain;
      if (!sectionChanged && !roomChanged && !grainChanged) {
        return;
      }
      controlsRef.current = next;
      if (sectionChanged) setSection(next.section);
      if (roomChanged) setRoom(next.room);
      if (grainChanged) setGrain(next.grain);
      if (sectionChanged || roomChanged) setExpanded("");
      clearDrillDown();
    };

    window.addEventListener("popstate", onPopState);
    window.addEventListener("focus", onVisibilityOrFocus);
    document.addEventListener("visibilitychange", onVisibilityOrFocus);
    return () => {
      if (midnightTimer !== undefined) {
        window.clearTimeout(midnightTimer);
      }
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("focus", onVisibilityOrFocus);
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
    };
  }, [clearDrillDown]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToday((prev) => {
      if (prev === null) return prev;
      const fresh = Date.now();
      return fresh > prev ? fresh : prev;
    });
  }, [units, items, dataStamp]);

  const updateControls = useCallback(
    (patch: Partial<ProgressControls>, collapseExpanded: boolean) => {
      const next: ProgressControls = {
        ...controlsRef.current,
        ...patch,
      };
      controlsRef.current = next;
      if (patch.section !== undefined) setSection(next.section);
      if (patch.room !== undefined) setRoom(next.room);
      if (patch.grain !== undefined) setGrain(next.grain);
      if (collapseExpanded) setExpanded("");
      clearDrillDown();
      syncProgressToUrl(next);
    },
    [clearDrillDown],
  );

  const unitEntries = units.map((unit) => ({
    id: `unit:${unit.id}`,
    kind: unit.kind,
    assignmentState: unit.assignmentState,
    name: unit.name,
    roomLabel: unit.roomLabel,
    createdAt: unit.createdAt,
    href:
      unit.kind === "box"
        ? `/app/boxes/${unit.recordId}`
        : `/app/items/${moveId}`,
  }));

  const inventory = items
    .filter((item) => item.status !== "archived")
    .map((item) => ({
      id: `item:${item._id}`,
      name: item.name,
      roomLabel: item.room ?? "origin unset",
      createdAt: item._creationTime,
      href: `/app/items/${moveId}`,
      estimated: Object.values(item.measurementProvenance ?? {}).some(
        (entry) => entry?.sourceType === "aiEstimate",
      ),
    }));

  const byRoom = (entry: Pick<ProgressEntry, "roomLabel">) =>
    !room || entry.roomLabel === room;

  const rooms = Array.from(
    new Set([...unitEntries, ...inventory].map((entry) => entry.roomLabel)),
  ).sort();
  if (room && !rooms.includes(room)) {
    rooms.push(room);
    rooms.sort();
  }

  const boxes = unitEntries.filter(
    (unit) => unit.kind === "box" && byRoom(unit),
  );
  const looseUnits = unitEntries.filter(
    (unit) => unit.kind === "looseItem" && byRoom(unit),
  );
  const belongings = inventory.filter(byRoom);

  const rows: Row[] =
    section === "Overview"
      ? [
          {
            name: "Boxes",
            entries: boxes,
            href: "#movable-records",
            drill: () => onUnits("boxes", room),
          },
          {
            name: "Loose units",
            entries: looseUnits,
            href: "#movable-records",
            drill: () => onUnits("loose", room),
          },
          {
            name: "Inventory",
            entries: belongings,
            href: `/app/items/${moveId}`,
          },
        ]
      : section === "Activity & AI"
        ? [
            {
              name: "Items with AI estimates",
              entries: belongings.filter((entry) => entry.estimated),
              href: `/app/items/${moveId}`,
            },
            {
              name: "Boxes awaiting transport",
              entries: boxes.filter(
                (unit) => unit.assignmentState === "unassigned",
              ),
              href: `/app/moves/${moveId}/load-plan`,
            },
          ]
        : [];

  const historyAll: ProgressEntry[] =
    section === "History" ? [...boxes, ...belongings] : [];
  const historyFiltered =
    section === "History"
      ? filterAndSortEntries(historyAll, historyQuery, historySort)
      : [];

  return (
    <section
      className="rounded-xl border border-border bg-card p-3"
      aria-label="Move progress"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Progress section"
          className="flex flex-wrap gap-1"
        >
          {sections.map((s) => (
            <button
              type="button"
              key={s}
              aria-pressed={s === section}
              onClick={() => updateControls({ section: s }, true)}
              className="min-h-11 rounded-lg px-2 text-sm aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:font-medium"
            >
              {s}
            </button>
          ))}
        </div>
        <label className="flex min-w-0 items-center gap-2 text-sm">
          View by
          <select
            value={room}
            onChange={(e) => updateControls({ room: e.target.value }, true)}
            className="h-11 min-w-0 flex-1 rounded-md border border-edge bg-background px-2"
          >
            <option value="">All rooms</option>
            {rooms.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
      </div>
      {section === "History" ? (
        <div className="mt-2 space-y-2">
          <p className="text-xs text-muted-foreground">
            Current records by date added
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              aria-label="Search history records"
              placeholder="Search name or room…"
              value={historyQuery}
              onChange={(event) => setHistoryQuery(event.target.value)}
              className="h-11 min-w-0 flex-1 rounded-md border border-edge bg-background px-2 text-sm"
            />
            <select
              aria-label="Sort history records"
              value={historySort}
              onChange={(event) =>
                setHistorySort(event.target.value as SortOrder)
              }
              className="h-11 rounded-md border border-edge bg-background px-2 text-sm"
            >
              <option value="newest">Sort: Newest</option>
              <option value="oldest">Sort: Oldest</option>
              <option value="name">Sort: Name A–Z</option>
            </select>
          </div>
          {historyAll.length === 0 ? (
            <p>No records in this room.</p>
          ) : historyFiltered.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No matching records.
            </p>
          ) : (
            <ul className="divide-y divide-border border-t border-border">
              {historyFiltered.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center justify-between gap-2 py-2 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <Link
                      href={entry.href}
                      className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline wrap-anywhere"
                    >
                      {entry.name}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {entry.roomLabel}
                    </span>
                  </div>
                  <When
                    at={entry.createdAt}
                    className="shrink-0 font-mono text-xs text-muted-foreground"
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <>
          {!rows.length && <p>No records in this room.</p>}
          {rows.map((row, i) => {
            const key = row.name + i;
            return (
              <div key={key} className="border-t border-border">
                <button
                  type="button"
                  className="flex min-h-12 w-full items-center justify-between gap-2 text-left text-sm hover:text-primary"
                  aria-expanded={expanded === key}
                  onClick={() => {
                    setExpanded(expanded === key ? "" : key);
                    clearDrillDown();
                  }}
                >
                  <span className="min-w-0 wrap-anywhere">{row.name}</span>
                  <span className="shrink-0 font-mono">
                    {row.entries.length} {expanded === key ? "−" : "+"}
                  </span>
                </button>
                {expanded === key && (
                  <Chart
                    row={row}
                    grain={grain}
                    today={today}
                    selectedBarIndex={selectedBarIndex}
                    drillQuery={drillQuery}
                    drillSort={drillSort}
                    onGrainChange={(nextGrain) =>
                      updateControls({ grain: nextGrain }, false)
                    }
                    onSelectBar={(index) => {
                      setSelectedBarIndex((prev) =>
                        prev === index ? null : index,
                      );
                      setDrillQuery("");
                    }}
                    onClearPeriod={clearDrillDown}
                    onDrillQueryChange={setDrillQuery}
                    onDrillSortChange={setDrillSort}
                  />
                )}
              </div>
            );
          })}
        </>
      )}
    </section>
  );
}
