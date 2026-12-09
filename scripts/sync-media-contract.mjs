import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const checkout = process.env.ASSIST_WITH_LIFE_CHECKOUT ?? join(homedir(), "code", "AssistWithLife");
const destination = new URL("../convex/lib/media/", import.meta.url);
const check = process.argv.includes("--check");
if (!check) mkdirSync(destination, { recursive: true });
for (const name of ["upload-contract.ts", "renditions.ts", "orphan-sweeper.ts"]) {
  const canonical = execFileSync("git", ["-C", checkout, "show", `origin/main:shared/media/${name}`]);
  const local = new URL(name, destination);
  if (!check) writeFileSync(local, canonical);
  else if (!readFileSync(local).equals(canonical)) {
    throw new Error(`${name} differs from AssistWithLife origin/main. Run scripts/sync-media-contract.mjs.`);
  }
}
console.log("media contract ok");
