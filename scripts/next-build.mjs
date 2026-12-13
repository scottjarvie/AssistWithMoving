import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { createRequire } from "node:module";
import { constants } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export function shouldClearVercelBuildCache(env) {
  const vercel = env.VERCEL?.trim().toLowerCase();
  return vercel === "1" || vercel === "true";
}

export function clearVercelBuildCache({ cwd, env }) {
  if (shouldClearVercelBuildCache(env)) {
    rmSync(join(cwd, ".next", "cache"), { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Vercel can restore Turbopack CSS from a previous deployment.
  clearVercelBuildCache({ cwd: process.cwd(), env: process.env });

  const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
  const child = spawn(process.execPath, [next, "build", ...process.argv.slice(2)], {
    stdio: "inherit",
  });

  const forwardSignal = (signal) => child.kill(signal);
  process.on("SIGINT", forwardSignal);
  process.on("SIGTERM", forwardSignal);

  child.once("error", (error) => {
    console.error(error);
    process.exitCode = 1;
  });
  child.once("exit", (code, signal) => {
    process.off("SIGINT", forwardSignal);
    process.off("SIGTERM", forwardSignal);
    process.exitCode = code ?? 128 + constants.signals[signal];
    if (signal) process.kill(process.pid, signal);
  });
}
