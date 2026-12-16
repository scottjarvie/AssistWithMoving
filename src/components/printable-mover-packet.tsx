"use client";

import { csvCell, downloadCsv } from "@/lib/csv";
import { PrintMovePicker, usePrintMove } from "./print-move";
import Link from "next/link";
import { useConvexAuth, useQuery } from "convex/react";
import { useMemo, useState, type ComponentProps } from "react";
import { Download, Printer, ShieldCheck, X } from "lucide-react";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  HandlingGlyph,
  PackingManifestFrame,
  StateGlyph,
} from "@/components/packing-manifest/packing-manifest";
import {
  buildMoverPacketPath,
  moverModeLabel,
  moverModeShortLabel,
  moverPacketFilename,
  type MoverPacketMode,
} from "@/lib/mover-packet";
import {
  MANIFEST_STATE_LABEL,
  buildPackingManifest,
  manifestBoxState,
  manifestRoomKey,
  matchesManifestFilter,
} from "@/lib/packing-manifest";

export type MoverPacket = NonNullable<
  ReturnType<typeof useQuery<typeof api.moverPackets.getForMove>>
>;
type MoverBox = MoverPacket["sections"]["allBoxes"][number];

const MODES: MoverPacketMode[] = ["movingCompany", "loadCrew", "owner"];

export function PrintableMoverPacket({
  householdId: requestedHousehold,
  moveId: requestedMove,
  mode = "movingCompany",
  room,
  handlingOnly,
}: {
  householdId?: string;
  moveId?: string;
  mode?: MoverPacketMode;
  room?: string;
  handlingOnly?: boolean;
}) {
  const { householdId, moveId, loading: loadingMove } = usePrintMove(requestedHousehold, requestedMove);
  const auth = useConvexAuth();
  const packet = useQuery(
    api.moverPackets.getForMove,
    householdId && moveId && auth.isAuthenticated
      ? {
          householdId: householdId as Id<"households">,
          moveId: moveId as Id<"moves">,
          mode,
        }
      : "skip"
  );

  if (!householdId || !moveId) return <PrintMovePicker loading={loadingMove} />;

  if (!auth.isLoading && !auth.isAuthenticated) {
    return (
      <div className="p-4 sm:p-6">
        <Card>
          <CardHeader>
            <CardTitle>Sign in required</CardTitle>
            <CardDescription>
              Sign in before exporting a mover packet for this move.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <Link href="/sign-in">
                <ShieldCheck aria-hidden="true" />
                Sign in
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <MoverPacketView
      householdId={householdId}
      moveId={moveId}
      mode={mode}
      packet={packet ?? undefined}
      initialRoom={room}
      initialHandlingOnly={handlingOnly}
    />
  );
}

/**
 * The mover packet itself: the room manifest on top, then the handoff checks,
 * the exception list and every load target. On a phone the boxes are label
 * rows and the mode, CSV and Print controls sit in one bar above the tab bar.
 * A room or the amber "needs handling" filter narrows every section, and
 * printing prints exactly what is showing (room-by-room packets).
 */
export function MoverPacketView({
  householdId,
  moveId,
  mode,
  packet,
  initialRoom,
  initialHandlingOnly = false,
}: {
  householdId: string;
  moveId: string;
  mode: MoverPacketMode;
  packet?: MoverPacket;
  initialRoom?: string | null;
  initialHandlingOnly?: boolean;
}) {
  const [room, setRoom] = useState<string | null>(initialRoom ?? null);
  const [handlingOnly, setHandlingOnly] = useState(initialHandlingOnly);

  const manifest = useMemo(
    () =>
      buildPackingManifest(
        (packet?.sections.allBoxes ?? []).map((box) => ({
          id: box.boxId,
          code: box.code,
          status: box.status,
          room: box.room,
          destinationRoom: box.destinationRoom,
          flags: box.flags,
          warnings: box.warnings,
        })),
      ),
    [packet],
  );
  const selectedRoom = manifest.rooms.find((entry) => entry.key === room);
  const filter = { room: selectedRoom ? room : null, handlingOnly };
  const filtered = Boolean(filter.room || handlingOnly);
  const keep = (boxes: MoverBox[]) =>
    filtered ? boxes.filter((box) => matchesManifestFilter(box, filter)) : boxes;
  const shownCount = packet ? keep(packet.sections.allBoxes).length : 0;
  const roomHandling = selectedRoom
    ? selectedRoom.handling
    : manifest.totals.handling;

  function update(next: { room?: string | null; handlingOnly?: boolean }) {
    const nextRoom = next.room !== undefined ? next.room : room;
    const nextHandling = next.handlingOnly ?? handlingOnly;
    setRoom(nextRoom);
    setHandlingOnly(nextHandling);
    window.history.replaceState(
      null,
      "",
      buildMoverPacketPath({
        householdId,
        moveId,
        mode,
        room: nextRoom,
        handlingOnly: nextHandling,
      }),
    );
  }

  return (
    <div className="p-4 pb-24 sm:p-6 sm:pb-24 lg:pb-6">
      <style>{`
        @media print {
          header, aside, .print-hidden { display: none !important; }
          main { padding: 0 !important; }
          body { background: white !important; }
          .packet-page { color: #111 !important; }
          .packet-section { break-inside: avoid; page-break-inside: avoid; }
          .packet-table th, .packet-table td { border-color: #111 !important; }
        }
      `}</style>
      <div className="print-hidden flex justify-end lg:mb-5">
        <div
          role="toolbar"
          aria-label="Packet mode and output"
          className="fixed inset-x-0 bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-20 flex items-center gap-2 border-t border-border bg-background/95 px-4 py-2 backdrop-blur lg:static lg:inset-auto lg:z-auto lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none"
        >
          <nav
            aria-label="Packet mode"
            className="flex min-w-0 flex-1 rounded-md border border-edge p-0.5 lg:flex-none"
          >
            {MODES.map((entry) => (
              <Link
                key={entry}
                href={buildMoverPacketPath({
                  householdId,
                  moveId,
                  mode: entry,
                  room: filter.room,
                  handlingOnly,
                })}
                aria-current={entry === mode ? "page" : undefined}
                aria-label={moverModeLabel(entry)}
                className="inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[4px] px-2 text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground lg:flex-none lg:px-3"
              >
                {entry !== "owner" ? (
                  <ShieldCheck className="hidden size-4 sm:block" aria-hidden="true" />
                ) : null}
                <span aria-hidden="true" className="lg:hidden">
                  {moverModeShortLabel(entry)}
                </span>
                <span aria-hidden="true" className="hidden lg:inline">
                  {moverModeLabel(entry)}
                </span>
              </Link>
            ))}
          </nav>
          <Button
            type="button"
            variant="outline"
            size="icon-touch"
            className="lg:h-11 lg:w-auto lg:gap-1.5 lg:px-3"
            aria-label="Download CSV"
            disabled={!packet}
            onClick={() =>
              packet
                ? downloadCsv(moverPacketFilename(mode), moverPacketToCsv(packet))
                : undefined
            }
          >
            <Download aria-hidden="true" />
            <span className="hidden lg:inline" aria-hidden="true">CSV</span>
          </Button>
          <Button type="button" size="touch" onClick={() => window.print()}>
            <Printer aria-hidden="true" />
            Print
          </Button>
        </div>
      </div>

      {!packet ? (
        <div className="space-y-2" role="status" aria-label="Loading mover packet">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-56 w-full" />
        </div>
      ) : (
        <div className="packet-page space-y-5">
          <section className="packet-section rounded-md border border-border p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h1 className="text-xl font-bold tracking-tight sm:text-3xl">
                Assist With Moving {moverModeLabel(packet.mode)} Packet
              </h1>
              <Badge variant={packet.mode === "owner" ? "outline" : "secondary"}>
                {packet.mode === "owner" ? "owner private" : "recipient safe"}
              </Badge>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              Values, serial numbers, private notes, and unrelated household
              records are hidden unless owner-private mode is selected.
            </p>
            <div className="mt-4 grid grid-cols-5 gap-2 sm:gap-3">
              <Metric label="Boxes" value={packet.summary.boxCount} />
              <Metric label="Items" value={packet.summary.itemCount} />
              <Metric label="Clear" value={packet.summary.clearCount} />
              <Metric label="Attention" value={packet.summary.attentionCount} />
              <Metric label="Blockers" value={packet.summary.blockerCount} />
            </div>
          </section>

          <div className="packet-section">
            <PackingManifestFrame
              manifest={manifest}
              title="Rooms"
              headingId="packet-rooms"
              selectedRoom={filter.room}
              onSelectRoom={(next) => update({ room: next })}
            />
          </div>

          <div
            role="group"
            aria-label="Filter boxes"
            className="print-hidden sticky top-16 z-10 -mx-4 flex flex-wrap items-center gap-2 bg-background/95 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6"
          >
            <FilterChip
              pressed={!filtered}
              onClick={() => update({ room: null, handlingOnly: false })}
            >
              All <b className="font-mono">{manifest.totals.boxes}</b>
            </FilterChip>
            <FilterChip
              pressed={handlingOnly}
              tone="amber"
              disabled={!roomHandling && !handlingOnly}
              onClick={() => update({ handlingOnly: !handlingOnly })}
            >
              <HandlingGlyph />
              Needs handling <b className="font-mono">{roomHandling}</b>
            </FilterChip>
            {selectedRoom ? (
              <FilterChip
                pressed
                onClick={() => update({ room: null })}
                aria-label={`${selectedRoom.name}: clear room filter`}
              >
                {selectedRoom.name}
                <X aria-hidden="true" className="size-4" />
              </FilterChip>
            ) : null}
            {filtered ? (
              <p className="ml-auto font-mono text-xs text-muted-foreground" role="status">
                {shownCount}/{manifest.totals.boxes} boxes
              </p>
            ) : null}
          </div>

          {filtered ? (
            <p className="hidden text-sm font-semibold print:block">
              This copy shows {selectedRoom ? selectedRoom.name : "every room"}
              {handlingOnly ? ", boxes that need handling" : ""}:{" "}
              {shownCount} of {manifest.totals.boxes} boxes.
            </p>
          ) : null}

          <ReadinessChecklist items={packet.readinessChecklist} />

          <section className="packet-section rounded-md border border-border p-4">
            <h2 className="text-xl font-bold tracking-tight">Exception list</h2>
            <BoxList
              boxes={keep(packet.sections.attention)}
              showContents={packet.visibility.contentsShown}
            />
          </section>

          <section className="space-y-4">
            {packet.sections.resources.map((resource) => {
              const zones = resource.zones
                .map((zone) => ({ ...zone, boxes: keep(zone.boxes) }))
                .filter((zone) => !filtered || zone.boxes.length);
              if (filtered && !zones.length) return null;
              return (
                <div
                  key={resource.resourceId}
                  className="packet-section rounded-md border border-border p-4"
                >
                  <h2 className="text-xl font-bold tracking-tight">
                    {resource.name}
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {resource.type}
                  </p>
                  <div className="mt-4 space-y-4">
                    {zones.map((zone) => (
                      <div key={zone.zoneId.toString()}>
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold">{zone.name}</h3>
                          <Badge variant="outline" className="font-mono">
                            {zone.boxes.length} boxes
                          </Badge>
                        </div>
                        <BoxList
                          boxes={zone.boxes}
                          showContents={packet.visibility.contentsShown}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
            <section className="packet-section rounded-md border border-border p-4">
              <h2 className="text-xl font-bold tracking-tight">Unassigned</h2>
              <BoxList
                boxes={keep(packet.sections.unassigned)}
                showContents={packet.visibility.contentsShown}
              />
            </section>
          </section>
        </div>
      )}
    </div>
  );
}

function FilterChip({
  pressed,
  tone,
  className,
  children,
  ...props
}: {
  pressed: boolean;
  tone?: "amber";
} & ComponentProps<"button">) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      data-tone={tone}
      className={`pm-scope inline-flex min-h-11 items-center gap-1.5 rounded-md border border-edge bg-card px-3 text-sm font-medium disabled:opacity-50 aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground data-[tone=amber]:aria-pressed:border-status-warn data-[tone=amber]:aria-pressed:bg-accent data-[tone=amber]:aria-pressed:text-accent-foreground ${className ?? ""}`}
      {...props}
    >
      {children}
    </button>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="min-w-0 border-t border-border pt-2">
      <p className="truncate text-[0.6875rem] text-muted-foreground sm:text-xs">{label}</p>
      <p className="mt-1 font-mono text-lg font-semibold wrap-anywhere sm:text-2xl">{value}</p>
    </div>
  );
}

function ReadinessChecklist({
  items,
}: {
  items: MoverPacket["readinessChecklist"];
}) {
  return (
    <section className="packet-section rounded-md border border-border p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold tracking-tight">
            Mover handoff readiness
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Use this as a moving-company, helper, or load-crew handoff checklist
            before boxes leave the house.
          </p>
        </div>
        <Badge variant="outline">{items.length} checks</Badge>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        {items.map((item) => (
          <div key={item.key} className="border-t border-border pt-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="text-sm font-medium">{item.label}</p>
              <ChecklistStatus status={item.status} />
            </div>
            <p className="mt-2 text-sm text-muted-foreground">{item.detail}</p>
            <p className="mt-2 text-xs text-muted-foreground">{item.action}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function ChecklistStatus({
  status,
}: {
  status: MoverPacket["readinessChecklist"][number]["status"];
}) {
  if (status === "missing") {
    return <Badge variant="destructive">missing</Badge>;
  }
  if (status === "attention") {
    return <Badge variant="secondary">attention</Badge>;
  }
  return <Badge variant="outline">ready</Badge>;
}

/** Label rows on a phone; the full table on a desk and on paper. */
function BoxList({
  boxes,
  showContents,
}: {
  boxes: MoverBox[];
  showContents: boolean;
}) {
  if (!boxes.length) {
    return (
      <p className="mt-2 text-sm text-muted-foreground">
        No boxes in this section.
      </p>
    );
  }
  return (
    <>
      <ul className="pm-scope mt-3 grid gap-2 sm:grid-cols-2 lg:hidden print:hidden">
        {boxes.map((box) => (
          <BoxLabelRow key={box.boxId} box={box} showContents={showContents} />
        ))}
      </ul>
      <div className="hidden lg:block print:block">
        <BoxTable boxes={boxes} showContents={showContents} />
      </div>
    </>
  );
}

function BoxLabelRow({
  box,
  showContents,
}: {
  box: MoverBox;
  showContents: boolean;
}) {
  const state = manifestBoxState(box.status);
  const handling = [...box.flags, ...box.warnings];
  const needsHandling = handling.length > 0 || state === "exception";
  const loadTarget = [box.assignedResource, box.assignedZone]
    .filter(Boolean)
    .join(" / ");
  return (
    <li
      className="pm-label"
      data-state={state}
      data-handling={needsHandling || undefined}
      data-room={manifestRoomKey(box.destinationRoom)}
    >
      <div className="flex items-center gap-2">
        <span className="font-mono text-base font-semibold">{box.code}</span>
        <span className="pm-label-state">
          <StateGlyph state={state} />
          {MANIFEST_STATE_LABEL[state]}
        </span>
        <span className="pm-label-dest" title="Destination room">
          <span className="pm-dest-square" aria-hidden="true" />
          <span className="sr-only">to </span>
          {box.destinationRoom ?? "No room yet"}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        From {box.room ?? "unset"} · {loadTarget || "unassigned"} ·{" "}
        <span className="font-mono">{box.itemCount}</span> items
      </p>
      {handling.length ? (
        <ul className="mt-2 flex flex-wrap gap-1" aria-label="Handling">
          {box.flags.map((flag) => (
            <li key={flag} className="pm-tag">
              <HandlingGlyph />
              {flag}
            </li>
          ))}
          {box.warnings.map((warning) => (
            <li key={warning} className="pm-tag" data-kind="warning">
              {warning}
            </li>
          ))}
        </ul>
      ) : null}
      {showContents && box.contents.length ? (
        <p className="mt-2 text-xs wrap-anywhere text-muted-foreground">
          {box.contents
            .map((entry) => `${entry.name} ×${entry.quantity}`)
            .join(", ")}
        </p>
      ) : null}
    </li>
  );
}

function BoxTable({
  boxes,
  showContents,
}: {
  boxes: MoverBox[];
  showContents: boolean;
}) {
  return (
    <div
      className="overflow-x-auto"
      role="region"
      aria-label="Boxes table"
      tabIndex={0}
    >
      <table className="packet-table w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-border">
            <th className="px-2 py-2">Code</th>
            <th className="px-2 py-2">Status</th>
            <th className="px-2 py-2">From</th>
            <th className="px-2 py-2">To</th>
            <th className="px-2 py-2">Load target</th>
            <th className="px-2 py-2">Items</th>
            <th className="px-2 py-2">Flags</th>
            <th className="px-2 py-2">Warnings</th>
            {showContents ? <th className="px-2 py-2">Contents</th> : null}
          </tr>
        </thead>
        <tbody>
          {boxes.map((box) => (
            <tr key={box.boxId} className="border-b border-border last:border-b-0">
              <td className="px-2 py-2 font-mono font-medium whitespace-nowrap">{box.code}</td>
              <td className="px-2 py-2">{box.status}</td>
              <td className="px-2 py-2">{box.room ?? "unset"}</td>
              <td className="px-2 py-2">{box.destinationRoom ?? "unset"}</td>
              <td className="px-2 py-2">
                {[box.assignedResource, box.assignedZone].filter(Boolean).join(" / ") ||
                  "unassigned"}
              </td>
              <td className="px-2 py-2 font-mono">{box.itemCount}</td>
              <td className="px-2 py-2">{box.flags.join(", ") || "none"}</td>
              <td className="px-2 py-2">{box.warnings.join(", ") || "none"}</td>
              {showContents ? (
                <td className="px-2 py-2">
                  {box.contents
                    .map((entry) => `${entry.name} x${entry.quantity}`)
                    .join(", ") || "none"}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function moverPacketToCsv(packet: MoverPacket) {
  const header = [
    "section",
    "box_code",
    "status",
    "from_room",
    "to_room",
    "load_target",
    "item_count",
    "flags",
    "warnings",
    "detail",
    "action",
    ...(packet.visibility.contentsShown ? ["contents"] : []),
  ];
  const rows = [
    ...packet.readinessChecklist.map((entry) =>
      checklistRow(entry, packet.visibility.contentsShown)
    ),
    ...packet.sections.allBoxes.map((box) => [
      "Box",
      box.code,
      box.status,
      box.room ?? "",
      box.destinationRoom ?? "",
      [box.assignedResource, box.assignedZone].filter(Boolean).join(" / "),
      box.itemCount,
      box.flags.join("; "),
      box.warnings.join("; "),
      "",
      "",
      ...(packet.visibility.contentsShown
        ? [box.contents.map((entry) => `${entry.name} x${entry.quantity}`).join("; ")]
        : []),
    ]),
  ];
  return [header, ...rows]
    .map((row) => row.map((cell) => csvCell(String(cell))).join(","))
    .join("\n");
}

function checklistRow(
  entry: MoverPacket["readinessChecklist"][number],
  contentsShown: boolean
) {
  return [
    "Mover readiness",
    entry.label,
    entry.status,
    "",
    "",
    "",
    "",
    "",
    "",
    entry.detail,
    entry.action,
    ...(contentsShown ? [""] : []),
  ];
}
