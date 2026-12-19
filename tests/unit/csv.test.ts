// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { csvCell, downloadCsv } from "@/lib/csv";
import { subManifestToCsv } from "@/components/printable-sub-manifest";
import { claimPacketToCsv } from "@/components/printable-claim-packet";
import { employerPacketToCsv } from "@/components/printable-employer-packet";
import { packetToCsv as loadPlanToCsv } from "@/components/printable-load-plan-packet";
import { moverPacketToCsv } from "@/components/printable-mover-packet";
import { pcsPacketToCsv } from "@/components/printable-pcs-packet";
import {
  documentationPacketToCsv,
  subManifestToCsv as publicSubManifestToCsv,
} from "@/components/public-share-viewer";
import { csvFromRows } from "../../convex/lib/exportRows";

it("preserves packet CSV escaping and line breaks", () => {
  expect(
    ["", "plain", "a,b", 'a"b', "a\nb", "a\rb"]
      .map((cell) => csvCell(cell, "text"))
      .join(","),
  ).toBe(',plain,"a,b","a""b","a\nb","a\rb"');
});

it("downloads the original bytes using the requested filename and revokes the URL", async () => {
  const bytes = 'Name\r\n"Café, chair"\r\n';
  const create = vi
    .spyOn(URL, "createObjectURL")
    .mockReturnValue("blob:csv-test");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("move packet.csv");
      expect(this.href).toBe("blob:csv-test");
    });
  try {
    downloadCsv("move packet.csv", bytes);
    const blob = create.mock.calls[0][0];
    if (!(blob instanceof Blob)) throw new Error("Expected a CSV Blob");
    expect(blob.type).toBe("text/csv;charset=utf-8");
    expect(await blob.text()).toBe(bytes);
    expect(click).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledWith("blob:csv-test");
    expect(revoke.mock.invocationCallOrder[0]).toBeGreaterThan(
      click.mock.invocationCallOrder[0],
    );
  } finally {
    vi.restoreAllMocks();
  }
});

it.each(["=1", "+1", "-42", "@name", "\tvalue", "\rvalue"])(
  "writes %j as literal text",
  (value) => {
    const literal = "'" + value;
    expect(csvCell(value, "text")).toBe(
      value.startsWith("\r") ? `"${literal}"` : literal,
    );
  },
);

it("escapes protected text and keeps signed numbers numeric", () => {
  expect(csvCell('="a,b"', "text")).toBe(`"'=""a,b"""`);
  expect(csvCell("-42", "number")).toBe("-42");
});

it("keeps the stored CSV read by AI clients literal", () => {
  expect(csvFromRows([["=1+2", "-42"]])).toBe("=1+2,-42");
});

it.each(["donation", "sellFree", "storage"])(
  "limits %s owner values to the owner download",
  (kind) => {
    const packet = {
      kind,
      sections: {
        items: [
          {
            name: "@chair",
            quantity: 1,
            disposition: kind,
            status: "ready",
            condition: "good",
            boxTrail: [],
            photoCount: 0,
            owner: { valueCents: -9876543 },
          },
        ],
      },
    } as unknown as Parameters<typeof subManifestToCsv>[0];
    const row = `'@chair,,1,${kind},ready,good,,0,,`;
    expect(subManifestToCsv(packet, "recipient").split("\n")[1]).toBe(row);
    expect(subManifestToCsv(packet, "owner").split("\n")[1]).toBe(
      row + "-9876543",
    );
  },
);

// Deliberately use signed numbers and formula-like text to expose column mixups.
const item = {
  name: '=HYPERLINK("http://x","y")',
  room: "@room",
  destinationRoom: "=to",
  quantity: -2,
  disposition: "=ship",
  status: "@ready",
  condition: "=good",
  boxTrail: [{ code: "@box" }],
  boxCodes: ["@box"],
  photoCount: -3,
  photoEvidence: [],
  estimatedWeightLb: -4,
  estimatedVolumeCuFt: -5,
  flags: ["=flag"],
  claim: {
    severity: "@high",
    valueCents: -600,
    replacementValueCents: -700,
    serialNumber: "=serial",
    modelNumber: "@model",
    evidenceScore: -8,
    evidenceWarnings: ["=warning"],
  },
};
const guardedName = `"'=HYPERLINK(""http://x"",""y"")"`;

it("guards public sub-manifest text and preserves signed numbers", () => {
  const packet = {
    sections: { items: [item] },
  } as unknown as Parameters<typeof publicSubManifestToCsv>[0];
  expect(publicSubManifestToCsv(packet).split("\n")[1]).toBe(
    `${guardedName},'@room,-2,'=ship,'@ready,'=good,'@box,-3,-4`,
  );
});

it("guards employer shipment text and preserves signed numbers", () => {
  const packet = {
    readinessChecklist: [],
    sections: { shipmentItems: [item] },
  } as unknown as Parameters<typeof employerPacketToCsv>[0];
  expect(employerPacketToCsv(packet).split("\n")[1]).toBe(
    `Shipment item,${guardedName},'@room,-2,'=ship,'@ready,'@box,-4,,`,
  );
});

it("guards public documentation text and preserves formatted amounts", () => {
  const packet = {
    sections: { items: [item] },
  } as unknown as Parameters<typeof documentationPacketToCsv>[0];
  expect(documentationPacketToCsv(packet).split("\n")[1]).toBe(
    `${guardedName},'@room,'=to,-2,'=ship,'@ready,'=good,'@box,-3,-4,-5,'=flag,-$6.00,-$7.00,'=serial,'@model,-8,'=warning`,
  );
});

it("guards claim identifiers and preserves signed cents and scores", () => {
  const packet = {
    sections: { claimItems: [item] },
  } as unknown as Parameters<typeof claimPacketToCsv>[0];
  expect(claimPacketToCsv(packet).split("\n")[1]).toBe(
    `${guardedName},'@room,'@ready,'=good,'@high,-600,-700,'=serial,'@model,0,-8,'=warning,'@box`,
  );
});

it("guards PCS shipment and readiness text", () => {
  const packet = {
    readinessChecklist: [
      { label: "=check", status: "@open", detail: "=detail", action: "@act" },
    ],
    sections: {
      hhgItems: [item],
      ppmItems: [],
      proGearItems: [],
      highValueItems: [],
      claimsEvidenceItems: [],
    },
  } as unknown as Parameters<typeof pcsPacketToCsv>[0];
  expect(pcsPacketToCsv(packet).split("\n").slice(1)).toEqual([
    "PCS readiness,'=check,,,'@open,,,,'=detail,'@act",
    `HHG,${guardedName},'@room,-2,'=good,'@box,-4,'=flag,,`,
  ]);
});

const box = {
  code: "@box",
  status: "=packed",
  room: "@room",
  destinationRoom: "=to",
  assignedResource: "=truck",
  assignedZone: "@zone",
  itemCount: -2,
  weightSummary: { valueLb: -4 },
  weightSourceLabel: "@scale",
  volumeCuFt: -5,
  flags: ["=flag"],
  warnings: ["@warning"],
  contents: [{ name: "=chair", quantity: 1 }],
};

it("guards mover box text and contents while preserving item counts", () => {
  const packet = {
    visibility: { contentsShown: true },
  } as Parameters<typeof moverPacketToCsv>[0];
  const boxes = [box] as unknown as Parameters<typeof moverPacketToCsv>[1];
  expect(moverPacketToCsv(packet, boxes, []).split("\n")[1]).toBe(
    "Box,'@box,'=packed,'@room,'=to,'=truck / @zone,-2,'=flag,'@warning,,,'=chair x1",
  );
});

it("quotes every load plan cell and guards only text", () => {
  const packet = {
    resources: [
      { name: "=truck", zones: [{ zoneId: "1", name: "@zone", boxes: [box] }] },
    ],
    unassigned: [],
  } as unknown as Parameters<typeof loadPlanToCsv>[0];
  expect(loadPlanToCsv(packet, false, new Map()).split("\n")[1]).toBe(
    `"'=truck","'@zone","'@box","'=packed","'@room","'=to","-2","-4","'@scale","-5","'=flag","'=chair x1"`,
  );
});
