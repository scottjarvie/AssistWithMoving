import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import schema from "../../convex/schema";
import { nativeWebsiteIdentity } from "../helpers/website-session";
const modules = import.meta.glob("../../convex/**/*.ts");

async function moveFixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      clerkUserId: "intake",
      email: "bounded@example.test",
      name: "Intake",
      appRole: "member",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
      lastSeenAt: 1,
    });
    const householdId = await ctx.db.insert("households", {
      name: "Intake",
      createdByUserId: userId,
      ownerUserId: userId,
      createdAt: 1,
      updatedAt: 1,
    });
    await ctx.db.insert("householdMemberships", {
      householdId,
      userId,
      role: "owner",
      status: "active",
      apiAccessStatus: "enabled",
      createdByUserId: userId,
      createdAt: 1,
      updatedAt: 1,
    });
    const moveId = await ctx.db.insert("moves", {
      householdId,
      title: "Intake move",
      type: "local",
      status: "planning",
      unitSystem: "imperial",
      createdByUserId: userId,
      createdAt: 1,
      updatedAt: 1,
    });
    return { userId, householdId, moveId };
  });
  return { t, ...ids };
}
it.each(["text", "photo"])(
  "rejects repeated %s suggestions atomically, then accepts distinct IDs",
  async (kind) => {
    const { t, userId, ...scope } = await moveFixture();
    const owner = t.withIdentity(nativeWebsiteIdentity("intake"));
    const { text, photo, photoId } = await t.run(async (ctx) => {
      const base = {
        ...scope,
        createdByUserId: userId,
        createdAt: 1,
        updatedAt: 1,
      };
      const aiJobId = await ctx.db.insert("aiJobs", {
        ...base,
        type: kind === "text" ? "inventoryExtraction" : "photoIntake",
        modality: kind === "text" ? "text" : "vision",
        status: "succeeded",
        model: "mock",
        provider: "mock",
        reviewStatus: "unreviewed",
        retryCount: 0,
        maxRetries: 0,
      });
      const photoId = await ctx.db.insert("itemPhotos", {
        ...scope,
        documentationProfileTypes: [],
        originalStorageKey: "synthetic",
        originalBucket: "bucket",
        derivativeRefs: {},
        mimeType: "image/webp",
        sizeBytes: 20,
        photoType: "other",
        privacyLevel: "private",
        visibilityScope: "private",
        source: "manualUpload",
        exifHandlingStatus: "stripped",
        confidence: "manual",
        verificationStatus: "verified",
        aiProcessed: false,
        uploadedByUserId: userId,
        createdAt: 1,
        updatedAt: 1,
      });
      const common = {
        ...base,
        aiJobId,
        status: "pending",
        reasoning: "fixture",
        confidence: "medium",
      } as const;
      const text = [],
        photo = [];
      for (const draft of [
        {
          type: "item",
          itemDraft: { name: "Lamp", quantity: 1, disposition: "take" },
        },
        { type: "box", boxDraft: { label: "Study" } },
      ] as const) {
        text.push(
          await ctx.db.insert("aiTextSuggestions", {
            ...common,
            ...draft,
            sourceText: "Study",
            sourceLine: "Study",
            sourceIndex: text.length,
          }),
        );
        photo.push(
          await ctx.db.insert("aiPhotoSuggestions", {
            ...common,
            ...draft,
            photoId,
            sourceSummary: "Study",
            sourceDerivativeVariant: "card",
          }),
        );
      }
      return { text, photo, photoId };
    });
    const approve = (indices: number[]) =>
      kind === "text"
        ? owner.mutation(api.aiTextIntake.approveMany, {
            ...scope,
            approvals: indices.map((i) => ({ suggestionId: text[i] })),
          })
        : owner.mutation(api.aiPhotoIntake.approveMany, {
            ...scope,
            approvals: indices.map((i) => ({ suggestionId: photo[i] })),
          });
    for (const repeated of [0, 1]) {
      await expect(approve([0, 1, repeated])).rejects.toThrow(/only once/i);
      await t.run(async (ctx) => {
        expect(await ctx.db.query("items").collect()).toEqual([]);
        expect(await ctx.db.query("boxes").collect()).toEqual([]);
        const source = await ctx.db.get(photoId);
        expect(source?.itemId).toBeUndefined();
        expect(source?.boxId).toBeUndefined();
        for (const id of kind === "text" ? text : photo)
          expect((await ctx.db.get(id))?.status).toBe("pending");
      });
    }
    const result = await approve([0, 1]);
    expect(result.createdItemIds).toHaveLength(1);
    expect(result.createdBoxIds).toHaveLength(1);
  },
);
