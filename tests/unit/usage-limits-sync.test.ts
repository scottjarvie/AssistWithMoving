import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { USAGE_LIMITS_CORE_VERSION } from "../../convex/lib/usageLimits/core";
import { USAGE_LIMITS_PRO_GATES_VERSION } from "../../convex/lib/usageLimits/proGates";
import { USAGE_LIMITS_PRO_PASSES_VERSION } from "../../convex/lib/usageLimits/proPasses";

const syncedModules = [
  ["core", "core", USAGE_LIMITS_CORE_VERSION],
  ["pro-gates", "proGates", USAGE_LIMITS_PRO_GATES_VERSION],
  ["pro-passes", "proPasses", USAGE_LIMITS_PRO_PASSES_VERSION],
] as const;

it.each(syncedModules)("matches the upstream version and checksum for %s", (name, fileBase, version) => {
  const source = new URL(`../../convex/lib/usageLimits/${fileBase}.ts`, import.meta.url);
  const [header, origin, ...body] = readFileSync(source, "utf8").replaceAll("\r\n", "\n").split("\n");
  const hash = createHash("sha256").update(body.join("\n")).digest("hex");
  expect(header).toBe(`// assist-usage-limits-${name} v${version} sha256:${hash}`);
  expect(origin).toContain(`Synced from assistwithlife shared/usage-limits/${name}.ts.`);
});
