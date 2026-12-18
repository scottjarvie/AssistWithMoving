import { expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { accessFixture } from "../helpers/ai-access";

async function fixture() {
  const { t, person, userId, householdId, moveId } = await accessFixture();
  const scope = { householdId, moveId };
  const insert = (
    updatedAt: number,
    status: "queued" | "running" = "running",
  ) =>
    t.run((ctx) =>
      ctx.db.insert("aiJobs", {
        ...scope,
        createdByUserId: userId,
        createdAt: 1,
        updatedAt,
        status,
        provider: "openai",
        model: "synthetic",
        type: "generalReview",
        modality: "structured",
        reviewStatus: "unreviewed",
        retryCount: 0,
        maxRetries: 1,
      }),
    );
  return { t, person, scope, insert };
}

it("fails interrupted reviews once, leaving recent work and later attempts alone", async () => {
  const { t, person, scope, insert } = await fixture();
  const aiJobId = await insert(1);
  const recent = await insert(Date.now());
  expect(await t.mutation(internal.aiJobs.recoverInterrupted, {})).toBe(1);
  expect(await t.mutation(internal.aiJobs.recoverInterrupted, {})).toBe(0);
  expect(await t.run((ctx) => ctx.db.get(recent))).toMatchObject({
    status: "running",
  });
  expect(await t.run((ctx) => ctx.db.get(aiJobId))).toMatchObject({
    status: "failed",
    retryCount: 0,
  });
  const args = { ...scope, aiJobId };
  await person.mutation(internal.aiJobs.startExecution, args);
  await person.mutation(internal.aiJobs.failExecution, {
    ...args,
    attempt: 0,
    error: "late",
  });
  await expect(
    person.mutation(internal.aiJobs.completeExecution, {
      ...args,
      attempt: 0,
      confidence: "low",
    }),
  ).rejects.toThrow();
  expect(await t.run((ctx) => ctx.db.get(aiJobId))).toMatchObject({
    status: "running",
    retryCount: 1,
  });
  await person.mutation(api.aiJobs.cancel, args);
  await person.mutation(internal.aiJobs.failExecution, {
    ...args,
    attempt: 1,
    error: "late",
  });
  expect(await t.run((ctx) => ctx.db.get(aiJobId))).toMatchObject({
    status: "canceled",
  });
});

it.each(["headers", "body"])(
  "records a %s timeout without retrying",
  async (phase) => {
    const { t, person, scope, insert } = await fixture();
    const aiJobId = await insert(1, "queued");
    const controller = new AbortController();
    const deadline = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(controller.signal);
    const request = vi.fn(async (_url: string, init: RequestInit) => {
      const abort = () => {
        controller.abort();
        throw new Error("aborted");
      };
      if (init.signal !== controller.signal) throw new Error("No deadline");
      if (phase === "headers") abort();
      return { ok: true, json: abort };
    });
    vi.stubEnv("OPENAI_API_KEY", "synthetic");
    vi.stubGlobal("fetch", request);
    try {
      await expect(
        person.action(api.aiJobs.execute, { ...scope, aiJobId }),
      ).rejects.toThrow(/timed out/i);
      expect(deadline).toHaveBeenCalledWith(90_000);
      expect(request).toHaveBeenCalledTimes(1);
      expect(await t.run((ctx) => ctx.db.get(aiJobId))).toMatchObject({
        status: "failed",
        error: expect.stringMatching(/timed out/i),
      });
    } finally {
      deadline.mockRestore();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  },
);

it("drains at most 25 interrupted jobs per sweep and audits each once", async () => {
  const { t, insert } = await fixture();
  for (let i = 0; i < 26; i++) await insert(1);
  expect(await t.mutation(internal.aiJobs.recoverInterrupted, {})).toBe(25);
  expect(await t.mutation(internal.aiJobs.recoverInterrupted, {})).toBe(1);
  const logs = await t.run(ctx => ctx.db.query("auditLogs").collect());
  expect(logs.filter(log => log.action === "ai_job.failed")).toHaveLength(26);
});
