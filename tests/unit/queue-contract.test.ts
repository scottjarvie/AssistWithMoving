import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  assertExpectedQueueVersion,
  canTransitionQueueState,
  effectiveQueueState,
  ingestionStatusToQueueState,
  normalizeQueueLimit,
  queueItemMatchesEffectiveState,
  queueFailureTransition,
  queueStateInvariantError,
  queueStateLabels,
  queueStates,
} from "../../convex/lib/queue";

describe("canonical Queue behavior contract", () => {
  it("retains the legacy storage value while exposing three lifecycle labels plus the input flag", () => {
    expect(queueStates).toEqual([
      "needsYou",
      "working",
      "waitingForAi",
      "done",
    ]);
    expect(queueStateLabels).toEqual({
      needsYou: "Needs your input",
      working: "AI working",
      waitingForAi: "Waiting on AI",
      done: "Answered",
    });
  });

  it("permits bounded handoff transitions and keeps Done terminal", () => {
    expect(canTransitionQueueState("waitingForAi", "working")).toBe(true);
    expect(canTransitionQueueState("working", "needsYou")).toBe(true);
    expect(canTransitionQueueState("needsYou", "waitingForAi")).toBe(true);
    expect(canTransitionQueueState("working", "done")).toBe(true);
    for (const state of queueStates) {
      expect(canTransitionQueueState("done", state)).toBe(false);
    }
    expect(canTransitionQueueState("needsYou", "working")).toBe(false);
  });

  it("fails closed when state-specific meaning is missing", () => {
    expect(queueStateInvariantError({ state: "needsYou" })).toMatch(
      /exact human decision/i,
    );
    expect(queueStateInvariantError({ state: "working" })).toMatch(
      /current next step/i,
    );
    expect(
      queueStateInvariantError({
        state: "working",
        nextStep: "Compare mover estimates",
        claimExpiresAt: 10,
      }),
    ).toMatch(/attributable claimant/i);
    expect(
      queueStateInvariantError({
        state: "waitingForAi",
        claimedByUserId: "user_1",
      }),
    ).toMatch(/cannot retain an active claim/i);
    expect(
      queueStateInvariantError({
        state: "done",
        terminalReason: "completed",
      }),
    ).toMatch(/readable result/i);
    expect(
      queueStateInvariantError({
        state: "done",
        terminalReason: "canceled",
      }),
    ).toBeNull();
  });

  it("turns an expired Working lease back into Waiting for your AI", () => {
    expect(
      effectiveQueueState(
        { state: "working", claimExpiresAt: 999 },
        1000,
      ),
    ).toBe("waitingForAi");
    expect(
      effectiveQueueState(
        { state: "working", claimExpiresAt: 1001 },
        1000,
      ),
    ).toBe("working");
    expect(
      queueItemMatchesEffectiveState(
        { state: "working", claimExpiresAt: 999 },
        "waitingForAi",
        1000,
      ),
    ).toBe(true);
    expect(
      queueItemMatchesEffectiveState(
        { state: "working", claimExpiresAt: 999 },
        "working",
        1000,
      ),
    ).toBe(false);
  });

  it("maps every legacy capture state without changing stored domain truth", () => {
    const now = 1000;
    expect(ingestionStatusToQueueState("queued", undefined, now)).toBe(
      "waitingForAi",
    );
    expect(ingestionStatusToQueueState("claimed", 2000, now)).toBe("working");
    expect(ingestionStatusToQueueState("claimed", 999, now)).toBe(
      "waitingForAi",
    );
    expect(ingestionStatusToQueueState("processed", undefined, now)).toBe(
      "needsYou",
    );
    expect(ingestionStatusToQueueState("needsInput", undefined, now)).toBe(
      "needsYou",
    );
    expect(ingestionStatusToQueueState("resolved", undefined, now)).toBe("done");
    expect(ingestionStatusToQueueState("discarded", undefined, now)).toBe("done");
  });

  it("bounds pagination, retry attempts, and optimistic concurrency", () => {
    expect(normalizeQueueLimit(undefined)).toBe(50);
    expect(normalizeQueueLimit(0)).toBe(1);
    expect(normalizeQueueLimit(1000)).toBe(100);
    expect(
      queueFailureTransition({
        attemptCount: 0,
        maxAttempts: 3,
        retryable: true,
      }),
    ).toEqual({
      nextAttemptCount: 1,
      state: "waitingForAi",
      activity: "retryScheduled",
    });
    expect(
      queueFailureTransition({
        attemptCount: 2,
        maxAttempts: 3,
        retryable: true,
      }),
    ).toEqual({
      nextAttemptCount: 3,
      state: "needsYou",
      activity: "retryExhausted",
    });
    expect(() => assertExpectedQueueVersion(4, 3)).toThrow(/changed since/i);
    expect(() => assertExpectedQueueVersion(4, 4)).not.toThrow();
  });

  it("excludes missing expiries and keeps legacy Queue handlers internal", () => {
    const queueSource = readFileSync("convex/queue.ts", "utf8");
    expect(queueSource).toContain(
      'q.gt("expiresAt", undefined).lt("expiresAt", now)',
    );
    expect(queueSource).toContain(
      "await releaseExpiredQueueClaim(ctx, systemActor",
    );

    const queueServiceSource = readFileSync(
      "convex/lib/queueService.ts",
      "utf8",
    );
    expect(
      queueServiceSource.match(/expiresAt: undefined,/g)?.length,
    ).toBeGreaterThanOrEqual(2);

    const oauthFunctions = readFileSync(
      "convex/mcpToolsCanonicalQueue.ts",
      "utf8",
    );
    expect(oauthFunctions).toContain("internalQuery({");
    expect(oauthFunctions).toContain("aiMutation({");
    expect(oauthFunctions).not.toMatch(/export const \w+ = (query|mutation)\(\{/);

    const gatewayRegistry = readFileSync("convex/mcp.ts", "utf8");
    expect(gatewayRegistry).toContain("mcpToolsCanonicalQueue.addQueueItem");
    expect(gatewayRegistry).not.toMatch(/name: "list_queue_items"/);
    expect(gatewayRegistry).not.toMatch(/name: "claim_queue_item"/);
    expect(gatewayRegistry).toContain(
      "not a canonical chosen-AI Queue claim",
    );
  });

  it("keeps legacy capture response fields additive", () => {
    const source = readFileSync("convex/mcpToolsQueue.ts", "utf8");
    expect(source).toContain("status: effectiveStatus(entry, now)");
    expect(source).toContain("legacyStatus: effectiveStatus(entry, now)");
    expect(source).toContain("status: nextStatus");
    expect(source).toContain("legacyStatus: nextStatus");
  });

  it("publishes every canonical REST Queue route in OpenAPI", () => {
    const contract = JSON.parse(readFileSync("public/openapi.json", "utf8")) as {
      paths: Record<string, unknown>;
    };
    for (const path of [
      "/moves/{moveId}/queue",
      "/moves/{moveId}/queue/{queueItemId}",
      "/moves/{moveId}/queue/{queueItemId}/claim",
      "/moves/{moveId}/queue/{queueItemId}/release",
      "/moves/{moveId}/queue/{queueItemId}/needs-you",
      "/moves/{moveId}/queue/{queueItemId}/complete",
      "/moves/{moveId}/queue/{queueItemId}/failure",
    ]) {
      expect(contract.paths).toHaveProperty(path);
    }
  });

  it("routes every agent Queue entry point through the human-only recovery gate", () => {
    for (const sourcePath of [
      "convex/mcpToolsCanonicalQueue.ts",
      "convex/mcpToolsQueue.ts",
      "convex/rest/queue.ts",
    ]) {
      const source = readFileSync(sourcePath, "utf8");
      expect(source).toContain("isManager: queueManagerRecoveryAllowed({");
    }
  });

  it("filters list pages by effective state after indexed retrieval", () => {
    for (const sourcePath of [
      "convex/queue.ts",
      "convex/mcpToolsCanonicalQueue.ts",
      "convex/rest/queue.ts",
    ]) {
      const source = readFileSync(sourcePath, "utf8");
      expect(source).toContain("queueItemMatchesEffectiveState(");
      expect(source).not.toContain('.eq("state", args.state');
    }
    const restSource = readFileSync("convex/rest/queue.ts", "utf8");
    expect(restSource).not.toContain("args.query.before");
    expect(restSource).toContain(".paginate({ cursor, numItems: limit })");
  });

  it("keeps web Queue pages reactive and filters capture owners before pagination", () => {
    const queueSource = readFileSync("convex/queue.ts", "utf8");
    expect(queueSource).toContain("paginationOptsValidator");
    expect(queueSource).toContain('withIndex("by_move_owner_created"');
    expect(queueSource).toContain('withIndex("by_move_creator_owner_created"');
    expect(queueSource).toContain('.eq("createdByUserId", args.ownerUserId)');
    expect(queueSource).toContain('.eq("ownerUserId", undefined)');
    expect(queueSource).toContain("You cannot view this Queue owner's captures.");
    expect(queueSource).toContain("apiKeyCanReachQueueOwner({");
    expect(queueSource).toContain("...page,");
    expect(queueSource).toContain("listLegacyCaptureAdapter");

    const schemaSource = readFileSync("convex/schema.ts", "utf8");
    expect(schemaSource).toContain('.index("by_move_owner_created"');
    expect(schemaSource).toContain('.index("by_move_creator_owner_created"');

    const dataSource = readFileSync(
      "src/components/queue-experience-data.tsx",
      "utf8",
    );
    expect(dataSource).toContain("usePaginatedQuery(");
    expect(dataSource).toContain("api.queue.listActivity");
    expect(dataSource).toContain("activities.loadMore(50)");
    expect(dataSource).toContain("state: activeState");
    expect(dataSource).toContain("ownerUserId: selectedOwnerUserId");
    // Every page is reachable: each source loads up to the page in the address.
    for (const source of ["handoffs", "captures"]) {
      expect(dataSource).toContain(`useReadAhead(${source}, view,`);
    }
    expect(dataSource).toMatch(/useReadAhead\(\s*legacyCaptures,\s*view,/);
    expect(dataSource).not.toContain("setOlderHandoffs");
    expect(dataSource).not.toContain("setOlderCaptures");
  });
});
