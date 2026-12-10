import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { USAGE_LIMITS_CORE_VERSION } from "../../convex/lib/usageLimits/core";
import { USAGE_LIMITS_PRO_GATES_VERSION } from "../../convex/lib/usageLimits/proGates";
import { USAGE_LIMITS_PRO_PASSES_VERSION } from "../../convex/lib/usageLimits/proPasses";
import { PRO_PASS_ADMIN_VERSION } from "../../convex/lib/usageLimits/proPassAdmin";
import { PRO_PASS_CONVEX_VERSION } from "../../convex/lib/usageLimits/proPassConvex";

// Convex rejects hyphenated module paths, so assistwithlife scripts/sync-usage-limits.mjs writes
// camelCase files and rewrites their relative imports; the header hashes the rewritten text.
const syncedModules = [
  ["core", "core", USAGE_LIMITS_CORE_VERSION],
  ["pro-gates", "proGates", USAGE_LIMITS_PRO_GATES_VERSION],
  ["pro-passes", "proPasses", USAGE_LIMITS_PRO_PASSES_VERSION],
  ["pro-pass-admin", "proPassAdmin", PRO_PASS_ADMIN_VERSION],
  ["pro-pass-convex", "proPassConvex", PRO_PASS_CONVEX_VERSION],
] as const;

it.each(syncedModules)("matches the upstream version and checksum for %s", (name, fileBase, version) => {
  const source = new URL(`../../convex/lib/usageLimits/${fileBase}.ts`, import.meta.url);
  const [header, origin, ...body] = readFileSync(source, "utf8").replaceAll("\r\n", "\n").split("\n");
  const hash = createHash("sha256").update(body.join("\n")).digest("hex");
  expect(header).toBe(`// assist-usage-limits-${name} v${version} sha256:${hash}`);
  expect(origin).toContain(`Synced from assistwithlife shared/usage-limits/${name}.ts.`);
});

it("keeps every Convex module path free of hyphens", () => {
  const generated = readFileSync(new URL("../../convex/_generated/api.d.ts", import.meta.url), "utf8");
  const paths = [...generated.matchAll(/from "\.\.\/([^"]+)\.js"/g)].map((match) => match[1]);
  expect(paths.length).toBeGreaterThan(0);
  expect(paths.filter((path) => path.includes("-"))).toEqual([]);
});

// The admin card is synced by assistwithlife scripts/sync-pro-pass-admin.mjs with --dest
// src/components/admin/proPasses, which keeps the canonical file names and labels.
const cardModules = [
  ["pro-passes.ts", "assist-usage-limits-pro-passes", "pro-passes.ts"],
  ["pro-pass-admin.ts", "assist-usage-limits-pro-pass-admin", "pro-pass-admin.ts"],
  ["ProPassAdminPanel.tsx", "assist-pro-pass-admin-panel", "ProPassAdminPanel.tsx"],
] as const;

it.each(cardModules)("keeps the synced admin card file %s untouched", (file, label, source) => {
  const text = readFileSync(new URL(`../../src/components/admin/proPasses/${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const [header, origin, ...body] = text.split("\n");
  const hash = createHash("sha256").update(body.join("\n")).digest("hex");
  expect(header).toMatch(new RegExp(`^// ${label} v\\d+\\.\\d+\\.\\d+ sha256:${hash}$`));
  expect(origin).toBe(`// Synced from assistwithlife shared/usage-limits/${source}. Do not edit here; change it upstream and re-sync.`);
});

it("uses the same pass rules in the browser card and on the server", () => {
  const strip = (text: string) => text.replaceAll("\r\n", "\n").split("\n").slice(2).join("\n");
  // The card keeps canonical names; the Convex copy only renames its relative imports.
  const camel = (text: string) => text.replaceAll('from "./pro-passes"', 'from "./proPasses"');
  for (const [file, serverFile] of [["pro-passes.ts", "proPasses.ts"], ["pro-pass-admin.ts", "proPassAdmin.ts"]]) {
    const card = readFileSync(new URL(`../../src/components/admin/proPasses/${file}`, import.meta.url), "utf8");
    const server = readFileSync(new URL(`../../convex/lib/usageLimits/${serverFile}`, import.meta.url), "utf8");
    expect(camel(strip(card))).toBe(strip(server));
  }
});
