"use client";

import { downloadCsv, packetCsv } from "@/lib/csv";
import { PrintMovePicker, usePrintMove } from "./print-move";
import { useQuery } from "convex/react";
import { ShieldAlert } from "lucide-react";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Badge } from "@/components/ui/badge";
import {
  buildClaimPacketPath,
  claimPacketFilename,
  formatClaimCurrency,
  formatClaimTimestamp,
  type ClaimPacketMode,
} from "@/lib/claim-packet";

import {
  PacketInfo,
  PacketLoading,
  PacketMetric,
  PacketMoveOverview,
  PacketSummary,
  PacketTable,
  PrintablePacketLayout,
} from "./printable-packet-presentation";

type ClaimPacket = NonNullable<
  ReturnType<typeof useQuery<typeof api.claimPackets.getForMove>>
>;

export function PrintableClaimPacket({
  householdId: requestedHousehold,
  moveId: requestedMove,
  mode = "submission",
}: {
  householdId?: string;
  moveId?: string;
  mode?: ClaimPacketMode;
}) {
  const {
    householdId,
    moveId,
    loading: loadingMove,
  } = usePrintMove(requestedHousehold, requestedMove);
  const packet = useQuery(
    api.claimPackets.getForMove,
    householdId && moveId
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
      title="Insurance and claims packet"
      description="Build a focused evidence packet for damaged, missing, high-value, or review-needed items."
      recipientLabel="Submission"
      recipientIcon={<ShieldAlert aria-hidden="true" />}
      recipientHref={buildClaimPacketPath({ householdId, moveId })}
      ownerHref={buildClaimPacketPath({ householdId, moveId, mode: "owner" })}
      ownerMode={ownerMode}
      onDownload={
        packet
          ? () =>
              downloadCsv(claimPacketFilename(mode), claimPacketToCsv(packet))
          : undefined
      }
    >
      {!packet ? (
        <PacketLoading />
      ) : (
        <div className="packet-page space-y-5">
          <PacketSummary
            title="Assist With Moving Insurance and Claims Packet"
            disclaimer={packet.disclaimer}
            audience={ownerMode ? "owner audit" : "claim submission"}
            ownerMode={ownerMode}
          >
            <PacketMetric
              label="Claim items"
              value={packet.summary.claimItemCount}
            />
            <PacketMetric
              label="Photos"
              value={packet.summary.evidencePhotoCount}
            />
            <PacketMetric
              label="Warnings"
              value={packet.summary.warningCount}
            />
            <PacketMetric
              label="High severity"
              value={packet.summary.highSeverityCount}
            />
            <PacketMetric
              label="Avg score"
              value={`${packet.summary.averageEvidenceScore}/100`}
            />
          </PacketSummary>

          <PacketMoveOverview move={packet.move}>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <PacketInfo
                label="Declared value"
                value={formatClaimCurrency(packet.summary.totalValueCents)}
              />
              <PacketInfo
                label="Replacement value"
                value={formatClaimCurrency(
                  packet.summary.totalReplacementValueCents,
                )}
              />
            </div>
          </PacketMoveOverview>

          <TotalsSection
            title="Severity summary"
            rows={packet.sections.severityTotals}
          />
          <TotalsSection
            title="Status summary"
            rows={packet.sections.statusTotals}
          />
          <TotalsSection
            title="Condition summary"
            rows={packet.sections.conditionTotals}
          />

          <PacketTable
            title="Claim evidence items"
            rows={packet.sections.claimItems}
            rowKey={(item) => item.itemId}
            alignTop
            columns={[
              [
                "Item",
                (item) => (
                  <>
                    <p className="font-medium">{item.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {[item.room, item.category].filter(Boolean).join(" / ") ||
                        "Uncategorized"}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {item.claim.relevanceReasons.join(", ")}
                    </p>
                  </>
                ),
              ],
              ["Status", (item) => item.status],
              ["Condition", (item) => item.condition],
              [
                "Severity",
                (item) => (
                  <Badge variant={severityVariant(item.claim.severity)}>
                    {item.claim.severity}
                  </Badge>
                ),
              ],
              [
                "Value",
                (item) => (
                  <>
                    <p>{formatClaimCurrency(item.claim.valueCents)}</p>
                    <p className="text-xs text-muted-foreground">
                      repl.{" "}
                      {formatClaimCurrency(item.claim.replacementValueCents)}
                    </p>
                  </>
                ),
              ],
              [
                "Serial/model",
                (item) =>
                  [item.claim.serialNumber, item.claim.modelNumber]
                    .filter(Boolean)
                    .join(" / ") || "Not documented",
              ],
              [
                "Evidence",
                (item) => (
                  <>
                    <p>{item.photoEvidence.length} photos</p>
                    <p className="text-xs text-muted-foreground">
                      score {item.claim.evidenceScore}/100
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {item.boxTrail.map((box) => box.code).join(", ") ||
                        "unboxed"}
                    </p>
                  </>
                ),
              ],
              [
                "Warnings",
                (item) =>
                  item.claim.evidenceWarnings.length ? (
                    <ul className="list-inside list-disc space-y-1">
                      {item.claim.evidenceWarnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  ) : (
                    "No packet warnings"
                  ),
              ],
            ]}
          />

          <PacketTable
            title="Photo evidence metadata"
            rows={packet.sections.claimItems.flatMap((item) =>
              item.photoEvidence.map((photo) => ({
                itemName: item.name,
                photo,
              })),
            )}
            rowKey={({ photo }) => photo.photoId}
            columns={[
              ["Item", ({ itemName }) => itemName, "font-medium"],
              ["Type", ({ photo }) => photo.photoType],
              ["Verification", ({ photo }) => photo.verificationStatus],
              [
                "Captured",
                ({ photo }) => formatClaimTimestamp(photo.capturedAt),
              ],
              [
                "Uploaded",
                ({ photo }) => formatClaimTimestamp(photo.uploadedAt),
              ],
              [
                "Caption",
                ({ photo }) => (
                  <>
                    {photo.caption ?? "No caption"}
                    {ownerMode && photo.owner?.notes ? (
                      <span className="block text-xs text-muted-foreground">
                        Owner note: {photo.owner.notes}
                      </span>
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
}: {
  title: string;
  rows: ClaimPacket["sections"]["severityTotals"];
}) {
  return (
    <PacketTable
      title={title}
      rows={rows}
      rowKey={(row) => row.key}
      columns={[
        ["Bucket", (row) => row.label, "font-medium"],
        ["Items", (row) => row.itemCount],
        ["Declared value", (row) => formatClaimCurrency(row.valueCents)],
        [
          "Replacement value",
          (row) => formatClaimCurrency(row.replacementValueCents),
        ],
      ]}
    />
  );
}

function severityVariant(severity: string) {
  return severity === "high"
    ? "destructive"
    : severity === "medium"
      ? "secondary"
      : "outline";
}

export function claimPacketToCsv(packet: ClaimPacket) {
  const header = [
    "item",
    "room",
    "status",
    "condition",
    "severity",
    "value",
    "replacement_value",
    "serial_number",
    "model_number",
    "photo_count",
    "evidence_score",
    "warnings",
    "box_codes",
  ];
  const rows = packet.sections.claimItems.map((item) => [
    item.name,
    item.room ?? "",
    item.status,
    item.condition,
    item.claim.severity,
    item.claim.valueCents ?? "",
    item.claim.replacementValueCents ?? "",
    item.claim.serialNumber ?? "",
    item.claim.modelNumber ?? "",
    item.photoEvidence.length,
    item.claim.evidenceScore,
    item.claim.evidenceWarnings.join("; "),
    item.boxTrail.map((box) => box.code).join("; "),
  ]);
  return packetCsv(header, rows, [
    "value",
    "replacement_value",
    "photo_count",
    "evidence_score",
  ]);
}
