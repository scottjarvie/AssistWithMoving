// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { evidenceImageSource } from "../../convex/lib/media/renderEvidence";
import { assertOriginalUploadFileShape, matchesNewEvidenceSignature } from "../../convex/lib/mediaStorage";

function invoicePdf() {
  const text = "BT /F1 16 Tf 20 180 Td (Moving quote) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 160 220] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
  ];
  let document = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = document.length;
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = document.length;
  document += `xref\n0 6\n0000000000 65535 f \n`;
  document += offsets.map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  document += `trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(document);
}

it("accepts and decodes HEIC originals, including HEIF declarations", async () => {
  // Same small HEVC sample used by Assist With Homes' media regression test.
  const bytes = readFileSync(new URL("../fixtures/media/heic-original.heic", import.meta.url));
  for (const mimeType of ["image/heic", "image/heif"]) {
    expect(assertOriginalUploadFileShape({ mimeType, sizeBytes: bytes.length }).mediaKind).toBe("image");
    const rendered = await evidenceImageSource(bytes, mimeType);
    expect(rendered.width).toBeGreaterThan(0);
    expect(rendered.height).toBeGreaterThan(0);
    const webp = await rendered.image.resize(200, 200).webp().toBuffer();
    expect(webp.toString("ascii", 8, 12)).toBe("WEBP");
  }
  expect(matchesNewEvidenceSignature(bytes, "application/pdf")).toBe(false);
});

it.each(["runtime defaults", "without Promise.withResolvers"])("renders a PDF cover and text (%s)", async (runtime) => {
  const nativeResolvers = Object.getOwnPropertyDescriptor(Promise, "withResolvers");
  const removeResolvers = runtime === "without Promise.withResolvers";
  if (removeResolvers) Reflect.deleteProperty(Promise, "withResolvers");
  try {
    const bytes = invoicePdf();
    const before = Buffer.from(bytes);
    const rendered = await evidenceImageSource(bytes, "application/pdf");
    expect(rendered.width).toBe(480);
    expect(rendered.height).toBe(660);
    expect(rendered.text).toBe("Moving quote");
    expect((await rendered.image.webp().toBuffer()).toString("ascii", 8, 12)).toBe("WEBP");
    expect(bytes.equals(before)).toBe(true);
    if (!removeResolvers && nativeResolvers) {
      expect(Object.getOwnPropertyDescriptor(Promise, "withResolvers")).toEqual(nativeResolvers);
    }
    await expect(evidenceImageSource(Buffer.from("invalid"), "application/pdf")).rejects.toThrow("declared type");
  } finally {
    if (nativeResolvers) Object.defineProperty(Promise, "withResolvers", nativeResolvers);
    else Reflect.deleteProperty(Promise, "withResolvers");
  }
});
