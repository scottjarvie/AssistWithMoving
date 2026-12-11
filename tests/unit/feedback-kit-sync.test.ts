import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

// The Life sync script stamps each copy with the checksum of its upstream
// source. Checking those offline catches a hand edit to a synced file without
// needing the Assist With Life checkout; `scripts/sync-feedback-kit.mjs --check`
// in that repo compares against upstream itself.
const COPIES = [
  ["src/components/feedbackKit/contract.ts", "contract.ts"],
  ["src/components/feedbackKit/FeedbackModal.tsx", "FeedbackModal.tsx"],
  ["src/components/feedbackKit/feedback-kit.css", "feedback-kit.css"],
  ["convex/lib/feedbackKit/contract.ts", "contract.ts"],
  ["convex/lib/feedbackKit/feedbackMcp.ts", "feedback-mcp.ts"],
] as const;

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

describe("Assist With Feedback Kit copies", () => {
  it.each(COPIES)("%s still matches its upstream checksum", (path, source) => {
    const [version, upstream, ...lines] = read(path).split("\n");
    expect(version).toContain("v1.0.0");
    const expected = version.match(/sha256:([a-f0-9]{64})/)?.[1];
    expect(expected, `${path} is missing its upstream checksum`).toBeTruthy();
    expect(upstream).toContain(`shared/feedback-kit/${source}.`);
    expect(createHash("sha256").update(lines.join("\n")).digest("hex")).toBe(expected);
  });

  it("keeps the web and Convex contracts identical", () => {
    expect(read(COPIES[0][0])).toBe(read(COPIES[3][0]));
  });
});
