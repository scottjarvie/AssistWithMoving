import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { USAGE_LIMITS_CORE_VERSION } from "../../convex/lib/usageLimits/core";
import { USAGE_LIMITS_PRO_GATES_VERSION } from "../../convex/lib/usageLimits/pro-gates";
import { USAGE_LIMITS_PRO_PASSES_VERSION } from "../../convex/lib/usageLimits/pro-passes";
import { PRO_PASS_ADMIN_VERSION } from "../../convex/lib/usageLimits/pro-pass-admin";
import { PRO_PASS_CONVEX_VERSION } from "../../convex/lib/usageLimits/pro-pass-convex";

const syncedModules = [
  ["core", USAGE_LIMITS_CORE_VERSION],
  ["pro-gates", USAGE_LIMITS_PRO_GATES_VERSION],
  ["pro-passes", USAGE_LIMITS_PRO_PASSES_VERSION],
  ["pro-pass-admin", PRO_PASS_ADMIN_VERSION],
  ["pro-pass-convex", PRO_PASS_CONVEX_VERSION],
] as const;

it.each(syncedModules)("matches the upstream version and checksum for %s", (name, version) => {
  const source = new URL(`../../convex/lib/usageLimits/${name}.ts`, import.meta.url);
  const [header, origin, ...body] = readFileSync(source, "utf8").replaceAll("\r\n", "\n").split("\n");
  const hash = createHash("sha256").update(body.join("\n")).digest("hex");
  expect(header).toBe(`// assist-usage-limits-${name} v${version} sha256:${hash}`);
  expect(origin).toContain(`Synced from assistwithlife shared/usage-limits/${name}.ts.`);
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
  for (const file of ["pro-passes.ts", "pro-pass-admin.ts"]) {
    const card = readFileSync(new URL(`../../src/components/admin/proPasses/${file}`, import.meta.url), "utf8");
    const server = readFileSync(new URL(`../../convex/lib/usageLimits/${file}`, import.meta.url), "utf8");
    expect(strip(card)).toBe(strip(server));
  }
});
