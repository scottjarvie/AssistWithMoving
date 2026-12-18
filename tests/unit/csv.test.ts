// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { csvCell, downloadCsv } from "@/lib/csv";
import { subManifestToCsv } from "@/components/printable-sub-manifest";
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
