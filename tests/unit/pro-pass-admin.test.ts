// @vitest-environment node
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import schema from "../../convex/schema";
import { ACCOUNT_DELETION_CONFIRMATION } from "../../convex/lib/accountPrivacy";
import { activeProPassForAccount, PRO_PASS_PERSON_SCAN_LIMIT } from "../../convex/lib/proPassAccess";
import { DAY_MS } from "../../convex/lib/usageLimits/pro-passes";
import { storagePlan } from "../../convex/usageLimits";
import { nativeWebsiteIdentity } from "../helpers/website-session";

const modules = import.meta.glob("../../convex/**/*.ts");
const NOW = Date.UTC(2026, 11, 9, 12);
const page = { paginationOpts: { numItems: 50, cursor: null } };
let op = 0;
const opId = () => `pp-test-${String(op++).padStart(6, "0")}`;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://synthetic.clerk.accounts.dev");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type UserSeed = { clerk: string; email?: string; appRole?: "admin" | "member"; status?: "active" | "disabled" };

async function setup() {
  const t = convexTest(schema, modules);
  const addUser = (seed: UserSeed) =>
    t.run((ctx) =>
      ctx.db.insert("users", {
        clerkUserId: seed.clerk,
        email: seed.email,
        appRole: seed.appRole ?? "member",
        status: seed.status ?? "active",
        createdAt: NOW,
        updatedAt: NOW,
        lastSeenAt: NOW,
      }),
    );
  const adminId = await addUser({ clerk: "user_admin", email: "admin@example.com", appRole: "admin" });
  const admin = t.withIdentity(nativeWebsiteIdentity("user_admin"));
  const passes = () => t.run((ctx) => ctx.db.query("proPasses").collect());
  const userDoc = (id: Id<"users">) => t.run(async (ctx) => (await ctx.db.get(id)) as Doc<"users">);
  const proFor = (id: Id<"users">) =>
    t.run(async (ctx) => activeProPassForAccount(ctx, await ctx.db.get(id), Date.now()));
  const list = async (status?: string) =>
    (await admin.query(api.proPasses.listProPasses, { ...page, ...(status ? { status: status as "live" } : {}) })).page;
  return { t, admin, adminId, addUser, passes, userDoc, proFor, list };
}

const NOT_ADMIN = /Only an admin can manage Pro passes/;

describe("who may manage Pro passes", () => {
  it("refuses signed-out callers, members, AI tokens, sessionless and pending tokens", async () => {
    const { t, addUser } = await setup();
    await addUser({ clerk: "user_member", email: "member@example.com" });
    const { sid: _sid, ...noSession } = nativeWebsiteIdentity("user_admin");
    void _sid;
    const callers = [
      t,
      t.withIdentity(nativeWebsiteIdentity("user_member")),
      t.withIdentity({ ...nativeWebsiteIdentity("user_admin"), client_id: "https://ai.example/client" }),
      t.withIdentity({ ...nativeWebsiteIdentity("user_admin"), scope: "moving:read" }),
      t.withIdentity({ ...nativeWebsiteIdentity("user_admin"), azp: "https://elsewhere.example" }),
      t.withIdentity({ ...nativeWebsiteIdentity("user_admin"), sts: "pending" }),
      t.withIdentity(noSession),
    ];
    for (const caller of callers) {
      await expect(caller.query(api.proPasses.listProPasses, page)).rejects.toThrow(NOT_ADMIN);
      await expect(caller.query(api.proPasses.countProPasses, {})).rejects.toThrow(NOT_ADMIN);
      await expect(
        caller.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() }),
      ).rejects.toThrow(NOT_ADMIN);
      await expect(
        caller.mutation(api.proPasses.revokeFriendProPass, { passId: "x", operationId: opId(), expectedRevision: "x" }),
      ).rejects.toThrow(NOT_ADMIN);
    }
  });

  it("refuses an admin account that was turned off", async () => {
    const { t, addUser } = await setup();
    await addUser({ clerk: "user_off", email: "off@example.com", appRole: "admin", status: "disabled" });
    const off = t.withIdentity(nativeWebsiteIdentity("user_off"));
    await expect(off.query(api.proPasses.listProPasses, page)).rejects.toThrow(NOT_ADMIN);
  });
});

describe("giving Pro", () => {
  it("gives a year by email before sign-up, and Pro starts when that verified email signs in", async () => {
    const { admin, addUser, passes, proFor, userDoc } = await setup();
    const result = await admin.mutation(api.proPasses.grantFriendProPass, {
      email: "Friend@Example.com", durationDays: 365, note: "Beta tester", operationId: opId(),
    });
    expect(result.action).toBe("create");
    expect(result.pass).toMatchObject({ email: "friend@example.com", userId: null, status: "active", daysRemaining: 365 });
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    expect((await proFor(friend))?.id).toBe(result.pass.id);
    expect(storagePlan("free", false, await proFor(friend), Date.now())).toBe("pro");
    expect(storagePlan("free", false, null, Date.now())).toBe("free");
    // Revoked or ended passes are free; the person keeps everything (nothing here deletes data).
    expect(await passes()).toHaveLength(1);
    expect((await userDoc(friend)).status).toBe("active");
  });

  it("resolves one person: an account id brings its email, so a later email grant extends the same pass", async () => {
    const { admin, addUser, passes, proFor } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    const first = await admin.mutation(api.proPasses.grantFriendProPass, { userId: friend, operationId: opId() });
    expect(first.pass).toMatchObject({ email: "friend@example.com", userId: friend });
    const second = await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    expect(second.action).toBe("extend");
    expect(await passes()).toHaveLength(1);
    expect((await proFor(friend))?.expiresAt).toBe(NOW + 730 * DAY_MS);
  });

  it("binds an email grant to the one active account with that email", async () => {
    const { admin, addUser } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    const result = await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    expect(result.pass.userId).toBe(friend);
  });

  it("applies a retried grant once", async () => {
    const { admin, passes } = await setup();
    const id = opId();
    await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: id });
    const again = await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: id });
    expect(again.action).toBe("unchanged");
    expect((await passes())[0].expiresAt).toBe(NOW + 365 * DAY_MS);
  });

  it("refuses unknown, deleted and mismatched accounts with plain messages", async () => {
    const { admin, addUser } = await setup();
    const off = await addUser({ clerk: "user_off", status: "disabled" });
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    await expect(admin.mutation(api.proPasses.grantFriendProPass, { userId: "not-an-account", operationId: opId() }))
      .rejects.toThrow(/No Moving account has that account id/);
    await expect(admin.mutation(api.proPasses.grantFriendProPass, { userId: off, operationId: opId() }))
      .rejects.toThrow(/deleted or turned off/);
    await expect(admin.mutation(api.proPasses.grantFriendProPass, { userId: friend, email: "other@example.com", operationId: opId() }))
      .rejects.toThrow(/different email/);
  });

  it("refuses the same malformed input the form refuses, with the form's words", async () => {
    const { admin } = await setup();
    await expect(admin.mutation(api.proPasses.grantFriendProPass, { email: "not-an-email", operationId: opId() }))
      .rejects.toThrow(/That email address does not look right/);
    await expect(admin.mutation(api.proPasses.grantFriendProPass, { email: "a@example.com", durationDays: 0, operationId: opId() }))
      .rejects.toThrow(/whole number of days/);
  });
});

describe("ending Pro", () => {
  it("revoking one pass ends every live pass for that person at once, both bound and email-only", async () => {
    const { t, admin, adminId, addUser, passes, proFor } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    // A leftover pair from before the grant resolved people: one bound, one email-only.
    const base = { grantedAt: NOW, expiresAt: NOW + 365 * DAY_MS, durationDays: 365, note: null, grantedBy: String(adminId), revokedAt: null };
    const [boundId] = await t.run(async (ctx) => [
      await ctx.db.insert("proPasses", { ...base, email: null, userId: String(friend) }),
      await ctx.db.insert("proPasses", { ...base, email: "friend@example.com", userId: null }),
    ]);
    expect(await proFor(friend)).not.toBeNull();
    const row = (await admin.query(api.proPasses.listProPasses, page)).page.find((p) => p.id === boundId)!;
    await admin.mutation(api.proPasses.revokeFriendProPass, { passId: row.id, operationId: opId(), expectedRevision: row.revision });
    expect(await proFor(friend)).toBeNull();
    expect((await passes()).every((p) => p.revokedAt === NOW)).toBe(true);
  });

  it("a retried revoke does not end a pass given again after the first attempt", async () => {
    const { t, admin, adminId, addUser, proFor } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    const base = { grantedAt: NOW, expiresAt: NOW + 365 * DAY_MS, durationDays: 365, note: null, grantedBy: String(adminId), revokedAt: null };
    const [boundId, emailId] = await t.run(async (ctx) => [
      await ctx.db.insert("proPasses", { ...base, email: null, userId: String(friend) }),
      await ctx.db.insert("proPasses", { ...base, email: "friend@example.com", userId: null }),
    ]);
    const rows = (await admin.query(api.proPasses.listProPasses, page)).page;
    const bound = rows.find((p) => p.id === boundId)!;
    const revokeOp = opId();
    await admin.mutation(api.proPasses.revokeFriendProPass, { passId: bound.id, operationId: revokeOp, expectedRevision: bound.revision });
    const ended = (await admin.query(api.proPasses.listProPasses, page)).page.find((p) => p.id === emailId)!;
    await admin.mutation(api.proPasses.regrantFriendProPass, { passId: ended.id, operationId: opId(), expectedRevision: ended.revision, durationDays: 365 });
    expect(await proFor(friend)).not.toBeNull();
    const retry = await admin.mutation(api.proPasses.revokeFriendProPass, { passId: bound.id, operationId: revokeOp, expectedRevision: bound.revision });
    expect(retry.action).toBe("unchanged");
    expect((await proFor(friend))?.id).toBe(emailId);
  });

  it("finds a live pass behind more than 50 ended ones, within a bounded read", async () => {
    const { t, adminId, addUser, proFor } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    const base = { email: null, userId: String(friend), durationDays: 1, note: null, grantedBy: String(adminId) };
    await t.run(async (ctx) => {
      await ctx.db.insert("proPasses", { ...base, grantedAt: NOW, expiresAt: NOW + DAY_MS, revokedAt: null });
      for (let i = 0; i < 120; i += 1) {
        await ctx.db.insert("proPasses", { ...base, grantedAt: NOW - 400 * DAY_MS, expiresAt: NOW - 399 * DAY_MS, revokedAt: i % 2 ? NOW - DAY_MS : null });
      }
    });
    expect(PRO_PASS_PERSON_SCAN_LIMIT).toBeGreaterThan(121);
    expect(await proFor(friend)).not.toBeNull();
  });

  it("a disabled account never has Pro from a pass", async () => {
    const { t, admin, addUser, proFor } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    await admin.mutation(api.proPasses.grantFriendProPass, { userId: friend, operationId: opId() });
    await t.run((ctx) => ctx.db.patch(friend, { status: "disabled" }));
    expect(await proFor(friend)).toBeNull();
    const row = (await admin.query(api.proPasses.listProPasses, page)).page[0];
    await expect(admin.mutation(api.proPasses.extendFriendProPass, { passId: row.id, operationId: opId(), expectedRevision: row.revision, extraDays: 365 }))
      .rejects.toThrow(/deleted or turned off/);
  });
});

describe("counts match the list", () => {
  it("Live, Expiring soon and Ended chips count exactly the rows each filter lists", async () => {
    const { t, admin, adminId } = await setup();
    const base = { userId: null, note: null, grantedBy: String(adminId), durationDays: 365 };
    await t.run(async (ctx) => {
      await ctx.db.insert("proPasses", { ...base, email: "a@example.com", grantedAt: NOW - DAY_MS, expiresAt: NOW + 200 * DAY_MS, revokedAt: null });
      await ctx.db.insert("proPasses", { ...base, email: "b@example.com", grantedAt: NOW - 2 * DAY_MS, expiresAt: NOW + 10 * DAY_MS, revokedAt: null });
      await ctx.db.insert("proPasses", { ...base, email: "c@example.com", grantedAt: NOW - 3 * DAY_MS, expiresAt: NOW - DAY_MS, revokedAt: null });
      await ctx.db.insert("proPasses", { ...base, email: "d@example.com", grantedAt: NOW - 4 * DAY_MS, expiresAt: NOW + 50 * DAY_MS, revokedAt: NOW - DAY_MS });
    });
    const counts = await admin.query(api.proPasses.countProPasses, {});
    expect(counts.exact).toBe(true);
    for (const status of ["all", "live", "active", "expiring_soon", "expired", "revoked"] as const) {
      const rows = (await admin.query(api.proPasses.listProPasses, { ...page, status })).page;
      expect(rows.length, status).toBe(counts.counts[status]);
    }
    expect(counts.counts).toMatchObject({ all: 4, live: 2, active: 1, expiring_soon: 1, expired: 1, revoked: 1 });
  });
});

describe("account deletion", () => {
  async function seedFriendWithPasses() {
    const s = await setup();
    const friend = await s.addUser({ clerk: "user_friend", email: "friend@example.com" });
    const other = await s.addUser({ clerk: "user_other", email: "other@example.com" });
    const bound = await s.admin.mutation(api.proPasses.grantFriendProPass, { userId: friend, note: "Close friend", operationId: opId() });
    // A pending email pass and another account's pass that carries the friend's email as a label.
    const base = { grantedAt: NOW, expiresAt: NOW + 365 * DAY_MS, durationDays: 365, grantedBy: String(s.adminId), revokedAt: null };
    const [pendingId, otherId] = await s.t.run(async (ctx) => [
      await ctx.db.insert("proPasses", { ...base, email: "friend@example.com", userId: null, note: "Pending", revokedReason: "old reason" }),
      await ctx.db.insert("proPasses", { ...base, email: "friend@example.com", userId: String(other), note: null }),
    ]);
    return { ...s, friend, other, boundId: bound.pass.id, pendingId, otherId };
  }

  async function expectErased(s: Awaited<ReturnType<typeof seedFriendWithPasses>>) {
    const left = await s.passes();
    expect(left.map((p) => String(p._id))).toEqual([String(s.otherId)]);
    expect(left[0]).toMatchObject({ email: null, userId: String(s.other) });
    expect(JSON.stringify(left)).not.toContain("friend@example.com");
    const receipts = await s.t.run((ctx) => ctx.db.query("auditLogs").collect());
    const passReceipts = receipts.filter((r) => r.action.startsWith("pro_pass."));
    expect(passReceipts.length).toBeGreaterThan(0);
    for (const receipt of passReceipts) {
      expect(receipt.objectId === undefined || receipt.objectId === String(s.otherId)).toBe(true);
      expect(JSON.stringify(receipt)).not.toContain("friend@example.com");
    }
    expect(passReceipts.some((r) => r.objectId === s.boundId)).toBe(false);
    // Nothing left to give again: the row is gone, so the button is gone and the server refuses.
    await expect(s.admin.mutation(api.proPasses.regrantFriendProPass, { passId: s.boundId, operationId: opId(), expectedRevision: "x" }))
      .rejects.toThrow(/no longer exists/);
    // A grant that lands afterwards for the same email never reaches the deleted account.
    await s.admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    const late = (await s.passes()).find((p) => p.email === "friend@example.com")!;
    expect(late.userId).toBeNull();
    await s.t.run((ctx) => ctx.db.patch(s.friend, { email: "friend@example.com" }));
    expect(await s.proFor(s.friend)).toBeNull();
    await expect(s.admin.mutation(api.proPasses.grantFriendProPass, { userId: s.friend, operationId: opId() }))
      .rejects.toThrow(/deleted or turned off/);
  }

  it("the person's own deletion erases their passes, notes, reasons and receipt links", async () => {
    const s = await seedFriendWithPasses();
    const person = s.t.withIdentity(nativeWebsiteIdentity("user_friend", undefined, "sess_friend"));
    const requestId = await person.mutation(api.accountPrivacy.requestAccountDeletion, {});
    const summary = await person.mutation(api.accountPrivacy.completeAccountDeletion, { requestId, confirmation: ACCOUNT_DELETION_CONFIRMATION });
    expect(summary).toMatchObject({ deletedProPassCount: 2, redactedProPassCount: 1 });
    expect((await s.userDoc(s.friend)).status).toBe("disabled");
    await expectErased(s);
  });

  it("a Clerk user.deleted webhook erases them the same way", async () => {
    const s = await seedFriendWithPasses();
    await s.t.mutation(internal.clerkUsers.disableFromWebhook, { clerkUserId: "user_friend" });
    await expectErased(s);
  });

  it("schedules nothing that could carry the email", async () => {
    const s = await seedFriendWithPasses();
    await s.t.mutation(internal.clerkUsers.disableFromWebhook, { clerkUserId: "user_friend" });
    const jobs = await s.t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(JSON.stringify(jobs)).not.toContain("friend@example.com");
  });
});
