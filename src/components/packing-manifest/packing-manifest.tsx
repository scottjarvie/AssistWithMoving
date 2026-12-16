"use client";

/**
 * Moving's native artifact: a room-labelled packing manifest drawn on a
 * floor-plan grid. Graph cells are the paper; heavy walls appear only where a
 * real destination room begins and ends; each room holds the short IDs of the
 * boxes heading there, with amber flags on the ones that need handling.
 *
 * Pure presentation: pages pass a `PackingManifest` from
 * `@/lib/packing-manifest`. A room is either a link (`roomHref`, to the deeper
 * packet) or a filter button (`onSelectRoom`).
 *
 * Motion: when a box's destination changes, its label settles 4px onto the new
 * room's stack once (150ms, transform only). Reduced motion shows the final
 * state. Nothing loops.
 */
import Link from "next/link";
import { useState, type CSSProperties, type ReactNode } from "react";

import {
  MANIFEST_STATE_LABEL,
  type ManifestBox,
  type ManifestBoxState,
  type ManifestRoom,
  type PackingManifest,
} from "@/lib/packing-manifest";

import "./packing-manifest.css";

const VISIBLE_BOXES: Record<ManifestRoom["size"], number> = {
  unit: 6,
  wide: 12,
  large: 24,
};

export function PackingManifestFrame({
  manifest,
  title = "Packing manifest",
  headingId = "packing-manifest",
  action,
  empty,
  handlingHref,
  ...plan
}: {
  manifest: PackingManifest;
  title?: ReactNode;
  headingId?: string;
  /** One control or link that sits on the title line. */
  action?: ReactNode;
  /** What an empty plan offers instead of rooms (a link to add the first box). */
  empty?: ReactNode;
  /** Makes the amber count a link to the boxes that need handling. */
  handlingHref?: string;
} & Omit<PlanProps, "manifest" | "label">) {
  const { totals } = manifest;
  return (
    <section className="pm" aria-labelledby={headingId}>
      <header className="pm-head">
        <h2 id={headingId} className="pm-title">
          {title}
        </h2>
        {totals.boxes ? (
          <p className="pm-totals">
            <span>
              <span data-state="packed">
                <StateGlyph state="packed" />
              </span>
              <span>
                <b>{totals.ready}</b>/{totals.boxes}
                <span className="pm-totals-word"> packed</span>
              </span>
            </span>
            {totals.handling && handlingHref ? (
              <Link className="pm-totals-flag" href={handlingHref}>
                <HandlingGlyph />
                <b>{totals.handling}</b>
                <span className="sr-only"> need handling</span>
              </Link>
            ) : totals.handling ? (
              <span className="pm-totals-flag">
                <HandlingGlyph />
                <b>{totals.handling}</b>
                <span className="sr-only"> need handling</span>
              </span>
            ) : null}
          </p>
        ) : null}
        {action ? <div className="pm-action">{action}</div> : null}
      </header>
      {totals.boxes ? (
        <PackingManifestPlan
          manifest={manifest}
          label={typeof title === "string" ? title : "Packing manifest"}
          {...plan}
        />
      ) : (
        <div className="pm-plan pm-plan-empty">{empty}</div>
      )}
      {totals.boxes ? <PackingManifestLegend /> : null}
    </section>
  );
}

type PlanProps = {
  manifest: PackingManifest;
  label: string;
  selectedRoom?: string | null;
  /** Rooms become toggle buttons that filter the page. */
  onSelectRoom?: (roomKey: string | null) => void;
  /** Rooms become links to a deeper page. */
  roomHref?: (room: ManifestRoom) => string;
};

export function PackingManifestPlan({
  manifest,
  label,
  selectedRoom,
  onSelectRoom,
  roomHref,
}: PlanProps) {
  const settling = useSettlingLabels(manifest);
  return (
    <div className="pm-sheet">
      <ul className="pm-plan" aria-label={`${label}: rooms`}>
        {manifest.rooms.map((room) => (
          <RoomBlock
            key={room.key}
            room={room}
            selected={selectedRoom === room.key}
            settling={settling}
            onSelectRoom={onSelectRoom}
            href={roomHref?.(room)}
          />
        ))}
      </ul>
    </div>
  );
}

function RoomBlock({
  room,
  selected,
  settling,
  onSelectRoom,
  href,
}: {
  room: ManifestRoom;
  selected: boolean;
  settling: ReadonlySet<string>;
  onSelectRoom?: (roomKey: string | null) => void;
  href?: string;
}) {
  const visible = room.boxes.slice(0, VISIBLE_BOXES[room.size]);
  const hidden = room.total - visible.length;
  const spoken = `${room.name}: ${room.ready} of ${room.total} packed${
    room.handling ? `, ${room.handling} need handling` : ""
  }`;
  const head = (
    <>
      <span className="sr-only">{spoken}</span>
      <span className="pm-room-name" dir="auto" aria-hidden="true">
        {room.name}
      </span>
      <span className="pm-room-count" aria-hidden="true">
        {room.ready}/{room.total}
      </span>
      {room.handling ? (
        <span className="pm-room-flag" aria-hidden="true">
          <HandlingGlyph />
          {room.handling}
        </span>
      ) : null}
    </>
  );

  return (
    <li
      className="pm-room"
      data-size={room.size}
      data-unassigned={room.unassigned || undefined}
      data-selected={selected || undefined}
      style={{ "--pm-ready": room.total ? room.ready / room.total : 0 } as CSSProperties}
    >
      {onSelectRoom ? (
        <button
          type="button"
          className="pm-room-head"
          aria-pressed={selected}
          onClick={() => onSelectRoom(selected ? null : room.key)}
        >
          {head}
        </button>
      ) : href ? (
        <Link className="pm-room-head" href={href}>
          {head}
        </Link>
      ) : (
        <p className="pm-room-head">
          {head}
        </p>
      )}
      <ul className="pm-boxes" aria-label={`Boxes for ${room.name}`}>
        {visible.map((box) => (
          <BoxLabel
            key={box.id}
            box={box}
            settle={settling.has(settleKey(box.id, room.key))}
          />
        ))}
        {hidden > 0 ? (
          <li className="pm-box pm-more">
            +{hidden}
            <span className="sr-only"> more boxes</span>
          </li>
        ) : null}
      </ul>
      <span className="pm-room-tape" aria-hidden="true" />
    </li>
  );
}

function BoxLabel({ box, settle }: { box: ManifestBox; settle: boolean }) {
  return (
    <li
      className="pm-box"
      data-state={box.state}
      data-handling={box.needsHandling || undefined}
      data-settle={settle || undefined}
    >
      {box.needsHandling ? (
        <span className="pm-box-flag" aria-hidden="true">
          <HandlingGlyph />
        </span>
      ) : null}
      <StateGlyph state={box.state} />
      <span className="pm-code">{box.code}</span>
      <span className="sr-only">
        , {MANIFEST_STATE_LABEL[box.state]}
        {box.needsHandling
          ? `, needs handling${box.handling.length ? `: ${box.handling.join(", ")}` : ""}`
          : ""}
      </span>
    </li>
  );
}

export function PackingManifestLegend() {
  const entries: Array<[ManifestBoxState, string]> = [
    ["open", "Open"],
    ["packed", "Packed"],
    ["transit", "In transit"],
    ["arrived", "Arrived"],
  ];
  return (
    <ul className="pm-legend" aria-label="Manifest key">
      {entries.map(([state, label]) => (
        <li key={state} data-state={state}>
          <StateGlyph state={state} />
          {label}
        </li>
      ))}
      <li data-handling>
        <span className="pm-box-flag" aria-hidden="true">
          <HandlingGlyph />
        </span>
        Needs handling
      </li>
    </ul>
  );
}

/** The box label's state mark: an open carton, a taped seam, a route arrow, a filled square. */
export function StateGlyph({ state }: { state: ManifestBoxState }) {
  return (
    <svg
      className="pm-glyph"
      viewBox="0 0 12 12"
      width="12"
      height="12"
      aria-hidden="true"
      focusable="false"
    >
      <rect
        x="1.5"
        y="1.5"
        width="9"
        height="9"
        rx="1"
        fill={state === "arrived" ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.4"
        strokeDasharray={state === "open" ? "2 1.4" : undefined}
      />
      {state === "packed" ? (
        <path d="M1.5 6h9M6 1.5v4.5" stroke="currentColor" strokeWidth="1.4" />
      ) : null}
      {state === "transit" ? (
        <path
          d="M3.5 6h5M6.8 4.2 8.6 6 6.8 7.8"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
      {state === "exception" ? (
        <path d="M6 3.6v3M6 8.2v.3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      ) : null}
    </svg>
  );
}

/** Amber handling flag: a hand-tape tab with a bang. */
export function HandlingGlyph() {
  return (
    <svg
      className="pm-glyph"
      viewBox="0 0 12 12"
      width="12"
      height="12"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M6 1.2 11 10.4H1Z" fill="currentColor" />
      <path
        d="M6 4.6v2.6M6 8.7v.1"
        stroke="var(--pm-flag-ink)"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function settleKey(boxId: string, roomKey: string) {
  return `${boxId}@${roomKey}`;
}

/**
 * Which labels just arrived in a different room since the last render. The
 * first render settles nothing, so loading a page never animates.
 */
function useSettlingLabels(manifest: PackingManifest): ReadonlySet<string> {
  const placements = manifest.rooms.flatMap((room) =>
    room.boxes.map((box) => [box.id, room.key] as const),
  );
  const signature = placements.map(([id, room]) => settleKey(id, room)).join("|");
  const [memory, setMemory] = useState(() => ({
    signature,
    rooms: new Map(placements),
    settling: new Set<string>(),
  }));
  if (memory.signature !== signature) {
    const settling = new Set<string>();
    for (const [id, room] of placements) {
      const before = memory.rooms.get(id);
      if (before !== undefined && before !== room) settling.add(settleKey(id, room));
    }
    setMemory({ signature, rooms: new Map(placements), settling });
  }
  return memory.settling;
}
