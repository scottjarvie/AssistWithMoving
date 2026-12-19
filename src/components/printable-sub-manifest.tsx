"use client";

import { downloadCsv, packetCsv } from "@/lib/csv";
import { PrintMovePicker, usePrintMove } from "./print-move";
import { useQuery } from "convex/react";
import { Rows3 } from "lucide-react";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  buildSubManifestPath,
  formatSubManifestCurrency,
  subManifestFilename,
  type SubManifestKind,
  type SubManifestMode,
} from "@/lib/sub-manifest";

import {
  PacketInfo,
  PacketLoading,
  PacketMetric,
  PacketMoveOverview,
  PacketSummary,
  PacketTable,
  PrintablePacketLayout,
  formatPacketNumber,
} from "./printable-packet-presentation";

type SubManifest = NonNullable<
  ReturnType<typeof useQuery<typeof api.subManifests.getForMove>>
>;

export function PrintableSubManifest({
  householdId: requestedHousehold,
  moveId: requestedMove,
  kind,
  mode = "recipient",
}: {
  householdId?: string;
  moveId?: string;
  kind: SubManifestKind;
  mode?: SubManifestMode;
}) {
  const {
    householdId,
    moveId,
    loading: loadingMove,
  } = usePrintMove(requestedHousehold, requestedMove);
  const packet = useQuery(
    api.subManifests.getForMove,
    householdId && moveId
      ? {
          householdId: householdId as Id<"households">,
          moveId: moveId as Id<"moves">,
          kind,
          mode,
        }
      : "skip",
  );
  const ownerMode = mode === "owner";

  if (!householdId || !moveId) return <PrintMovePicker loading={loadingMove} />;

  return (
    <PrintablePacketLayout
      title={labelForKind(kind)}
      description="Print or download a scoped manifest without exposing unrelated move inventory."
      recipientLabel="Recipient"
      recipientIcon={<Rows3 aria-hidden="true" />}
      recipientHref={buildSubManifestPath({ householdId, moveId, kind })}
      ownerHref={buildSubManifestPath({
        householdId,
        moveId,
        kind,
        mode: "owner",
      })}
      ownerMode={ownerMode}
      onDownload={
        packet
          ? () =>
              downloadCsv(
                subManifestFilename(kind, mode),
                subManifestToCsv(packet, mode),
              )
          : undefined
      }
    >
      {!packet ? (
        <PacketLoading />
      ) : (
        <div className="packet-page space-y-5">
          <PacketSummary
            title={<>Assist With Moving {packet.title}</>}
            disclaimer={packet.disclaimer}
            audience={ownerMode ? "owner private" : "recipient safe"}
            ownerMode={ownerMode}
          >
            <PacketMetric label="Items" value={packet.summary.itemCount} />
            <PacketMetric label="Quantity" value={packet.summary.quantity} />
            <PacketMetric label="Boxes" value={packet.summary.boxCount} />
            <PacketMetric label="Photos" value={packet.summary.photoCount} />
            <PacketMetric
              label="Weight"
              value={`${formatPacketNumber(packet.summary.estimatedWeightLb)} lb`}
            />
          </PacketSummary>

          <PacketMoveOverview move={packet.move}>
            {ownerMode ? (
              <div className="mt-3">
                <PacketInfo
                  label="Owner value"
                  value={formatSubManifestCurrency(
                    packet.summary.totalValueCents,
                  )}
                />
              </div>
            ) : null}
          </PacketMoveOverview>

          <TotalsSection
            title="Disposition summary"
            rows={packet.sections.dispositionTotals}
            ownerMode={ownerMode}
          />
          <TotalsSection
            title="Status summary"
            rows={packet.sections.statusTotals}
            ownerMode={ownerMode}
          />
          <TotalsSection
            title="Room summary"
            rows={packet.sections.roomTotals}
            ownerMode={ownerMode}
          />

          <PacketTable
            title="Box map"
            rows={packet.sections.boxes}
            rowKey={(box) => box.boxId}
            columns={[
              [
                "Box",
                (box) => (
                  <>
                    {box.code}
                    {box.label ? (
                      <span className="block text-xs text-muted-foreground">
                        {box.label}
                      </span>
                    ) : null}
                  </>
                ),
                "font-medium",
              ],
              ["Room", (box) => box.room ?? "unset"],
              ["Status", (box) => box.status],
              ["Resource", (box) => box.assignedResource ?? "unassigned"],
              ["Zone", (box) => box.assignedZone ?? "any"],
              [
                "Weight",
                (box) => <>{formatOptionalNumber(box.estimatedWeightLb)} lb</>,
              ],
            ]}
          />

          <PacketTable
            title="Manifest items"
            rows={packet.sections.items}
            rowKey={(item) => item.itemId}
            alignTop
            columns={[
              [
                "Item",
                (item) => (
                  <>
                    <p className="font-medium">{item.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {item.description ??
                        item.listing.description ??
                        "No description"}
                    </p>
                  </>
                ),
              ],
              ["Room", (item) => item.room ?? "unset"],
              ["Qty", (item) => item.quantity],
              ["Disposition", (item) => item.disposition],
              ["Status", (item) => item.status],
              ["Condition", (item) => item.condition],
              [
                "Boxes",
                (item) =>
                  item.boxTrail.map((box) => box.code).join(", ") || "unboxed",
              ],
              ["Photos", (item) => item.photoCount],
              ownerMode && [
                "Owner fields",
                (item) => (
                  <>
                    <p>{formatSubManifestCurrency(item.owner?.valueCents)}</p>
                    <p className="text-xs text-muted-foreground">
                      {[item.owner?.serialNumber, item.owner?.modelNumber]
                        .filter(Boolean)
                        .join(" / ") || "No serial/model"}
                    </p>
                    {item.owner?.privateNotes ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {item.owner.privateNotes}
                      </p>
                    ) : null}
                  </>
                ),
              ],
            ]}
          />
        </div>
      )}
    </PrintablePacketLayout>
  );
}

function TotalsSection({
  title,
  rows,
  ownerMode,
}: {
  title: string;
  rows: SubManifest["sections"]["statusTotals"];
  ownerMode: boolean;
}) {
  return (
    <PacketTable
      title={title}
      rows={rows}
      rowKey={(row) => row.key}
      columns={[
        ["Bucket", (row) => row.label, "font-medium"],
        ["Items", (row) => row.itemCount],
        ["Quantity", (row) => row.quantity],
        ownerMode && [
          "Owner value",
          (row) => formatSubManifestCurrency(row.valueCents),
        ],
      ]}
    />
  );
}

export function subManifestToCsv(packet: SubManifest, mode: SubManifestMode) {
  const header = [
    "item",
    "room",
    "quantity",
    "disposition",
    "status",
    "condition",
    "box_codes",
    "photo_count",
    "weight_lb",
    "owner_value_cents",
  ];
  const rows = packet.sections.items.map((item) => [
    item.name,
    item.room ?? "",
    item.quantity,
    item.disposition,
    item.status,
    item.condition,
    item.boxTrail.map((box) => box.code).join("; "),
    item.photoCount,
    item.estimatedWeightLb ?? "",
    mode === "owner" ? item.owner?.valueCents ?? "" : "",
  ]);
  return packetCsv(header, rows, [
    "quantity",
    "photo_count",
    "weight_lb",
    "owner_value_cents",
  ]);
}

function labelForKind(kind: SubManifestKind) {
  switch (kind) {
    case "donation":
      return "Donation pickup manifest";
    case "sellFree":
      return "Sell / giveaway manifest";
    case "storage":
      return "Storage manifest";
  }
}

function formatOptionalNumber(value: number | undefined) {
  if (typeof value !== "number") return "not set";
  return formatPacketNumber(value);
}
