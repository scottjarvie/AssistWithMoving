import { expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { accessFixture } from "../helpers/ai-access";

it.each([
  { plan: "Free", tier: "free", limit: 50 },
  { plan: "Pro", tier: "pro", limit: 200 },
] as const)("enforces the $plan owner limit in the web query and capture write", async ({ plan, tier, limit }) => {
  const { t, person, householdId, moveId, userId } = await accessFixture();
  const scope = { householdId, moveId };
  await t.run((ctx) => ctx.db.insert("householdBillingProfiles", {
    householdId, tier, provider: "none", status: "active", createdAt: 1, updatedAt: 1,
  }));
  const check = (fileCount: number, singlePhoto = false) =>
    person.query(api.photos.checkWebFileDraft, { ...scope, fileCount, singlePhoto });

  await expect(check(limit - 1)).resolves.toBeNull();
  await expect(check(limit)).resolves.toBeNull();
  await expect(check(limit + 1)).resolves.toContain(`${plan} plan allows up to ${limit}`);
  await expect(check(1, true)).resolves.toBeNull();
  await expect(check(2, true)).resolves.toContain("This field accepts one file.");

  const entry = { ...scope, instructions: "Synthetic draft" };
  const saved = await person.mutation(api.ingestionQueue.createEntry, { ...entry, expectedMediaCount: limit });
  await expect(person.mutation(api.ingestionQueue.createEntry, {
    ...entry, expectedMediaCount: limit + 1,
  })).rejects.toThrow(`${plan} plan allows up to ${limit}`);
  const entries = await t.run((ctx) => ctx.db.query("ingestionQueueEntries").collect());
  expect(entries).toEqual([expect.objectContaining({ _id: saved, ownerUserId: userId, expectedMediaCount: limit })]);
});
