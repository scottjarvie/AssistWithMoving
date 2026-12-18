"use client";

import { downloadCsv, packetCsv } from "@/lib/csv";
import { PrintMovePicker, usePrintMove } from "./print-move";
import { useConvexAuth, useQuery } from "convex/react";
import { ShieldCheck } from "lucide-react";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  buildEmployerPacketPath,
  employerPacketFilename,
  formatEmployerCurrency,
  type EmployerPacketMode,
} from "@/lib/employer-packet";

import {
  PacketLoading,
  PacketMetric,
  PacketMoveOverview,
  PacketReadinessChecklist,
  PacketSignIn,
  PacketSummary,
  PacketTable,
  PrintablePacketLayout,
  formatPacketNumber,
} from "./printable-packet-presentation";

type EmployerPacket = NonNullable<
  ReturnType<typeof useQuery<typeof api.employerPackets.getForMove>>
>;

export function PrintableEmployerPacket({
  householdId: requestedHousehold,
  moveId: requestedMove,
  mode = "submission",
}: {
  householdId?: string;
  moveId?: string;
  mode?: EmployerPacketMode;
}) {
  const {
    householdId,
    moveId,
    loading: loadingMove,
  } = usePrintMove(requestedHousehold, requestedMove);
  const auth = useConvexAuth();
  const packet = useQuery(
    api.employerPackets.getForMove,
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
      trimPrintBottom
      title="Employer relocation packet"
      description="Print or download a clean relocation-benefit summary without full private household details."
      recipientLabel="Submission"
      recipientIcon={<ShieldCheck aria-hidden="true" />}
      recipientHref={buildEmployerPacketPath({ householdId, moveId })}
      ownerHref={buildEmployerPacketPath({
        householdId,
        moveId,
        mode: "owner",
      })}
      ownerMode={ownerMode}
      onDownload={
        packet
          ? () =>
              downloadCsv(
                employerPacketFilename(mode),
                employerPacketToCsv(packet),
              )
          : undefined
      }
    >
      {auth.isLoading ? (
        <PacketLoading />
      ) : !auth.isAuthenticated ? (
        <PacketSignIn description="Sign in before exporting an employer relocation packet for this move." />
      ) : !packet ? (
        <PacketLoading />
      ) : (
        <div className="packet-page space-y-5">
          <PacketSummary
            title="Assist With Moving Employer Relocation Packet"
            disclaimer={packet.disclaimer}
            audience={ownerMode ? "owner private" : "submission friendly"}
            ownerMode={ownerMode}
          >
            <PacketMetric label="Items" value={packet.summary.itemCount} />
            <PacketMetric label="Boxes" value={packet.summary.boxCount} />
            <PacketMetric
              label="Resources"
              value={packet.summary.resourceCount}
            />
            <PacketMetric
              label="Weight"
              value={`${formatPacketNumber(packet.summary.shipmentWeightLb)} lb`}
            />
            <PacketMetric
              label="Volume"
              value={`${formatPacketNumber(packet.summary.shipmentVolumeCuFt)} cu ft`}
            />
          </PacketSummary>

          <PacketMoveOverview move={packet.move} />

          <PacketReadinessChecklist
            title="Employer packet readiness"
            description="Use this as a relocation-benefit preparation checklist; verify requirements with the employer or relocation administrator."
            items={packet.readinessChecklist}
          />

          <TotalsSection
            title="Relocation categories"
            rows={packet.sections.categoryTotals}
            ownerMode={ownerMode}
          />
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

          <PacketTable
            title="Shipment/resource summary"
            rows={packet.sections.resourceSummaries}
            rowKey={(resource) => resource.resourceId}
            columns={[
              ["Resource", (resource) => resource.name, "font-medium"],
              ["Type", (resource) => resource.type],
              ["Boxes", (resource) => resource.boxCount],
              [
                "Weight",
                (resource) => (
                  <>{formatPacketNumber(resource.estimatedWeightLb)} lb</>
                ),
              ],
              [
                "Volume",
                (resource) => (
                  <>{formatPacketNumber(resource.estimatedVolumeCuFt)} cu ft</>
                ),
              ],
            ]}
          />

          <PacketTable
            title="Shipment items"
            rows={packet.sections.shipmentItems}
            rowKey={(item) => item.itemId}
            columns={[
              ["Item", (item) => item.name, "font-medium"],
              ["Room", (item) => item.room ?? "unset"],
              ["Qty", (item) => item.quantity],
              ["Disposition", (item) => item.disposition],
              ["Status", (item) => item.status],
              ["Boxes", (item) => item.boxCodes.join(", ") || "unboxed"],
              [
                "Weight",
                (item) =>
                  typeof item.estimatedWeightLb === "number"
                    ? `${formatPacketNumber(item.estimatedWeightLb)} lb`
                    : "missing",
              ],
              ownerMode && [
                "Private value",
                (item) => formatEmployerCurrency(item.private?.valueCents),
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
  rows: EmployerPacket["sections"]["categoryTotals"];
  ownerMode: boolean;
}) {
  return (
    <PacketTable
      title={title}
      rows={rows}
      rowKey={(row) => row.key}
      columns={[
        ["Category", (row) => row.label, "font-medium"],
        ["Items", (row) => row.itemCount],
        ["Quantity", (row) => row.quantity],
        [
          "Weight",
          (row) => <>{formatPacketNumber(row.estimatedWeightLb)} lb</>,
        ],
        [
          "Volume",
          (row) => <>{formatPacketNumber(row.estimatedVolumeCuFt)} cu ft</>,
        ],
        ownerMode && [
          "Private value",
          (row) => formatEmployerCurrency(row.valueCents),
        ],
      ]}
    />
  );
}

export function employerPacketToCsv(packet: EmployerPacket) {
  const header = [
    "section",
    "item",
    "room",
    "quantity",
    "disposition",
    "status",
    "box_codes",
    "weight_lb",
    "detail",
    "action",
  ];
  const rows = [
    ...packet.readinessChecklist.map((entry) => checklistRow(entry)),
    ...packet.sections.shipmentItems.map((item) => [
      "Shipment item",
      item.name,
      item.room ?? "",
      item.quantity,
      item.disposition,
      item.status,
      item.boxCodes.join("; "),
      item.estimatedWeightLb,
      "",
      "",
    ]),
  ];
  return packetCsv(header, rows, ["quantity", "weight_lb"]);
}

function checklistRow(entry: EmployerPacket["readinessChecklist"][number]) {
  return [
    "Employer readiness",
    entry.label,
    "",
    "",
    "",
    entry.status,
    "",
    "",
    entry.detail,
    entry.action,
  ];
}
