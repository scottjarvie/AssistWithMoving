"use client";

import { downloadCsv, packetCsv } from "@/lib/csv";
import { PrintMovePicker, usePrintMove } from "./print-move";
import { useConvexAuth, useQuery } from "convex/react";
import { ShieldCheck } from "lucide-react";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  buildPcsPacketPath,
  formatPcsCurrency,
  formatPcsValue,
  pcsPacketFilename,
  type PcsPacketMode,
} from "@/lib/pcs-packet";

import {
  PacketInfo,
  PacketLoading,
  PacketMetric,
  PacketReadinessChecklist,
  PacketSection,
  PacketSignIn,
  PacketSummary,
  PacketTable,
  PrintablePacketLayout,
  formatPacketNumber,
} from "./printable-packet-presentation";

type PcsPacket = NonNullable<
  ReturnType<typeof useQuery<typeof api.pcsPackets.getForMove>>
>;
type PcsItem = PcsPacket["sections"]["hhgItems"][number];

export function PrintablePcsPacket({
  householdId: requestedHousehold,
  moveId: requestedMove,
  mode = "submission",
}: {
  householdId?: string;
  moveId?: string;
  mode?: PcsPacketMode;
}) {
  const {
    householdId,
    moveId,
    loading: loadingMove,
  } = usePrintMove(requestedHousehold, requestedMove);
  const auth = useConvexAuth();
  const packet = useQuery(
    api.pcsPackets.getForMove,
    householdId && moveId && auth.isAuthenticated
      ? {
          householdId: householdId as Id<"households">,
          moveId: moveId as Id<"moves">,
          mode,
        }
      : "skip",
  );
  const ownerMode = mode === "owner";

  if (!householdId || !moveId) return <PrintMovePicker loading={loadingMove} />;

  return (
    <PrintablePacketLayout
      title="PCS packet"
      description="Print or download a PCS-focused record for HHG, PPM, pro gear, claims evidence, and transportation-office reference."
      recipientLabel="Submission"
      recipientIcon={<ShieldCheck aria-hidden="true" />}
      recipientHref={buildPcsPacketPath({ householdId, moveId })}
      ownerHref={buildPcsPacketPath({ householdId, moveId, mode: "owner" })}
      ownerMode={ownerMode}
      onDownload={
        packet
          ? () => downloadCsv(pcsPacketFilename(mode), pcsPacketToCsv(packet))
          : undefined
      }
    >
      {auth.isLoading ? (
        <PacketLoading />
      ) : !auth.isAuthenticated ? (
        <PacketSignIn description="Sign in before exporting a PCS packet for this move." />
      ) : !packet ? (
        <PacketLoading />
      ) : (
        <div className="packet-page space-y-5">
          <PacketSummary
            title="Assist With Moving PCS Support Packet"
            disclaimer={packet.disclaimer}
            audience={ownerMode ? "owner private" : "submission friendly"}
            ownerMode={ownerMode}
            metricGridClassName="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4"
          >
            <PacketMetric label="Items" value={packet.summary.itemCount} />
            <PacketMetric label="Boxes" value={packet.summary.boxCount} />
            <PacketMetric
              label="Weight"
              value={`${formatPacketNumber(packet.summary.totalEstimatedWeightLb)} lb`}
            />
            <PacketMetric
              label="Allowance left"
              value={
                typeof packet.summary.allowanceRemainingLb === "number"
                  ? `${formatPacketNumber(packet.summary.allowanceRemainingLb)} lb`
                  : "Not set"
              }
            />
          </PacketSummary>

          <PacketSection title="PCS reference">
            <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-3">
              <PacketInfo label="Move" value={packet.move.title} />
              <PacketInfo
                label="Origin"
                value={formatPcsValue(packet.move.origin)}
              />
              <PacketInfo
                label="Destination"
                value={formatPcsValue(packet.move.destination)}
              />
              <PacketInfo
                label="Branch"
                value={formatPcsValue(packet.move.pcsBranch)}
              />
              <PacketInfo
                label="Shipment"
                value={formatPcsValue(packet.move.pcsShipmentType)}
              />
              <PacketInfo
                label="Dependents"
                value={formatPcsValue(packet.move.pcsDependentStatus)}
              />
              <PacketInfo
                label="Rank/pay grade"
                value={formatPcsValue(packet.move.pcsRankPayGrade)}
              />
              <PacketInfo
                label="Orders/reference"
                value={formatPcsValue(packet.move.pcsOrdersNumber)}
              />
              <PacketInfo
                label="Weight allowance"
                value={
                  packet.move.moveLevelWeightAllowanceLb
                    ? `${formatPacketNumber(packet.move.moveLevelWeightAllowanceLb)} lb`
                    : "Not set"
                }
              />
            </div>
            <div className="mt-4 grid gap-3 lg:grid-cols-2">
              <Note
                title="Allowance notes"
                value={packet.move.pcsAllowanceNotes}
              />
              <Note
                title="Transportation office notes"
                value={packet.move.pcsTransportationOfficeNotes}
              />
              <Note
                title="Restricted items notes"
                value={packet.move.pcsRestrictedItemsNotes}
              />
              <Note title="Pro gear notes" value={packet.move.proGearNotes} />
            </div>
          </PacketSection>

          <PacketSection title="Packet sections">
            <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-4">
              <PacketMetric label="HHG" value={packet.summary.hhgCount} />
              <PacketMetric
                label="PPM / personal"
                value={packet.summary.ppmCount}
              />
              <PacketMetric
                label="Pro gear"
                value={packet.summary.proGearCount}
              />
              <PacketMetric
                label="Claims evidence"
                value={packet.summary.claimsEvidenceCount}
              />
              <PacketMetric
                label="High value"
                value={packet.summary.highValueCount}
              />
              <PacketMetric
                label="Sensitive"
                value={packet.summary.sensitiveCount}
              />
              <PacketMetric
                label="Exceptions"
                value={packet.summary.exceptionCount}
              />
              <PacketMetric
                label="PCS evidence photos"
                value={packet.summary.pcsEvidencePhotoCount}
              />
            </div>
          </PacketSection>

          <PacketReadinessChecklist
            title="PCS documentation readiness"
            description="Use this as a preparation checklist; verify official requirements with the transportation office or current guidance."
            items={packet.readinessChecklist}
          />

          <ItemTable
            title="HHG inventory"
            items={packet.sections.hhgItems}
            ownerMode={ownerMode}
          />
          <ItemTable
            title="PPM / personal transport"
            items={packet.sections.ppmItems}
            ownerMode={ownerMode}
          />
          <ItemTable
            title="Pro gear"
            items={packet.sections.proGearItems}
            ownerMode={ownerMode}
          />
          <ItemTable
            title="High-value / sensitive"
            items={combinedItems(packet.sections)}
            ownerMode={ownerMode}
          />
          <ItemTable
            title="Claims evidence"
            items={packet.sections.claimsEvidenceItems}
            ownerMode={ownerMode}
          />
          <BoxTable boxes={packet.sections.boxes} />
        </div>
      )}
    </PrintablePacketLayout>
  );
}

function Note({ title, value }: { title: string; value?: string }) {
  return (
    <div className="border-t border-border pt-2">
      <p className="text-sm font-medium">{title}</p>
      <p className="mt-1 text-sm text-muted-foreground">
        {value?.trim() || "Not set"}
      </p>
    </div>
  );
}

function combinedItems({
  highValueItems,
  sensitiveItems,
}: PcsPacket["sections"]) {
  // Both lists contain fully classified rows in inventory order.
  const highValueIds = new Set(highValueItems.map((item) => item.itemId));
  return [
    ...highValueItems,
    ...sensitiveItems.filter((item) => !highValueIds.has(item.itemId)),
  ];
}

function ItemTable({
  title,
  items,
  ownerMode,
}: {
  title: string;
  items: PcsItem[];
  ownerMode: boolean;
}) {
  return (
    <PacketTable
      title={title}
      rows={items}
      rowKey={(item) => item.itemId}
      showItemCount
      emptyMessage="No items in this section."
      columns={[
        ["Item", (item) => item.name, "font-medium"],
        ["Room", (item) => item.room ?? "unset"],
        ["Qty", (item) => item.quantity],
        ["Condition", (item) => item.condition],
        ["Box", (item) => item.boxCodes.join(", ") || "unboxed"],
        [
          "Weight",
          (item) =>
            typeof item.estimatedWeightLb === "number"
              ? `${formatPacketNumber(item.estimatedWeightLb)} lb`
              : "missing",
        ],
        ["Flags", (item) => item.flags.join(", ") || "none"],
        ownerMode && [
          "Private",
          (item) => (
            <>
              {formatPcsCurrency(item.sensitive?.valueCents)}
              {item.sensitive?.serialNumber
                ? ` / SN ${item.sensitive.serialNumber}`
                : ""}
            </>
          ),
        ],
      ]}
    />
  );
}

function BoxTable({ boxes }: { boxes: PcsPacket["sections"]["boxes"] }) {
  return (
    <PacketTable
      title="Box/load summary"
      rows={boxes}
      rowKey={(box) => box.boxId}
      columns={[
        ["Code", (box) => box.code, "font-medium whitespace-nowrap"],
        ["Status", (box) => box.status],
        ["From", (box) => box.room ?? "unset"],
        ["To", (box) => box.destinationRoom ?? "unset"],
        [
          "Resource",
          (box) =>
            [box.assignedResource, box.assignedZone]
              .filter(Boolean)
              .join(" / ") || "unassigned",
        ],
        ["Items", (box) => box.itemCount],
        [
          "Weight",
          (box) =>
            typeof box.estimatedWeightLb === "number"
              ? `${formatPacketNumber(box.estimatedWeightLb)} lb`
              : "missing",
        ],
        ["Warnings", (box) => box.warnings.join(", ") || "none"],
      ]}
    />
  );
}

export function pcsPacketToCsv(packet: PcsPacket) {
  const header = [
    "section",
    "item",
    "room",
    "quantity",
    "condition",
    "box_codes",
    "weight_lb",
    "flags",
    "detail",
    "action",
  ];
  const rows = [
    ...packet.readinessChecklist.map((entry) => checklistRow(entry)),
    ...packet.sections.hhgItems.map((item) => rowFor("HHG", item)),
    ...packet.sections.ppmItems.map((item) => rowFor("PPM", item)),
    ...packet.sections.proGearItems.map((item) => rowFor("Pro gear", item)),
    ...packet.sections.highValueItems.map((item) => rowFor("High value", item)),
    ...packet.sections.claimsEvidenceItems.map((item) =>
      rowFor("Claims evidence", item),
    ),
  ];
  return packetCsv(header, rows, ["quantity", "weight_lb"]);
}

function rowFor(section: string, item: PcsItem) {
  return [
    section,
    item.name,
    item.room ?? "",
    item.quantity,
    item.condition,
    item.boxCodes.join("; "),
    item.estimatedWeightLb ?? "",
    item.flags.join("; "),
    "",
    "",
  ];
}

function checklistRow(entry: PcsPacket["readinessChecklist"][number]) {
  return [
    "PCS readiness",
    entry.label,
    "",
    "",
    entry.status,
    "",
    "",
    "",
    entry.detail,
    entry.action,
  ];
}
