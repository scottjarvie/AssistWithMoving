import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const checkout = process.env.ASSIST_WITH_LIFE_CHECKOUT ?? join(homedir(), "code", "AssistWithLife");
const destination = new URL("../convex/lib/media/", import.meta.url);
const check = process.argv.includes("--check");
if (!check) mkdirSync(destination, { recursive: true });
const FILES = [
  ["upload-contract.ts", "uploadContract.ts"],
  ["renditions.ts", "renditions.ts"],
  ["orphan-sweeper.ts", "orphanSweeper.ts"],
];
for (const [upstreamName, localName] of FILES) {
  const canonical = execFileSync("git", ["-C", checkout, "show", `origin/main:shared/media/${upstreamName}`]);
  const local = new URL(localName, destination);
  if (!check) writeFileSync(local, canonical);
  else if (!readFileSync(local).equals(canonical)) {
    throw new Error(`${localName} differs from AssistWithLife origin/main (${upstreamName}). Run scripts/sync-media-contract.mjs.`);
  }
}
console.log("media contract ok");
