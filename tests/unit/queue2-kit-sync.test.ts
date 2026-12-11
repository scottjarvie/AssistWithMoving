import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// The Life sync script stamps each copy with the checksum of its upstream
// source. Checking those offline catches a hand edit to a synced file without
// needing the Assist With Life checkout; `scripts/sync-queue2-kit.mjs --check`
// in that repo (at the commit pinned in shared/queue2-kit-upstream.json)
// compares against upstream itself.
const COPIES = [
  ["src/components/queue2Kit/contract.ts", "contract.ts", "contract"],
  ["src/components/queue2Kit/QuickCaptureSheet.tsx", "QuickCaptureSheet.tsx", "ui"],
  ["src/components/queue2Kit/queue2-kit.css", "queue2-kit.css", "css"],
  ["convex/lib/queue2Kit/contract.ts", "contract.ts", "contract"],
  ["convex/lib/queue2Kit/projection.ts", "projection.ts", "projection"],
  ["convex/lib/queue2Kit/watch.ts", "watch.ts", "watch"],
] as const;

const read = (file: string) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const pin = JSON.parse(read("shared/queue2-kit-upstream.json")) as {
  commit: string; pullRequest: number; versions: Record<string, string>;
};

describe("Assist With Queue 2.0 kit copies", () => {
  it("pins one exact upstream commit", () => {
    expect(pin.commit).toBe("49509363b2d1a84192f7be08bbe5d4905b745816");
    expect(pin.pullRequest).toBe(198);
  });

  it.each(COPIES)("%s still matches its upstream checksum", (file, source, part) => {
    const lines = read(file).split("\n");
    const unwrap = (line: string) => line.replace(/^\/\/ /, "").replace(/^\/\* (.*) \*\/$/, "$1");
    const version = unwrap(lines[0]);
    const upstream = unwrap(lines[1]);
    expect(version).toBe(`assist-queue2-kit-${part} v${pin.versions[part]} ${version.split(" ")[2]}`);
    const expected = version.match(/sha256:([a-f0-9]{64})/)?.[1];
    expect(expected, `${file} is missing its upstream checksum`).toBeTruthy();
    expect(upstream).toContain(`shared/queue2-kit/${source}.`);
    const body = lines.slice(2).join("\n");
    expect(createHash("sha256").update(body).digest("hex")).toBe(expected);
  });

  it("keeps the web and Convex contracts identical", () => {
    expect(read(COPIES[0][0])).toBe(read(COPIES[3][0]));
  });

  it("keeps every Convex filename free of hyphens", () => {
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      if (entry.name === "_generated" || entry.name === "node_modules") return [];
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : [full];
    });
    expect(walk("convex").filter((file) => path.basename(file).includes("-"))).toEqual([]);
  });
});
