import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import packageJson from "../../package.json";
import { clearVercelBuildCache } from "../../scripts/next-build.mjs";
import vercelJson from "../../vercel.json";

describe("Vercel build cache", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "moving-next-build-"));
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  function createStaleCache() {
    const marker = join(cwd, ".next", "cache", "turbopack", "stale-marker");
    mkdirSync(dirname(marker), { recursive: true });
    writeFileSync(marker, "stale CSS");
    return marker;
  }

  it.each(["1", "true", " TrUe "])("clears the cache with VERCEL=%j", (VERCEL) => {
    createStaleCache();

    clearVercelBuildCache({ cwd, env: { VERCEL } });

    expect(existsSync(join(cwd, ".next", "cache"))).toBe(false);
    expect(existsSync(join(cwd, ".next"))).toBe(true);
  });

  it.each([undefined, "", "0", "false"])("preserves the cache with VERCEL=%j", (VERCEL) => {
    const marker = createStaleCache();

    clearVercelBuildCache({ cwd, env: { VERCEL } });

    expect(existsSync(marker)).toBe(true);
  });

  it("succeeds with no cache to clear", () => {
    expect(() => clearVercelBuildCache({ cwd, env: { VERCEL: "1" } })).not.toThrow();
  });
});

it("runs the wrapper through the pinned Vercel Convex build command", () => {
  expect(packageJson.scripts.build).toBe("node scripts/next-build.mjs");
  expect(vercelJson.buildCommand).toBe(
    "npx convex deploy --cmd 'npm run build' --cmd-url-env-var-name NEXT_PUBLIC_CONVEX_URL",
  );
});
