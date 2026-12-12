/**
 * The Icon Pack v2 subset: the synced pack verifies, only the listed glyphs
 * ship, icons are decorative unless labelled, the home surfaces wear their
 * glyphs, and the guard really fails closed on a direct import of the pack.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MovingIcon } from "@/components/icons/MovingIcon";
import { GLYPHS, ICON_PACK_VERSION } from "@/components/icons/glyphs.generated";
import { MovingExamples } from "@/components/landing/moving-examples";
import { MovingRecordDiagram } from "@/components/landing/moving-record-diagram";
import { PACK_IMPORT, contrastReport, verifyReceipt } from "../../scripts/icon-pack.mjs";

const subset = JSON.parse(readFileSync("src/components/icons/subset.json", "utf8")) as { site: string; ids: string[] };
const iconsIn = (html: string) => [...html.matchAll(/<svg[^>]*class="awm-pack-icon[^"]*"[^>]*data-icon="([a-z0-9-]+)"/g)].map((match) => match[1]);

describe("Assist Icon Pack v2 subset", () => {
  it("check:icons passes: v2.0.0, checksums, subset ids, fresh output, contrast, no pack imports", () => {
    const run = spawnSync(process.execPath, ["scripts/icon-pack.mjs"], { encoding: "utf8" });
    expect(run.status, run.stderr || run.stdout).toBe(0);
    expect(run.stdout).toMatch(/^ok icon pack v2\.0\.0: 10 moving subset glyphs/m);
  });

  it("the synced copy matches its checksum record", () => {
    expect(verifyReceipt().problems).toEqual([]);
  });

  it("the generated subset holds exactly the listed glyphs", () => {
    expect(ICON_PACK_VERSION).toBe("2.0.0");
    expect(subset.site).toBe("moving");
    expect(Object.keys(GLYPHS)).toEqual(subset.ids);
  });

  it("flags static, dynamic and require imports of the full pack", () => {
    for (const source of [
      'import { PackIcon } from "@/components/iconPack";',
      'import "../iconPack/icons";',
      'const pack = await import("@/components/iconPack/icons");',
      'const pack = require("./iconPack");',
      'export { iconCatalog } from "@/components/iconPack/catalog";',
    ]) expect(PACK_IMPORT.test(source), source).toBe(true);
    expect(PACK_IMPORT.test('import { MovingIcon } from "@/components/icons/MovingIcon";')).toBe(false);
  });

  it("every icon tone reaches 3:1 on its surfaces in Light and Dark", () => {
    const { rows, problems } = contrastReport();
    expect(problems).toEqual([]);
    expect(rows.length).toBeGreaterThanOrEqual(28);
    for (const row of rows) expect(row.ratio).toBeGreaterThanOrEqual(3);
  });

  it("an icon is hidden from assistive technology unless it is labelled", () => {
    const plain = renderToStaticMarkup(createElement(MovingIcon, { id: "moving-box" }));
    expect(plain).toMatch(/aria-hidden="true"/);
    expect(plain).not.toMatch(/role="img"/);
    const labelled = renderToStaticMarkup(createElement(MovingIcon, { id: "moving-box", label: "Carton" }));
    expect(labelled).toMatch(/role="img"/);
    expect(labelled).toMatch(/<title>Carton<\/title>/);
    expect(labelled).not.toMatch(/aria-hidden/);
  });

  it("each part of the home record diagram wears its glyph beside its drawing", () => {
    const html = renderToStaticMarkup(createElement(MovingRecordDiagram));
    expect(iconsIn(html)).toEqual(["moving-room", "moving-inventory", "moving-box", "moving-truck", "photo-library", "share-action"]);
    expect(html.match(/class="moving-drawing /g)).toHaveLength(6);
  });

  it("sample records are typed by glyph and the copy buttons stay real buttons", () => {
    const html = renderToStaticMarkup(createElement(MovingExamples));
    expect(iconsIn(html)).toEqual(["moving-box", "moving-inventory", "moving-inventory", "moving-box", "moving-inventory", "moving-truck", "moving-truck"]);
    expect(html.match(/<button[^>]*type="button"/g)).toHaveLength(5);
    // The cards also render on /features, /faq, /ai and in the ideas dialog,
    // which do not load the home stylesheet: the row layout must travel with them.
    expect(html.match(/<li class="flex items-start gap-2"><svg[^>]*class="awm-pack-icon mt-\[3px\]"/g)).toHaveLength(7);
  });
});
