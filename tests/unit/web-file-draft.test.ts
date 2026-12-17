import { expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { accessFixture } from "../helpers/ai-access";

it("enforces the Free owner limit in the web query and capture write", { timeout: 15_000 }, async () => {
  await expectPlanLimit("Free", "free", 50);
});

it("enforces the Pro owner limit in the web query and capture write", async () => {
  await expectPlanLimit("Pro", "pro", 200);
});

async function expectPlanLimit(plan: "Free" | "Pro", tier: "free" | "pro", limit: number) {
  const message = `Nothing was added. The ${plan} plan allows up to ${limit} files at a time. Remove some files or choose fewer.`;
  const { t, person, householdId, moveId, userId } = await accessFixture();
  const scope = { householdId, moveId };
  await t.run((ctx) => ctx.db.insert("householdBillingProfiles", {
    householdId, tier, provider: "none", status: "active", createdAt: 1, updatedAt: 1,
  }));
  const check = (fileCount: number, singlePhoto = false) =>
    person.query(api.photos.checkWebFileDraft, { ...scope, fileCount, singlePhoto });

  await expect(check(limit - 1)).resolves.toBeNull();
  await expect(check(limit)).resolves.toBeNull();
  await expect(check(limit + 1)).resolves.toBe(message);
  await expect(check(1, true)).resolves.toBeNull();
  await expect(check(2, true)).resolves.toContain("This field accepts one file.");

  const entry = { ...scope, instructions: "Synthetic draft" };
  const saved = await person.mutation(api.ingestionQueue.createEntry, { ...entry, expectedMediaCount: limit });
  await expect(person.mutation(api.ingestionQueue.createEntry, {
    ...entry, expectedMediaCount: limit + 1,
  })).rejects.toThrow(message);
  const entries = await t.run((ctx) => ctx.db.query("ingestionQueueEntries").collect());
  expect(entries).toEqual([expect.objectContaining({ _id: saved, ownerUserId: userId, expectedMediaCount: limit })]);
}
