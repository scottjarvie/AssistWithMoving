import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// The load planner's default view (Movable units) must not statically pull in
// the bulk / assistant-assisted rough-unit intake, or the Board tab's capacity
// and zone views. Those load through literal next/dynamic imports so the
// load-plan route's initial JS stays small.

const repoRoot = path.resolve(__dirname, "../..");
const srcRoot = path.join(repoRoot, "src");
const shellPath = path.join(srcRoot, "components/load-planner-board.tsx");
const roughIntakePath = path.join(
  srcRoot,
  "components/load-planner-rough-intake.tsx",
);
const launcherPath = path.join(
  srcRoot,
  "components/load-planner-rough-intake-launcher.tsx",
);

function resolveSource(fromFile: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith("@/")) {
    base = path.join(srcRoot, specifier.slice(2));
  } else if (specifier.startsWith(".")) {
    base = path.resolve(path.dirname(fromFile), specifier);
  } else {
    return null; // package import
  }
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

// Static value imports and re-exports only: `import type` / `export type` are
// erased at build time, and `import("...")` is a lazy chunk boundary.
function staticValueImports(source: string): string[] {
  const specifiers: string[] = [];
  const pattern =
    /^\s*(import|export)\s+(type\s+)?([^;'"]*?\bfrom\s+)?["']([^"']+)["']/gm;
  for (const match of source.matchAll(pattern)) {
    const [, keyword, typeOnly, fromClause, specifier] = match;
    if (typeOnly) continue;
    if (keyword === "export" && !fromClause) continue;
    specifiers.push(specifier);
  }
  return specifiers;
}

function staticGraph(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = fs.readFileSync(file, "utf8");
    for (const specifier of staticValueImports(source)) {
      const resolved = resolveSource(file, specifier);
      if (resolved && !resolved.includes(`${path.sep}convex${path.sep}`)) {
        queue.push(resolved);
      }
    }
  }
  return seen;
}

function relative(files: Iterable<string>) {
  return [...files].map((file) =>
    path.relative(repoRoot, file).replaceAll("\\", "/"),
  );
}

describe("load planner lazy boundary", () => {
  const graph = relative(staticGraph(shellPath));

  it("keeps the rough-unit import workflow out of the default static graph", () => {
    expect(graph).toContain("src/components/load-planner-movable-units.tsx");
    expect(graph).toContain(
      "src/components/load-planner-rough-intake-launcher.tsx",
    );
    expect(graph).not.toContain("src/components/load-planner-rough-intake.tsx");
    // The paste parser and assistant prompt builders ride with the intake.
    expect(graph).not.toContain("src/lib/movable-unit-intake.ts");
    expect(graph).toContain("src/lib/movable-unit-measurement-input.ts");
  });

  it("keeps the Board tab capacity and zone views out of the default static graph", () => {
    expect(graph).not.toContain("src/components/load-planner-zone-board.tsx");
    expect(graph).not.toContain("src/components/load-planner-board-panels.tsx");
  });

  it("loads the rough-unit intake through a direct literal next/dynamic import", () => {
    const launcher = fs.readFileSync(launcherPath, "utf8");
    expect(launcher).toMatch(/from "next\/dynamic"/);
    expect(launcher).toMatch(
      /dynamic\(\s*\(\)\s*=>\s*import\("@\/components\/load-planner-rough-intake"\)/,
    );
    const lazyViews = fs.readFileSync(
      path.join(srcRoot, "components/load-planner-lazy-views.tsx"),
      "utf8",
    );
    for (const view of ["load-planner-zone-board", "load-planner-board-panels"]) {
      expect(lazyViews).toMatch(
        new RegExp(
          `dynamic\\(\\s*\\(\\)\\s*=>\\s*import\\("@/components/${view}"\\)`,
        ),
      );
    }
  });

  it("never imports the rough-unit intake statically anywhere in src", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          const source = fs.readFileSync(full, "utf8");
          if (
            staticValueImports(source).some(
              (specifier) => resolveSource(full, specifier) === roughIntakePath,
            )
          ) {
            offenders.push(full);
          }
        }
      }
    };
    walk(srcRoot);
    expect(relative(offenders)).toEqual([]);
  }, 30_000);

  it("exports the intake as the module default for the dynamic import", () => {
    const intake = fs.readFileSync(roughIntakePath, "utf8");
    expect(intake).toMatch(/^export default RoughMovableUnitIntake;$/m);
  });
});
