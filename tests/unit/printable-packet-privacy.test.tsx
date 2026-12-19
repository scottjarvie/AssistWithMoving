import { render, screen, within } from "@testing-library/react";
import { useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PrintableClaimPacket } from "@/components/printable-claim-packet";
import { PrintableEmployerPacket } from "@/components/printable-employer-packet";
import { PrintablePcsPacket } from "@/components/printable-pcs-packet";
import { PrintableSubManifest } from "@/components/printable-sub-manifest";

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useQuery: vi.fn(),
}));

vi.mock("@/components/move-workspace-context", () => ({
  useMoveWorkspace: () => ({
    selectedMove: { _id: "test-move", householdId: "test-household" },
  }),
}));

const packetBase = {
  disclaimer: "Test packet",
  move: { title: "Test move" },
  readinessChecklist: [],
};

const cases = [
  {
    name: "Claim",
    query: "claimPackets:getForMove",
    recipient: <PrintableClaimPacket mode="submission" />,
    owner: <PrintableClaimPacket mode="owner" />,
    packet: {
      ...packetBase,
      summary: {
        claimItemCount: 1,
        evidencePhotoCount: 1,
        warningCount: 0,
        highSeverityCount: 1,
        averageEvidenceScore: 90,
      },
      sections: {
        severityTotals: [],
        statusTotals: [],
        conditionTotals: [],
        claimItems: [
          {
            itemId: "claim-item",
            name: "Claim camera",
            status: "damaged",
            condition: "damaged",
            boxTrail: [],
            claim: {
              severity: "high",
              evidenceScore: 90,
              evidenceWarnings: [],
              relevanceReasons: ["Damage evidence"],
              valueCents: 41923,
              serialNumber: "CLAIM-PUBLIC-SERIAL",
            },
            photoEvidence: [
              {
                photoId: "claim-photo",
                photoType: "damage",
                caption: "Cracked lens",
                owner: { notes: "CLAIM-OWNER-PHOTO-NOTE" },
              },
            ],
          },
        ],
      },
    },
    publicCells: {
      "Claim evidence items": [
        "Claim camera",
        "CLAIM-PUBLIC-SERIAL",
        "$419.23",
      ],
      "Photo evidence metadata": ["Claim camera", "Cracked lens"],
    },
    ownerTable: "Photo evidence metadata",
    privateText: ["CLAIM-OWNER-PHOTO-NOTE"],
  },
  {
    name: "Employer",
    query: "employerPackets:getForMove",
    recipient: <PrintableEmployerPacket mode="submission" />,
    owner: <PrintableEmployerPacket mode="owner" />,
    packet: {
      ...packetBase,
      summary: {
        itemCount: 1,
        boxCount: 0,
        resourceCount: 0,
        shipmentWeightLb: 12,
        shipmentVolumeCuFt: 2,
      },
      sections: {
        categoryTotals: [],
        dispositionTotals: [],
        statusTotals: [],
        resourceSummaries: [],
        shipmentItems: [
          {
            itemId: "employer-item",
            name: "Relocation desk",
            room: "Study",
            quantity: 1,
            boxCodes: [],
            estimatedWeightLb: 12,
            private: { valueCents: 73519 },
          },
        ],
      },
    },
    publicCells: { "Shipment items": ["Relocation desk", "Study"] },
    ownerTable: "Shipment items",
    privateText: ["$735.19", "Private value"],
  },
  {
    name: "PCS",
    query: "pcsPackets:getForMove",
    recipient: <PrintablePcsPacket mode="submission" />,
    owner: <PrintablePcsPacket mode="owner" />,
    packet: {
      ...packetBase,
      summary: {
        itemCount: 1,
        boxCount: 0,
        totalEstimatedWeightLb: 8,
        hhgCount: 1,
      },
      sections: {
        hhgItems: [
          {
            itemId: "pcs-item",
            name: "HHG tool case",
            room: "Workshop",
            quantity: 1,
            boxCodes: [],
            flags: [],
            estimatedWeightLb: 8,
            sensitive: { serialNumber: "PCS-OWNER-SERIAL", valueCents: 84671 },
          },
        ],
        ppmItems: [],
        proGearItems: [],
        highValueItems: [],
        sensitiveItems: [],
        claimsEvidenceItems: [],
        boxes: [],
      },
    },
    publicCells: { "HHG inventory": ["HHG tool case", "Workshop"] },
    ownerTable: "HHG inventory",
    privateText: ["$846.71", "PCS-OWNER-SERIAL", "Private"],
  },
  {
    name: "Sub-manifest",
    query: "subManifests:getForMove",
    recipient: <PrintableSubManifest kind="storage" mode="recipient" />,
    owner: <PrintableSubManifest kind="storage" mode="owner" />,
    packet: {
      ...packetBase,
      title: "Storage manifest",
      summary: {
        itemCount: 1,
        quantity: 1,
        boxCount: 0,
        photoCount: 0,
        estimatedWeightLb: 5,
      },
      sections: {
        dispositionTotals: [],
        statusTotals: [],
        roomTotals: [],
        boxes: [],
        items: [
          {
            itemId: "manifest-item",
            name: "Storage lamp",
            listing: { description: "Brass table lamp" },
            quantity: 1,
            boxTrail: [],
            photoCount: 0,
            owner: {
              valueCents: 95731,
              serialNumber: "MANIFEST-OWNER-SERIAL",
              modelNumber: "MANIFEST-OWNER-MODEL",
              privateNotes: "MANIFEST-OWNER-NOTE",
            },
          },
        ],
      },
    },
    publicCells: { "Manifest items": ["Storage lamp", "Brass table lamp"] },
    ownerTable: "Manifest items",
    privateText: [
      "$957.31",
      "MANIFEST-OWNER-SERIAL",
      "MANIFEST-OWNER-MODEL",
      "MANIFEST-OWNER-NOTE",
      "Owner fields",
    ],
  },
];

describe.each(cases)(
  "$name packet privacy",
  ({
    query,
    packet,
    recipient,
    owner,
    publicCells,
    ownerTable,
    privateText,
  }) => {
    beforeEach(() => {
      // Give both audiences the same owner fields to exercise the UI guard.
      vi.mocked(useQuery).mockImplementation((...[reference, args]) =>
        args !== "skip" && getFunctionName(reference) === query
          ? packet
          : undefined,
      );
    });

    it("renders recipient rows without owner fields in the DOM", () => {
      const { container } = render(recipient);

      for (const [title, cells] of Object.entries(publicCells)) {
        const table = screen.getByRole("region", { name: `${title} table` });
        for (const text of cells)
          expect(within(table).getByText(text)).toBeVisible();
      }
      for (const text of privateText)
        expect(container.innerHTML).not.toContain(text);
    });

    it("renders owner fields in the owner table", () => {
      render(owner);

      const table = screen.getByRole("region", { name: `${ownerTable} table` });
      for (const text of privateText) expect(table).toHaveTextContent(text);
    });
  },
);

it.each(["owner", "submission"] as const)(
  "prints overlapping PCS classifications once in %s mode",
  (mode) => {
    const pcs = cases.find(({ name }) => name === "PCS")!.packet;
    if (!("hhgItems" in pcs.sections) || !pcs.sections.hhgItems)
      throw new Error("Missing PCS fixture");
    const row = (name: string, ...flags: string[]) => ({
      ...pcs.sections.hhgItems![0],
      itemId: name,
      name,
      flags,
    });
    const both = row("Safe", "High value", "Sensitive");
    vi.mocked(useQuery).mockImplementation((...[ref]) =>
      getFunctionName(ref) !== "pcsPackets:getForMove"
        ? undefined
        : {
            ...pcs,
            sections: {
              ...pcs.sections,
              highValueItems: [row("Piano", "High value"), both],
              sensitiveItems: [both, row("Files", "Sensitive")],
            },
          },
    );
    const errors = vi.spyOn(console, "error");
    try {
      render(<PrintablePcsPacket mode={mode} />);
      const region = screen.getByRole("region", {
        name: "High-value / sensitive table",
      });
      const rows = Array.from(region.querySelectorAll<HTMLTableRowElement>("tbody tr"));
      expect(rows.map((row) => row.cells[0].textContent)).toEqual([
        "Piano",
        "Safe",
        "Files",
      ]);
      expect(rows[1]).toHaveTextContent("High value, Sensitive");
      expect(region.closest("section")).toHaveTextContent("3 items");
      expect(region.textContent?.includes("PCS-OWNER-SERIAL")).toBe(
        mode === "owner",
      );
      expect(errors.mock.calls.flat().join(" ")).not.toMatch(/same key/i);
    } finally {
      errors.mockRestore();
    }
  },
);
