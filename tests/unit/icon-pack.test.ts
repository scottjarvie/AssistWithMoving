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
import { MovingPromptLadder } from "@/components/landing/moving-prompt-ladder";
import { movingPrompts } from "@/components/landing/moving-prompts";
import { MovingRecordDiagram } from "@/components/landing/moving-record-diagram";
import { PACK_IMPORT, contrastReport, verifyReceipt } from "../../scripts/icon-pack.mjs";

const subset = JSON.parse(readFileSync("src/components/icons/subset.json", "utf8")) as { site: string; ids: string[] };
const iconsIn = (html: string) => [...html.matchAll(/<svg[^>]*class="awm-pack-icon[^"]*"[^>]*data-icon="([a-z0-9-]+)"/g)].map((match) => match[1]);

describe("Assist Icon Pack v2 subset", () => {
  it("check:icons passes: v2.0.0, checksums, subset ids, fresh output, contrast, no pack imports", () => {
    const run = spawnSync(process.execPath, ["scripts/icon-pack.mjs"], { encoding: "utf8" });
    expect(run.status, run.stderr || run.stdout).toBe(0);
    expect(run.stdout).toMatch(/^ok icon pack v2\.0\.0: 9 moving subset glyphs/m);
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

  it("every prompt on the ladder wears its record glyph and has a named copy button", () => {
    const html = renderToStaticMarkup(createElement(MovingPromptLadder, { prompts: movingPrompts, label: "Ideas" }));
    expect(iconsIn(html)).toEqual(movingPrompts.map((prompt) => prompt.icon));
    expect(html.match(/<button[^>]*aria-label="Copy prompt: /g)).toHaveLength(movingPrompts.length);
    // Law 42: every row opens with a short bold title, its pips inline after it
    // (wrapped in a hover hint that says what the depth means).
    for (const { title } of movingPrompts) expect(html).toMatch(new RegExp(`<strong>${title}</strong><span title="[^"]+"><span class="awk-pips"`));
    // Law 30: the prompts climb, and the cue is wordless but announced.
    const levels = movingPrompts.map((prompt) => prompt.level);
    expect(levels).toEqual([...levels].sort());
    expect(html).toContain('aria-label="Depth 3 of 3"');
  });
});
