import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Design contract for Moving's foundations (globals.css) and the inner pages
// hill-climbed in the design campaign. Contrast math runs on the real OKLCH
// token values so a palette tweak that drops a control border or focus ring
// under WCAG 1.4.11 (3:1) or status text under 1.4.3 (4.5:1) fails here.

const root = path.resolve(__dirname, "../..");
const css = readFileSync(path.join(root, "src/app/globals.css"), "utf8");

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} block`).toBeGreaterThanOrEqual(0);
  const end = css.indexOf("}", start);
  const tokens: Record<string, string> = {};
  for (const match of css.slice(start, end).matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    tokens[match[1]] = match[2].trim();
  }
  return tokens;
}

function luminance(value: string): number {
  const match = value.match(/^oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
  if (!match) throw new Error(`Not an oklch token: ${value}`);
  const [l, c, hDeg] = match.slice(1).map(Number);
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  const r = clamp(4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_);
  const g = clamp(-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_);
  const bl = clamp(-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_);
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
}

function contrast(fg: string, bg: string): number {
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const themes = { light: block(":root"), dark: block(".dark") };

describe("globals.css design tokens", () => {
  for (const [name, t] of Object.entries(themes)) {
    describe(`${name} theme`, () => {
      it("keeps control edges at >= 3:1 against page, card and muted", () => {
        for (const surface of ["background", "card", "popover", "muted"]) {
          expect(contrast(t.edge, t[surface]), `edge on ${surface}`).toBeGreaterThanOrEqual(3);
        }
      });

      it("keeps the focus outline at >= 3:1 against page and card", () => {
        for (const surface of ["background", "card", "muted"]) {
          expect(contrast(t.focus, t[surface]), `focus on ${surface}`).toBeGreaterThanOrEqual(3);
        }
      });

      it("keeps status inks readable as text (>= 4.5:1)", () => {
        for (const status of ["status-ok", "status-info", "status-warn", "status-critical"]) {
          expect(contrast(t[status], t.card), `${status} on card`).toBeGreaterThanOrEqual(4.5);
        }
      });

      it("defines a semantic scrim", () => {
        expect(t.scrim).toMatch(/^oklch\(.+\/\s*\d+%\)$/);
      });
    });
  }

  it("falls back to the dark palette for system dark unless light is explicit", () => {
    expect(css).toMatch(
      /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\.light\):not\(\[data-theme="light"\]\)/,
    );
    const fallbackStart = css.indexOf(':root:not(.light):not([data-theme="light"]) {');
    const fallback = css.slice(fallbackStart, css.indexOf("}", fallbackStart));
    for (const [token, value] of Object.entries(themes.dark)) {
      expect(fallback, `--${token} in system-dark fallback`).toContain(`--${token}: ${value};`);
    }
  });

  it("ships an opaque 2px focus-visible outline on the focus token", () => {
    expect(css).toMatch(/:focus-visible \{\s*outline: 2px solid var\(--focus\);/);
  });

  it("uses no raw hex colours", () => {
    expect(css.replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});

const touched = [
  "src/components/public-share-viewer.tsx",
  "src/components/item-detail-sheet.tsx",
  "src/components/inventory-table.tsx",
  "src/components/movable-units-table.tsx",
  "src/components/packing-debt-dashboard.tsx",
  "src/components/ui/button.tsx",
  "src/components/ui/dialog.tsx",
  "src/components/ui/sheet.tsx",
  "src/components/ui/tabs.tsx",
];

describe("hill-climbed surfaces", () => {
  for (const file of touched) {
    const source = readFileSync(path.join(root, file), "utf8");
    it(`${file} avoids raw palette, hex colours, uppercase soup and transition-all`, () => {
      expect(source).not.toMatch(
        /\b(?:bg|text|border|ring|fill|stroke)-(?:red|green|blue|amber|yellow|emerald|sky|slate|gray|zinc|neutral|stone|orange|rose|teal|lime|indigo|violet|purple|pink|cyan|fuchsia)-\d{2,3}\b/,
      );
      expect(source).not.toMatch(/(?:color|background|border-color):\s*#[0-9a-fA-F]{3,8}\b/);
      expect(source).not.toMatch(/\buppercase\b/);
      expect(source).not.toMatch(/\btransition-all\b/);
      expect(source).not.toMatch(/\bbg-black\/\d+/);
    });
  }

  it("sheet and dialog overlays dim with the semantic scrim", () => {
    for (const file of ["src/components/ui/dialog.tsx", "src/components/ui/sheet.tsx"]) {
      expect(readFileSync(path.join(root, file), "utf8")).toContain("bg-scrim");
    }
  });

  it("sortable table headers expose native aria-sort", () => {
    const table = readFileSync(path.join(root, "src/components/ui/data-table.tsx"), "utf8");
    expect(table).toMatch(/aria-sort=\{/);
    expect(table).toContain('"ascending"');
    expect(table).toContain('"descending"');
  });

  it("shared packet titles are >= 34px bold", () => {
    const viewer = readFileSync(path.join(root, "src/components/public-share-viewer.tsx"), "utf8");
    const titles = [...viewer.matchAll(/<h1 className="([^"]+)"/g)].map((m) => m[1]);
    expect(titles.length).toBeGreaterThan(0);
    for (const title of titles) {
      expect(title).toContain("text-[2.125rem]");
      expect(title).toContain("font-bold");
    }
  });
});
