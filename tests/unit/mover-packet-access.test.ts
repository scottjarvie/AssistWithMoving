// @vitest-environment node
/**
 * The packing manifest hides its packet links from people who cannot open the
 * packet. `moverPackets.canReadPacket` is that signal: a read-only yes/no that
 * follows the same `documentation:read` rule as the packet itself.
 */
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import schema from "../../convex/schema";
import { nativeWebsiteIdentity } from "../helpers/website-session";

const modules = import.meta.glob("../../convex/**/*.ts");

async function seed() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const person = (clerkUserId: string) =>
      ctx.db.insert("users", {
        clerkUserId,
        email: `${clerkUserId}@example.test`,
        name: clerkUserId,
        appRole: "member",
        status: "active",
        createdAt: 1,
        updatedAt: 1,
        lastSeenAt: 1,
      });
    const owner = await person("user_owner");
    const viewer = await person("user_viewer");
    const guest = await person("user_guest");
    await person("user_stranger");
    const householdId = await ctx.db.insert("households", {
      name: "Synthetic household",
      createdByUserId: owner,
      ownerUserId: owner,
      createdAt: 1,
      updatedAt: 1,
    });
    for (const [userId, role] of [
      [owner, "owner"],
      [viewer, "viewer"],
    ] as const) {
      await ctx.db.insert("householdMemberships", {
        householdId,
        userId,
        role,
        status: "active",
        createdAt: 1,
        updatedAt: 1,
      });
    }
    const moveId = await ctx.db.insert("moves", {
      householdId,
      title: "Synthetic move",
      type: "local",
      status: "planning",
      unitSystem: "imperial",
      createdByUserId: owner,
      createdAt: 1,
      updatedAt: 1,
    });
    await ctx.db.insert("moveParticipants", {
      householdId,
      moveId,
      userId: guest,
      role: "guest",
      accessKind: "moveOnly",
      participantType: "helper",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
    });
    return { householdId, moveId };
  });
  return { t, ...ids };
}

describe("moverPackets.canReadPacket", () => {
  it("is true for people who can open the packet and false for a guest", async () => {
    const { t, householdId, moveId } = await seed();
    const ask = (subject: string) =>
      t
        .withIdentity(nativeWebsiteIdentity(subject))
        .query(api.moverPackets.canReadPacket, { householdId, moveId });

    expect(await ask("user_owner")).toBe(true);
    expect(await ask("user_viewer")).toBe(true);
    expect(await ask("user_guest")).toBe(false);
    expect(await ask("user_stranger")).toBe(false);
    expect(await t.query(api.moverPackets.canReadPacket, { householdId, moveId })).toBe(false);

    // The guest's "no" matches the packet itself refusing them.
    await expect(
      t
        .withIdentity(nativeWebsiteIdentity("user_guest"))
        .query(api.moverPackets.getForMove, { householdId, moveId }),
    ).rejects.toThrow(/documentation:read/);
  });
});
