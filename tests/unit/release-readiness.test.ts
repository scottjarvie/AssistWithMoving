import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import packageJson from "../../package.json";
import releaseNotes from "@/data/release-notes.json";
import {
  agentJourneySmokeScriptResult,
  buildCommandResult,
  expectedVercelConvexBuildCommand,
  releaseReadinessResults,
  releaseVersionResult,
} from "../../scripts/release-readiness.mjs";

const versionSource = readFileSync(
  new URL("../../src/lib/release-version.ts", import.meta.url),
  "utf8",
);

describe("release readiness", () => {
  it("passes when Vercel build deploys Convex before Next.js", () => {
    expect(buildCommandResult(expectedVercelConvexBuildCommand)).toEqual({
      status: "pass",
      label: "Vercel Convex build command",
      detail: "Vercel build command deploys Convex before building Next.js",
    });
  });

  it("blocks when Vercel only runs the Next.js build", () => {
    expect(buildCommandResult("npm run build")).toEqual({
      status: "blocked",
      label: "Vercel Convex build command",
      detail:
        'vercel.json buildCommand is "npm run build"; expected "npx convex deploy --cmd \'npm run build\' --cmd-url-env-var-name NEXT_PUBLIC_CONVEX_URL"; tracked by MOVE-143',
    });
  });

  it("reports release readiness from parsed Vercel config", () => {
    expect(
      releaseReadinessResults(
        {
          buildCommand: expectedVercelConvexBuildCommand,
        },
        packageJson,
        releaseNotes,
        versionSource,
      )
    ).toEqual([
      expect.objectContaining({
        status: "pass",
        label: "Vercel Convex build command",
      }),
      expect.objectContaining({
        status: "pass",
        label: "Agent journey smoke script",
      }),
      expect.objectContaining({
        status: "pass",
        label: "Release version parity",
      }),
    ]);
  });

  it("fails when the package, app, or first release is out of sync", () => {
    expect(releaseVersionResult("0.0.0", releaseNotes, versionSource).status)
      .toBe("fail");
    expect(releaseVersionResult(packageJson.version, releaseNotes.slice(1), versionSource).status)
      .toBe("fail");
    expect(releaseVersionResult(packageJson.version, [], versionSource).status)
      .toBe("fail");
    expect(releaseVersionResult(packageJson.version, releaseNotes, "").status)
      .toBe("fail");
  });

  it("allows benign agent journey smoke script command variations", () => {
    for (const command of [
      "node ./scripts/agent-journey-smoke.mjs",
      "node scripts/agent-journey-smoke.mjs --mock-api",
      "cross-env NODE_ENV=test node scripts\\agent-journey-smoke.mjs",
    ]) {
      expect(
        agentJourneySmokeScriptResult({
          scripts: { "smoke:agent-journey": command },
        })
      ).toEqual({
        status: "pass",
        label: "Agent journey smoke script",
        detail:
          "package scripts include the env-gated public API/MCP journey smoke.",
      });
    }
  });

  it("fails when the release gate loses the agent journey smoke script", () => {
    expect(agentJourneySmokeScriptResult({ scripts: {} })).toEqual({
      status: "fail",
      label: "Agent journey smoke script",
      detail:
        "package scripts must include smoke:agent-journey that runs scripts/agent-journey-smoke.mjs.",
    });
  });
});
