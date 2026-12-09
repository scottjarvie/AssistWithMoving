import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const checkout = process.env.ASSIST_WITH_LIFE_CHECKOUT ?? join(homedir(), "code", "AssistWithLife");
const destination = new URL("../convex/lib/media/", import.meta.url);
const check = process.argv.includes("--check");
if (!check) mkdirSync(destination, { recursive: true });
// Convex rejects hyphenated module paths, so the copies take camelCase names. These modules have
// no relative imports, so each copy stays byte-identical to its canonical source.
const files = [["upload-contract.ts", "uploadContract.ts"], ["renditions.ts", "renditions.ts"], ["orphan-sweeper.ts", "orphanSweeper.ts"]];
for (const [name, target] of files) {
  const canonical = execFileSync("git", ["-C", checkout, "show", `origin/main:shared/media/${name}`]);
  const local = new URL(target, destination);
  if (!check) writeFileSync(local, canonical);
  else if (!readFileSync(local).equals(canonical)) {
    throw new Error(`${name} differs from AssistWithLife origin/main. Run scripts/sync-media-contract.mjs.`);
  }
}
console.log("media contract ok");
