"use client";

import { useState } from "react";
import Link from "next/link";
import type { MovableUnit } from "@/lib/movable-units";
import type { InventoryItem } from "@/lib/inventory-types";

const grains = ["Day", "Week", "Month", "Year"] as const;
type Grain = (typeof grains)[number];
const sections = ["Overview", "Activity & AI", "History"] as const;
type Entry = { createdAt: number; roomLabel: string; name: string };
type Row = { name: string; entries: Entry[]; href: string; drill?: () => void };

export function periodStart(now: number, grain: Grain, offset: number) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  if (grain === "Day") d.setDate(d.getDate() + offset);
  if (grain === "Week")
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 7 * offset);
  if (grain === "Month") d.setMonth(d.getMonth() + offset, 1);
  if (grain === "Year") d.setFullYear(d.getFullYear() + offset, 0, 1);
  return d;
}

function Chart({ row }: { row: Row }) {
  const [grain, setGrain] = useState<Grain>("Week");
  const [today] = useState(() => Date.now());
  const starts = Array.from({ length: 7 }, (_, i) =>
    periodStart(today, grain, i - 6),
  );
  const periods = starts.map((start, i) => {
    const end = starts[i + 1]?.getTime() ?? today + 1;
    const count = row.entries.filter(
      (e) => e.createdAt >= start.getTime() && e.createdAt < end,
    ).length;
    const label = start.toLocaleDateString(
      undefined,
      grain === "Year"
        ? { year: "numeric" }
        : grain === "Month"
          ? { month: "short" }
          : { month: "numeric", day: "numeric" },
    );
    return { label, count, start };
  });
  const max = Math.max(1, ...periods.map((p) => p.count));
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
            onClick={() => setGrain(g)}
          >
            {g}
          </button>
        ))}
      </div>
      <ol
        className="grid grid-cols-7 gap-1 text-center text-xs tabular-nums"
        aria-label={row.name + " by date added"}
      >
        {periods.map(({ label, count, start }, i) => (
          <li key={start.getTime()} title={start.toLocaleDateString()}>
            <div className="flex h-28 flex-col justify-end gap-1">
              {count}
              <div
                className={i === 6 ? "manifest-current" : "bg-primary"}
                style={{ height: Math.max(2, (80 * count) / max) }}
              />
            </div>
            <span className="mt-2 block">{label}</span>
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted-foreground">
        By date added · Hatched period still in progress
      </p>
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
  const [section, setSection] = useState<(typeof sections)[number]>("Overview");
  const [room, setRoom] = useState("");
  const [expanded, setExpanded] = useState("");
  const inventory = items
    .filter((item) => item.status !== "archived")
    .map((item) => ({
      name: item.name,
      roomLabel: item.room ?? "origin unset",
      createdAt: item._creationTime,
      estimated: Object.values(item.measurementProvenance ?? {}).some(
        (entry) => entry?.sourceType === "aiEstimate",
      ),
    }));
  const byRoom = (entry: Entry) => !room || entry.roomLabel === room;
  const rooms = Array.from(
    new Set([...units, ...inventory].map((entry) => entry.roomLabel)),
  ).sort();
  const boxes = units.filter((unit) => unit.kind === "box" && byRoom(unit));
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
            entries: units.filter(
              (unit) => unit.kind === "looseItem" && byRoom(unit),
            ),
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
        : [...boxes, ...belongings]
            .sort((a, b) => b.createdAt - a.createdAt)
            .map((entry) => ({
              name: entry.name,
              entries: [entry],
              href:
                "recordId" in entry
                  ? `/app/boxes/${entry.recordId}`
                  : `/app/items/${moveId}`,
            }));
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
              onClick={() => {
                setSection(s);
                setExpanded("");
              }}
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
            onChange={(e) => {
              setRoom(e.target.value);
              setExpanded("");
            }}
            className="h-11 min-w-0 flex-1 rounded-md border border-edge bg-background px-2"
          >
            <option value="">All rooms</option>
            {rooms.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
      </div>
      {section === "History" && (
        <p className="my-2 text-xs text-muted-foreground">
          Current records by date added
        </p>
      )}
      {!rows.length && <p>No records in this room.</p>}
      {rows.map((row, i) => {
        const key = row.name + i;
        return (
          <div key={key} className="border-t border-dashed border-border">
            <button
              type="button"
              className="flex min-h-12 w-full items-center justify-between gap-2 text-left text-sm hover:text-primary"
              aria-expanded={expanded === key}
              onClick={() => setExpanded(expanded === key ? "" : key)}
            >
              <span className="min-w-0 wrap-anywhere">{row.name}</span>
              <span className="shrink-0 font-mono">
                {section === "History"
                  ? new Date(row.entries[0].createdAt).toLocaleDateString()
                  : row.entries.length}{" "}
                {expanded === key ? "−" : "+"}
              </span>
            </button>
            {expanded === key && <Chart row={row} />}
          </div>
        );
      })}
    </section>
  );
}
