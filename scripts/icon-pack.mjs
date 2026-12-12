#!/usr/bin/env node
/**
 * @fileoverview Verify the synced Assist Icon Pack and build Moving's lean subset.
 *
 * `src/components/iconPack/` is an exact copy of Assist With Life's pack,
 * written by Life's `scripts/sync-icon-pack.mjs <moving>/src`. Its glyphs live
 * in object literals that hold all 380 drawings, so importing `PackIcon`
 * anywhere would ship every glyph to that page. Moving never imports the pack
 * at runtime. This script reads it at build time and writes only the glyphs
 * Moving uses to `src/components/icons/glyphs.generated.tsx`.
 *
 *   npm run check:icons   verify, write nothing (part of `npm run check` and Required CI)
 *   npm run icons:build   rewrite the generated subset after changing
 *                         `src/components/icons/subset.json` or syncing a pack
 *
 * The check fails closed when:
 *   - the synced copy is not v2.0.0, a file differs from its SHA-256 record,
 *     or the folder holds a file the record does not name (foreign file)
 *   - a subset id is unknown, not crafted, duplicated or belongs to another site
 *   - app code names a pack icon id the subset does not hold, or another site's id
 *   - the generated file is stale
 *   - any code under src/ or shared/ imports `iconPack` (static, dynamic or require)
 *   - an icon tone falls below 3:1 against a surface it sits on, in Light or Dark
 *
 * Pattern: the fleet adoption (Plants #415, Finances #452); see
 * docs/design/icon-pack-adoption.md.
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "src");
const SCANNED = [SRC, path.join(ROOT, "shared")];
const PACK = path.join(SRC, "components/iconPack");
const ICONS = path.join(SRC, "components/icons");
const SUBSET = path.join(ICONS, "subset.json");
const OUT = path.join(ICONS, "glyphs.generated.tsx");
const ICON_CSS = path.join(ICONS, "icon-pack.css");
const GLOBALS = path.join(SRC, "app/globals.css");
const RECEIPT = "icon-pack-sync.json";
const EXPECTED = { kit: "assist-icon-pack", version: "2.0.0" };
const MIN_CONTRAST = 3;
const ROLES = {
  "var(--icon-ink, currentColor)": "ink",
  "var(--icon-accent, currentColor)": "accent",
  "var(--icon-fill-soft, transparent)": "soft",
};

const read = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const rel = (file) => path.relative(ROOT, file);

/* ------------------------------------------------------- synced pack copy */

/** The checksum record must name every file, and every file must match it. */
export function verifyReceipt() {
  const problems = [];
  let receipt;
  try {
    receipt = JSON.parse(read(path.join(PACK, RECEIPT)));
  } catch (error) {
    return { receipt: { version: "?", sha256: {} }, problems: [`${RECEIPT} is missing or unreadable: ${error.message}`] };
  }
  if (receipt.kit !== EXPECTED.kit) problems.push(`receipt kit is ${receipt.kit}, expected ${EXPECTED.kit}`);
  if (receipt.version !== EXPECTED.version) problems.push(`receipt version is ${receipt.version}, expected ${EXPECTED.version}`);
  const entries = readdirSync(PACK, { withFileTypes: true }).filter((entry) => entry.name !== RECEIPT);
  for (const entry of entries) {
    if (!entry.isFile()) problems.push(`${entry.name} is not a regular file (foreign entry)`);
    else if (!receipt.sha256?.[entry.name]) problems.push(`${entry.name} is not in the checksum record (foreign file)`);
  }
  const names = entries.map((entry) => entry.name);
  for (const [name, hash] of Object.entries(receipt.sha256 ?? {})) {
    if (!names.includes(name)) problems.push(`${name} is in the checksum record but missing`);
    else if (sha256(read(path.join(PACK, name))) !== hash) problems.push(`${name} differs from its SHA-256 record`);
  }
  try {
    const catalogVersion = JSON.parse(read(path.join(PACK, "catalog.json"))).version;
    if (catalogVersion !== EXPECTED.version) problems.push(`catalog.json says ${catalogVersion}, expected ${EXPECTED.version}`);
  } catch {
    problems.push("catalog.json is missing or unreadable");
  }
  return { receipt, problems };
}

/** Transpile the TSX pack to plain modules under node_modules/.cache and import it. */
export async function loadPack() {
  const cache = path.join(ROOT, "node_modules/.cache/awm-icon-pack");
  rmSync(cache, { recursive: true, force: true });
  mkdirSync(cache, { recursive: true });
  for (const name of readdirSync(PACK)) {
    const source = read(path.join(PACK, name));
    if (name.endsWith(".json")) {
      writeFileSync(path.join(cache, name), source);
      continue;
    }
    if (!/\.tsx?$/.test(name)) continue;
    const { outputText } = ts.transpileModule(source, {
      fileName: name,
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    });
    const js = outputText
      .replace(/from "(\.\/[^"]+)\.json"/g, 'from "$1.json" with { type: "json" }')
      .replace(/from "(\.\/[^".]+)"/g, 'from "$1.mjs"');
    writeFileSync(path.join(cache, name.replace(/\.tsx?$/, ".mjs")), js);
  }
  const url = (name) => pathToFileURL(path.join(cache, name)).href;
  const [catalog, icons] = await Promise.all([import(url("catalog.mjs")), import(url("icons.mjs"))]);
  return { iconCatalog: catalog.iconCatalog, iconSlots: catalog.iconSlots, starterGlyph: icons.starterGlyph };
}

/* ------------------------------------------------- React element → JSX text */

const FRAGMENT = Symbol.for("react.fragment");

function attribute(name, value) {
  if (typeof value === "string" && ROLES[value]) return `${name}={${ROLES[value]}}`;
  if (typeof value === "string" && !/["{}]/.test(value)) return `${name}="${value}"`;
  if (typeof value === "string" || typeof value === "number") return `${name}={${JSON.stringify(value)}}`;
  throw new Error(`Unsupported glyph attribute ${name}: ${typeof value}`);
}

function children(node) {
  if (node === null || node === undefined || node === false) return [];
  return Array.isArray(node) ? node.flatMap(children) : [node];
}

function jsx(node, depth) {
  const pad = "  ".repeat(depth);
  if (typeof node === "string") throw new Error("Unexpected text inside a glyph");
  const { children: kids, ...props } = node.props ?? {};
  const inner = children(kids);
  if (node.type === FRAGMENT) return `<>\n${inner.map((kid) => jsx(kid, depth + 1)).join("\n")}\n${"  ".repeat(depth)}</>`;
  if (typeof node.type !== "string") throw new Error("Glyphs must be plain SVG elements");
  const attrs = Object.entries(props).map(([name, value]) => attribute(name, value)).join(" ");
  const open = `${pad}<${node.type}${attrs ? ` ${attrs}` : ""}`;
  if (!inner.length) return `${open} />`;
  return `${open}>\n${inner.map((kid) => jsx(kid, depth + 1)).join("\n")}\n${pad}</${node.type}>`;
}

/* ------------------------------------------------------------------- build */

export function render(pack, receipt, subset) {
  const site = pack.iconCatalog.sites.find((entry) => entry.id === subset.site);
  const bySlot = new Map(pack.iconSlots.map((slot) => [slot.id, slot]));
  const problems = [];
  const entries = [];
  const strokes = [];
  if (!site) problems.push(`subset.json names site ${subset.site}, which the v${receipt.version} catalog does not list`);
  const seen = new Set();
  for (const id of subset.ids) {
    if (seen.has(id)) { problems.push(`subset.json lists ${id} twice`); continue; }
    seen.add(id);
    const slot = bySlot.get(id);
    if (!slot) { problems.push(`${id} is not in the v${receipt.version} catalog`); continue; }
    if (slot.status !== "crafted") problems.push(`${id} is ${slot.status}, not crafted`);
    if (slot.siteId !== null && slot.siteId !== subset.site) problems.push(`${id} belongs to the ${slot.siteId} pack`);
    const glyph = pack.starterGlyph(id);
    if (!glyph) { problems.push(`${id} has no glyph`); continue; }
    entries.push(`  ${JSON.stringify(id)}: ${jsx(glyph, 1)},`);
    const width = site?.overrides?.[id]?.strokeWidth;
    if (width !== undefined) strokes.push(`  ${JSON.stringify(id)}: ${width},`);
  }
  const text = `/*
 * GENERATED by \`npm run icons:build\` from src/components/iconPack v${receipt.version}. Do not edit.
 * Only the glyphs listed in ./subset.json ship; see docs/design/icon-pack-adoption.md.
 */
import type { ReactNode } from "react";

${roleConstants(entries)}
export const ICON_PACK_VERSION = ${JSON.stringify(receipt.version)};

export const GLYPHS = {
${entries.join("\n")}
} satisfies Record<string, ReactNode>;

export type MovingIconId = keyof typeof GLYPHS;

/** Per-glyph stroke tweaks from the ${subset.site} site registry. */
export const STROKE_OVERRIDES: Partial<Record<MovingIconId, number>> = {
${strokes.join("\n")}
};
`.replace("{\n\n}", "{}");
  return { text, problems };
}

/** Declare only the colour roles the subset's glyphs paint with, so lint stays quiet. */
function roleConstants(entries) {
  const body = entries.join("\n");
  return Object.entries(ROLES)
    .filter(([, name]) => new RegExp(`=\\{${name}\\}`).test(body))
    .map(([value, name]) => `const ${name} = ${JSON.stringify(value)};\n`)
    .join("");
}

/* ------------------------------------------------------------- app source */

/** Every source file under src/ and shared/, except the synced pack itself. */
function sourceFiles() {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (file !== PACK && entry.name !== "node_modules") walk(file);
      } else if (/\.(ts|tsx|mts|cts|mjs|cjs|js|jsx)$/.test(entry.name)) {
        files.push(file);
      }
    }
  };
  for (const dir of SCANNED) walk(dir);
  return files;
}

/** Static, dynamic or require: any way of reaching the pack ships all 380 glyphs. */
export const PACK_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)["'`][^"'`]*iconPack(?:\/[^"'`]*)?["'`]/m;

function directImports(files) {
  return files.filter((file) => PACK_IMPORT.test(read(file))).map(rel);
}

/**
 * Icon ids named in app code must be in the subset. `MovingIcon`'s `id` is
 * typed to the subset, which catches most mistakes; this also catches ids kept
 * in plain data (`icon: "moving-…"`) and any other site's pack prefix.
 */
function unknownIds(files, pack, subset) {
  const known = new Set(subset.ids);
  const slotIds = new Set(pack.iconSlots.map((slot) => slot.id));
  const prefixes = pack.iconCatalog.sites.map((entry) => entry.id);
  const problems = [];
  const literal = new RegExp(`["'\`]((?:${prefixes.map((id) => id.replace(/-/g, "\\-")).join("|")})-[a-z0-9-]+)["'\`]`, "g");
  for (const file of files) {
    if (file === OUT) continue;
    const text = read(file);
    for (const match of text.matchAll(/<MovingIcon\b[^>]*?\bid=(?:"|\{\s*["'`])([a-z0-9-]+)/g)) {
      if (!known.has(match[1])) problems.push(`${rel(file)} renders MovingIcon ${match[1]}, which subset.json does not hold`);
    }
    for (const match of text.matchAll(literal)) {
      const id = match[1];
      if (!slotIds.has(id)) continue; // ordinary text that shares a prefix
      if (!known.has(id)) problems.push(`${rel(file)} names icon ${id}, which subset.json does not hold`);
    }
  }
  return problems;
}

/* --------------------------------------------------------------- contrast */

/** sRGB relative luminance of `oklch(L C h)` or `#rrggbb`. */
export function luminance(color) {
  const value = color.trim();
  let rgb;
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  const oklch = value.match(/^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*\)$/i);
  if (hex) {
    rgb = [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  } else if (oklch) {
    const L = Number(oklch[1]) / (oklch[2] ? 100 : 1);
    const C = Number(oklch[3]);
    const h = (Number(oklch[4]) * Math.PI) / 180;
    const a = C * Math.cos(h);
    const b = C * Math.sin(h);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    rgb = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ].map((c) => Math.min(1, Math.max(0, c)));
  } else {
    throw new Error(`Cannot measure colour ${value}; use oklch(L C h) or #rrggbb`);
  }
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** Declarations of every top-level block whose selector is exactly `selector`. */
function declarations(css, selector) {
  const out = {};
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const block of css.matchAll(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`, "g"))) {
    for (const decl of block[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[decl[1]] = decl[2].trim();
  }
  return out;
}

/**
 * Ink and accent must reach 3:1 against every surface an icon sits on, and
 * against the soft wash painted behind them, in Light and Dark. The Connect
 * band keeps its own fixed green in both themes, with its own tones.
 */
export function contrastReport() {
  const globals = read(GLOBALS);
  const icons = read(ICON_CSS);
  const theme = {
    light: { ...declarations(globals, ":root"), ...declarations(icons, ":root") },
    dark: { ...declarations(globals, ":root"), ...declarations(globals, ".dark"), ...declarations(icons, ":root"), ...declarations(icons, ".dark") },
  };
  const connect = declarations(icons, ".moving-connect");
  const pairs = [];
  for (const [name, tokens] of Object.entries(theme)) {
    const surfaces = ["--background", "--card", "--secondary", "--muted", "--icon-pack-soft"];
    for (const tone of ["--icon-pack-ink", "--icon-pack-accent"]) {
      for (const surface of surfaces) pairs.push({ theme: name, tone, surface, fg: tokens[tone], bg: tokens[surface] });
    }
  }
  for (const name of ["light", "dark"]) {
    for (const tone of ["--icon-pack-ink", "--icon-pack-accent"]) {
      for (const surface of ["--connect-surface", "--icon-pack-soft"]) {
        pairs.push({ theme: `${name} connect band`, tone, surface, fg: connect[tone], bg: connect[surface] });
      }
    }
  }
  const problems = [];
  const rows = pairs.map((pair) => {
    if (!pair.fg || !pair.bg) {
      problems.push(`${pair.theme}: ${pair.tone} or ${pair.surface} is not declared`);
      return { ...pair, ratio: 0 };
    }
    const ratio = contrast(pair.fg, pair.bg);
    if (ratio < MIN_CONTRAST) problems.push(`${pair.theme}: ${pair.tone} on ${pair.surface} is ${ratio.toFixed(2)}:1, below ${MIN_CONTRAST}:1`);
    return { ...pair, ratio };
  });
  return { rows, problems };
}

/* -------------------------------------------------------------------- main */

async function main() {
  const write = process.argv.includes("--write");
  const { receipt, problems } = verifyReceipt();
  const subset = JSON.parse(read(SUBSET));
  let built = { text: null, problems: [] };
  if (!problems.length) {
    const pack = await loadPack();
    built = render(pack, receipt, subset);
    problems.push(...built.problems);
    const files = sourceFiles();
    for (const file of directImports(files)) problems.push(`${file} imports the full pack; use src/components/icons/MovingIcon instead`);
    problems.push(...unknownIds(files, pack, subset));
  }
  const tones = contrastReport();
  problems.push(...tones.problems);
  if (problems.length) {
    console.error(`Icon pack check failed:\n${problems.map((line) => `  - ${line}`).join("\n")}`);
    process.exitCode = 1;
    return;
  }
  let current = null;
  try { current = read(OUT); } catch { /* first build */ }
  if (current !== built.text) {
    if (!write) {
      console.error(`${rel(OUT)} is stale. Run \`npm run icons:build\`.`);
      process.exitCode = 1;
      return;
    }
    writeFileSync(OUT, built.text);
    console.log(`wrote ${rel(OUT)}`);
  }
  const weakest = tones.rows.reduce((low, row) => (row.ratio < low.ratio ? row : low));
  console.log(`ok icon pack v${receipt.version}: ${subset.ids.length} ${subset.site} subset glyphs, checksums match, lowest tone contrast ${weakest.ratio.toFixed(2)}:1 (${weakest.theme} ${weakest.tone} on ${weakest.surface})`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
