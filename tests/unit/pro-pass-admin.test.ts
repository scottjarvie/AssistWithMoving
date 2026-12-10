// @vitest-environment node
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import schema from "../../convex/schema";
import { ACCOUNT_DELETION_CONFIRMATION } from "../../convex/lib/accountPrivacy";
import { activeProPassForAccount, PRO_PASS_ERASE_STEP_ROWS, ProPassReads } from "../../convex/lib/proPassAccess";
import { DAY_MS, MAX_PRO_PASS_TIME_MS } from "../../convex/lib/usageLimits/proPasses";
import { limitsFor, storagePlan } from "../../convex/usageLimits";
import { withAdminProof } from "../helpers/admin-proof";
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

/** `verified: false` stores the email on the account without Clerk's positive verification. */
type UserSeed = { clerk: string; email?: string; verified?: boolean; appRole?: "admin" | "member"; status?: "active" | "disabled" };

async function setup() {
  const t = convexTest(schema, modules);
  const addUser = (seed: UserSeed) =>
    t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {
        clerkUserId: seed.clerk,
        email: seed.email,
        appRole: seed.appRole ?? "member",
        status: seed.status ?? "active",
        createdAt: NOW,
        updatedAt: NOW,
        lastSeenAt: NOW,
      });
      if (seed.email && seed.verified !== false) {
        await ctx.db.insert("accountVerifiedEmails", {
          userId, email: seed.email, current: true, source: "clerk_webhook", verifiedAt: NOW, updatedAt: NOW,
        });
      }
      return userId;
    });
  const adminId = await addUser({ clerk: "user_admin", email: "admin@example.com", appRole: "admin" });
  const admin = withAdminProof(t, "user_admin");
  const passes = () => t.run((ctx) => ctx.db.query("proPasses").collect());
  const userDoc = (id: Id<"users">) => t.run(async (ctx) => (await ctx.db.get(id)) as Doc<"users">);
  const proFor = (id: Id<"users">) =>
    t.run(async (ctx) => activeProPassForAccount(ctx, await ctx.db.get(id), Date.now()));
  const list = async (status?: string, search?: string) =>
    (await admin.query(api.proPasses.listProPasses, { ...page, ...(status ? { status: status as "live" } : {}), ...(search ? { search } : {}) })).page;
  const base = { grantedAt: NOW, expiresAt: NOW + 365 * DAY_MS, durationDays: 365, note: null, grantedBy: String(adminId), revokedAt: null };
  return { t, admin, adminId, addUser, passes, userDoc, proFor, list, base };
}

const NOT_ADMIN = /Only an admin can manage Pro passes/;
const drain = (t: Awaited<ReturnType<typeof setup>>["t"]) => t.finishAllScheduledFunctions(vi.runAllTimers);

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

  it("the /admin page gate answers a bare yes only for an active admin", async () => {
    const { t, admin, addUser } = await setup();
    await addUser({ clerk: "user_member", email: "member@example.com" });
    await addUser({ clerk: "user_off", appRole: "admin", status: "disabled" });
    expect(await admin.query(api.admin.viewerIsAdmin, {})).toBe(true);
    expect(await t.query(api.admin.viewerIsAdmin, {})).toBe(false);
    expect(await t.withIdentity(nativeWebsiteIdentity("user_member")).query(api.admin.viewerIsAdmin, {})).toBe(false);
    expect(await t.withIdentity(nativeWebsiteIdentity("user_off")).query(api.admin.viewerIsAdmin, {})).toBe(false);
    expect(await t.withIdentity(nativeWebsiteIdentity("user_nobody")).query(api.admin.viewerIsAdmin, {})).toBe(false);
  });
});

describe("giving Pro", () => {
  it("uses the standard allowance for a free household and its owner's Pro pass", async () => {
    const { t, admin, addUser } = await setup();
    const owner = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    const household = await t.run((ctx) => ctx.db.insert("households", {
      name: "Test household", ownerUserId: owner, createdByUserId: owner, createdAt: NOW, updatedAt: NOW,
    }));
    const allowance = () => t.run(async (ctx) => (await limitsFor(ctx, household)).effective.limits.storedBytesPerUser);
    expect(await allowance()).toBe(1_000_000_000);
    await admin.mutation(api.proPasses.grantFriendProPass, { userId: owner, operationId: opId() });
    expect(await allowance()).toBe(50_000_000_000);
  });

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
    expect(await passes()).toHaveLength(1);
    expect((await userDoc(friend)).status).toBe("active");
  });

  it("never matches or binds an email Clerk has not positively verified", async () => {
    const { t, admin, addUser, passes, proFor } = await setup();
    const unverified = await addUser({ clerk: "user_unverified", email: "friend@example.com", verified: false });
    await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    expect((await passes())[0].userId).toBeNull();
    expect(await proFor(unverified)).toBeNull();
    // Clerk's webhook carries the whole verified list; an address that drops off it stops matching.
    await t.mutation(internal.clerkUsers.upsertFromWebhook, {
      clerkUserId: "user_unverified", email: "friend@example.com", verifiedEmails: ["friend@example.com"],
    });
    expect(await proFor(unverified)).not.toBeNull();
    // Verifying the address is the friend signing in: the waiting pass now belongs to the account.
    expect((await passes())[0].userId).toBe(unverified);
  });

  it("an email pass still waiting for sign-in stops matching when its address drops off Clerk's list", async () => {
    const { t, admin, addUser, proFor } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com", verified: false });
    await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    // Verified without going through a snapshot (as an older ledger row would be): the pass stays unbound.
    await t.run((ctx) => ctx.db.insert("accountVerifiedEmails", {
      userId: friend, email: "friend@example.com", current: true, source: "clerk_webhook", verifiedAt: NOW, updatedAt: NOW,
    }));
    expect(await proFor(friend)).not.toBeNull();
    await t.mutation(internal.clerkUsers.upsertFromWebhook, { clerkUserId: "user_friend", email: "friend@example.com", verifiedEmails: [] });
    expect(await proFor(friend)).toBeNull();
  });

  it("records a session email only when the token says it is verified", async () => {
    const { t } = await setup();
    const verifiedRows = () => t.run((ctx) => ctx.db.query("accountVerifiedEmails").collect());
    const before = (await verifiedRows()).length;
    await t.withIdentity({ ...nativeWebsiteIdentity("user_a", undefined, "sess_a"), email: "a@example.com" })
      .mutation(api.users.upsertCurrent, {});
    expect((await verifiedRows()).length).toBe(before);
    await t.withIdentity({ ...nativeWebsiteIdentity("user_b", undefined, "sess_b"), email: "b@example.com", emailVerified: true })
      .mutation(api.users.upsertCurrent, {});
    expect((await verifiedRows()).map((row) => row.email)).toContain("b@example.com");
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

  it("binds an email grant to the one active account that verified that email", async () => {
    const { admin, addUser } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    const result = await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    expect(result.pass.userId).toBe(friend);
  });

  it("applies a retried grant once, and its receipts never carry the operation id", async () => {
    const { t, admin, passes } = await setup();
    const id = opId();
    await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: id });
    const again = await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: id });
    // A retry reports what the first request did, so the card still says the pass was created.
    expect(again.action).toBe("create");
    expect((await passes())[0].expiresAt).toBe(NOW + 365 * DAY_MS);
    const receipts = await t.run((ctx) => ctx.db.query("auditLogs").collect());
    expect(receipts.some((r) => r.action.startsWith("pro_pass."))).toBe(true);
    expect(JSON.stringify(receipts)).not.toContain(id);
    expect(JSON.stringify(await t.run((ctx) => ctx.db.query("proPassOperations").collect()))).not.toContain(id);
  });

  it("refuses unknown, deleted and conflicting accounts with plain messages", async () => {
    const { admin, addUser } = await setup();
    const off = await addUser({ clerk: "user_off", status: "disabled" });
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    await addUser({ clerk: "user_other", email: "other@example.com" });
    await expect(admin.mutation(api.proPasses.grantFriendProPass, { userId: "not-an-account", operationId: opId() }))
      .rejects.toThrow(/No Moving account has that account id/);
    await expect(admin.mutation(api.proPasses.grantFriendProPass, { userId: off, operationId: opId() }))
      .rejects.toThrow(/deleted or turned off/);
    await expect(admin.mutation(api.proPasses.grantFriendProPass, { userId: friend, email: "other@example.com", operationId: opId() }))
      .rejects.toThrow(/verified on a different account/);
  });

  it("refuses the same malformed input the form refuses, with the form's words", async () => {
    const { admin } = await setup();
    await expect(admin.mutation(api.proPasses.grantFriendProPass, { email: "not-an-email", operationId: opId() }))
      .rejects.toThrow(/That email address does not look right/);
    await expect(admin.mutation(api.proPasses.grantFriendProPass, { email: "a@example.com", durationDays: 0, operationId: opId() }))
      .rejects.toThrow(/whole number of days/);
  });
});

describe("giving Pro past history and by Clerk id", () => {
  it("a long history of ended passes never blocks a new grant", async () => {
    const { t, admin, adminId, addUser, proFor } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i += 1) {
        await ctx.db.insert("proPasses", {
          email: "friend@example.com", userId: String(friend), durationDays: 1, note: null, grantedBy: String(adminId),
          grantedAt: NOW - 400 * DAY_MS, expiresAt: NOW - 399 * DAY_MS, revokedAt: i % 2 ? NOW - 399 * DAY_MS : null,
        });
      }
    });
    const result = await admin.mutation(api.proPasses.grantFriendProPass, { userId: friend, operationId: opId() });
    expect(result.action).toBe("create");
    expect((await proFor(friend))?.id).toBe(result.pass.id);
    const again = await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    expect(again.action).toBe("extend");
  });

  it("accepts the Clerk user id the form's placeholder suggests, and binds the Moving account", async () => {
    const { admin, addUser } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    const result = await admin.mutation(api.proPasses.grantFriendProPass, { userId: "user_friend", operationId: opId() });
    expect(result.pass.userId).toBe(friend);
    await expect(admin.mutation(api.proPasses.grantFriendProPass, { userId: "user_nobody", operationId: opId() }))
      .rejects.toThrow(/No Moving account has that account id/);
  });
});

describe("Clerk sync and admin role", () => {
  it("ignores a delayed, older Clerk snapshot so a removed address stays removed", async () => {
    const { t, admin, addUser, proFor } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    await t.run(async (ctx) => {
      const pass = (await ctx.db.query("proPasses").collect())[0];
      await ctx.db.patch(pass._id, { userId: null });
    });
    await t.mutation(internal.clerkUsers.upsertFromWebhook, { clerkUserId: "user_friend", email: "friend@example.com", verifiedEmails: [], sourceUpdatedAt: 200 });
    expect(await proFor(friend)).toBeNull();
    await t.mutation(internal.clerkUsers.upsertFromWebhook, { clerkUserId: "user_friend", email: "friend@example.com", verifiedEmails: ["friend@example.com"], sourceUpdatedAt: 100 });
    expect(await proFor(friend)).toBeNull();
    await t.mutation(internal.clerkUsers.upsertFromWebhook, { clerkUserId: "user_friend", email: "friend@example.com", verifiedEmails: ["friend@example.com"], sourceUpdatedAt: 300 });
    expect(await proFor(friend)).not.toBeNull();
  });

  it("makes a configured admin email an admin only once Clerk has verified it", async () => {
    vi.stubEnv("ADMIN_EMAILS", "boss@example.com");
    const { t } = await setup();
    const role = (clerk: string) => t.run(async (ctx) =>
      (await ctx.db.query("users").withIndex("by_clerk_user_id", (q) => q.eq("clerkUserId", clerk)).unique())?.appRole);
    await t.mutation(internal.clerkUsers.upsertFromWebhook, { clerkUserId: "user_boss", email: "boss@example.com", verifiedEmails: [] });
    expect(await role("user_boss")).toBe("member");
    await t.mutation(internal.clerkUsers.upsertFromWebhook, { clerkUserId: "user_boss", email: "boss@example.com", verifiedEmails: ["boss@example.com"] });
    expect(await role("user_boss")).toBe("admin");
    await t.withIdentity({ ...nativeWebsiteIdentity("user_boss2", undefined, "sess_b2"), email: "boss@example.com" }).mutation(api.users.upsertCurrent, {});
    expect(await role("user_boss2")).toBe("member");
    await t.withIdentity({ ...nativeWebsiteIdentity("user_boss2", undefined, "sess_b2"), email: "boss@example.com", emailVerified: true }).mutation(api.users.upsertCurrent, {});
    expect(await role("user_boss2")).toBe("admin");
  });
});

describe("R3: freshness, proof and limits", () => {
  it("a stale Clerk snapshot can neither promote an admin nor restore an address", async () => {
    vi.stubEnv("ADMIN_EMAILS", "boss@example.com");
    const { t } = await setup();
    const role = () => t.run(async (ctx) =>
      (await ctx.db.query("users").withIndex("by_clerk_user_id", (q) => q.eq("clerkUserId", "user_boss")).unique())?.appRole);
    await t.mutation(internal.clerkUsers.upsertFromWebhook, { clerkUserId: "user_boss", email: "boss@example.com", verifiedEmails: [], sourceUpdatedAt: NOW + 300 });
    await t.mutation(internal.clerkUsers.upsertFromWebhook, { clerkUserId: "user_boss", email: "boss@example.com", verifiedEmails: ["boss@example.com"], sourceUpdatedAt: NOW + 100 });
    expect(await role()).toBe("member");
    const rows = await t.run((ctx) => ctx.db.query("accountVerifiedEmails").collect());
    expect(rows.some((row) => row.email === "boss@example.com" && row.current)).toBe(false);
  });

  it("a session token older than Clerk's newest snapshot cannot restore a removed address", async () => {
    const { t, admin, addUser, proFor } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    await t.run(async (ctx) => ctx.db.patch((await ctx.db.query("proPasses").collect())[0]._id, { userId: null }));
    await t.mutation(internal.clerkUsers.upsertFromWebhook, { clerkUserId: "user_friend", email: "friend@example.com", verifiedEmails: [], sourceUpdatedAt: NOW + 60_000 });
    expect(await proFor(friend)).toBeNull();
    const session = { ...nativeWebsiteIdentity("user_friend", undefined, "sess_friend"), email: "friend@example.com", emailVerified: true };
    await t.withIdentity(session).mutation(api.users.upsertCurrent, {});
    expect(await proFor(friend)).toBeNull();
    await t.withIdentity({ ...session, iat: Math.floor((NOW + 120_000) / 1000) }).mutation(api.users.upsertCurrent, {});
    expect(await proFor(friend)).not.toBeNull();
  });

  it("fills the ledger from Clerk's API for a member whose email was already stored", async () => {
    const { t, admin, addUser, proFor } = await setup();
    const member = await addUser({ clerk: "user_member", email: "member@example.com", verified: false });
    await admin.mutation(api.proPasses.grantFriendProPass, { email: "member@example.com", operationId: opId() });
    expect(await proFor(member)).toBeNull();
    const synced = () => t.run(async (ctx) => (await ctx.db.query("accountVerifiedEmailSyncs").collect()).length);
    expect(await synced()).toBe(0);
    await t.mutation(internal.clerkIdentity.applyVerifiedEmailAndClaim, {
      clerkUserId: "user_member", email: "member@example.com", verifiedEmails: ["member@example.com"], sourceUpdatedAt: NOW,
    });
    expect(await synced()).toBe(1);
    expect(await proFor(member)).not.toBeNull();
  });

  it("never renews an email-only pass for an account that has not verified that email", async () => {
    const { t, admin, addUser, passes, proFor, base } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    const strangerPass = await t.run((ctx) => ctx.db.insert("proPasses", { ...base, email: "stranger@example.com", userId: null }));
    const result = await admin.mutation(api.proPasses.grantFriendProPass, { userId: friend, email: "stranger@example.com", operationId: opId() });
    expect(result.action).toBe("create");
    expect(result.pass.userId).toBe(friend);
    expect(await proFor(friend)).not.toBeNull();
    const untouched = (await passes()).find((p) => p._id === strangerPass)!;
    expect(untouched).toMatchObject({ userId: null, expiresAt: base.expiresAt, revokedAt: null });
  });

  it("an address beyond 200 old ones still matches, and a snapshot still removes it", async () => {
    const { t, admin, addUser, proFor } = await setup();
    const friend = await addUser({ clerk: "user_friend" });
    await t.run(async (ctx) => {
      for (let i = 0; i < 250; i += 1) {
        await ctx.db.insert("accountVerifiedEmails", { userId: friend, email: `a${String(i).padStart(3, "0")}@example.com`, current: false, source: "clerk_webhook", verifiedAt: NOW, updatedAt: NOW });
      }
      await ctx.db.insert("accountVerifiedEmails", { userId: friend, email: "zz@example.com", current: true, source: "clerk_webhook", verifiedAt: NOW, updatedAt: NOW });
    });
    await admin.mutation(api.proPasses.grantFriendProPass, { email: "zz@example.com", operationId: opId() });
    expect(await proFor(friend)).not.toBeNull();
    await t.run(async (ctx) => {
      for (const p of await ctx.db.query("proPasses").collect()) await ctx.db.patch(p._id, { userId: null });
    });
    await t.mutation(internal.clerkUsers.upsertFromWebhook, { clerkUserId: "user_friend", verifiedEmails: [], sourceUpdatedAt: NOW });
    expect(await proFor(friend)).toBeNull();
  });
});

describe("one live pass per person", () => {
  it("+1 year adds a year past the person's latest live end and merges their passes into one", async () => {
    const { t, admin, addUser, passes, proFor, base } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    const [boundId, emailId] = await t.run(async (ctx) => [
      await ctx.db.insert("proPasses", { ...base, expiresAt: NOW + 10 * DAY_MS, email: null, userId: String(friend) }),
      await ctx.db.insert("proPasses", { ...base, expiresAt: NOW + 500 * DAY_MS, email: "friend@example.com", userId: null }),
    ]);
    const row = (await admin.query(api.proPasses.listProPasses, page)).page.find((p) => p.id === boundId)!;
    await admin.mutation(api.proPasses.extendFriendProPass, { passId: row.id, operationId: opId(), expectedRevision: row.revision, extraDays: 365 });
    const live = (await passes()).filter((p) => p.revokedAt === null);
    expect(live.map((p) => p._id)).toEqual([boundId]);
    // A year past the person's real end (the 500-day pass), not past the 10-day one clicked.
    expect(live[0].expiresAt).toBe(NOW + 865 * DAY_MS);
    expect((await passes()).find((p) => p._id === emailId)).toMatchObject({ revokedAt: NOW, foldedIntoPassId: boundId });
    const folded = (await admin.query(api.proPasses.listProPasses, page)).page.find((p) => p.id === emailId)!;
    await expect(admin.mutation(api.proPasses.regrantFriendProPass, {
      passId: folded.id, operationId: opId(), expectedRevision: folded.revision,
    })).rejects.toThrow(/combined into this person/);
    expect((await proFor(friend))?.id).toBe(boundId);
  });

  it("a merge keeps the latest end and never goes past the year 2500", async () => {
    const { t, admin, addUser, passes, base } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    const boundId = await t.run(async (ctx) => {
      await ctx.db.insert("proPasses", { ...base, expiresAt: MAX_PRO_PASS_TIME_MS, email: "friend@example.com", userId: null });
      return ctx.db.insert("proPasses", { ...base, expiresAt: NOW + 10 * DAY_MS, email: null, userId: String(friend) });
    });
    const row = (await admin.query(api.proPasses.listProPasses, page)).page.find((p) => p.id === boundId)!;
    await admin.mutation(api.proPasses.extendFriendProPass, { passId: row.id, operationId: opId(), expectedRevision: row.revision, extraDays: 365 });
    const live = (await passes()).filter((p) => p.revokedAt === null);
    expect(live.map((p) => p._id)).toEqual([boundId]);
    expect(live[0].expiresAt).toBe(MAX_PRO_PASS_TIME_MS);
  });
});

describe("ending Pro", () => {
  it("revoking one pass ends every live pass for that person at once, both bound and email-only", async () => {
    const { t, admin, addUser, passes, proFor, base } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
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
    const { t, admin, addUser, proFor, base } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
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
    expect(retry.action).toBe("revoke");
    expect((await proFor(friend))?.id).toBe(emailId);
  });

  it("finds the live pass behind 120 ended ones through the live index", async () => {
    const { t, adminId, addUser, proFor } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    const history = { email: null, userId: String(friend), durationDays: 1, note: null, grantedBy: String(adminId) };
    const liveId = await t.run(async (ctx) => {
      for (let i = 0; i < 120; i += 1) {
        await ctx.db.insert("proPasses", { ...history, grantedAt: NOW - 400 * DAY_MS, expiresAt: NOW - 399 * DAY_MS, revokedAt: i % 2 ? NOW - DAY_MS : null });
      }
      return ctx.db.insert("proPasses", { ...history, grantedAt: NOW, expiresAt: NOW + DAY_MS, revokedAt: null });
    });
    expect((await proFor(friend))?.id).toBe(String(liveId));
  });

  it("a turned-off account never has Pro from a pass; its pass can be managed but still gives none", async () => {
    const { t, admin, addUser, proFor } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    await admin.mutation(api.proPasses.grantFriendProPass, { userId: friend, operationId: opId() });
    await t.run((ctx) => ctx.db.patch(friend, { status: "disabled" }));
    expect(await proFor(friend)).toBeNull();
    // The card shows +1 year on this row, so the server accepts it (it never shows a refused button).
    const row = (await admin.query(api.proPasses.listProPasses, page)).page[0];
    const extended = await admin.mutation(api.proPasses.extendFriendProPass, { passId: row.id, operationId: opId(), expectedRevision: row.revision, extraDays: 365 });
    expect(extended.action).toBe("extend");
    expect(await proFor(friend)).toBeNull();
    // A new grant to it is still refused.
    await expect(admin.mutation(api.proPasses.grantFriendProPass, { userId: friend, operationId: opId() })).rejects.toThrow(/deleted or turned off/);
  });
});

describe("counts match the list", () => {
  async function seedFour() {
    const s = await setup();
    const base = { userId: null, note: null, grantedBy: String(s.adminId), durationDays: 365 };
    await s.t.run(async (ctx) => {
      await ctx.db.insert("proPasses", { ...base, email: "a@example.com", grantedAt: NOW - DAY_MS, expiresAt: NOW + 200 * DAY_MS, revokedAt: null });
      await ctx.db.insert("proPasses", { ...base, email: "b@example.com", grantedAt: NOW - 2 * DAY_MS, expiresAt: NOW + 10 * DAY_MS, revokedAt: null });
      await ctx.db.insert("proPasses", { ...base, email: "c@example.com", grantedAt: NOW - 3 * DAY_MS, expiresAt: NOW - DAY_MS, revokedAt: null });
      await ctx.db.insert("proPasses", { ...base, email: "d@example.com", grantedAt: NOW - 4 * DAY_MS, expiresAt: NOW + 50 * DAY_MS, revokedAt: NOW - DAY_MS });
    });
    return s;
  }
  const FILTERS = ["all", "live", "active", "expiring_soon", "expired", "revoked"] as const;

  it("every chip counts exactly the rows its filter lists", async () => {
    const { admin, list } = await seedFour();
    const counts = await admin.query(api.proPasses.countProPasses, {});
    expect(counts.exact).toBe(true);
    for (const status of FILTERS) expect((await list(status)).length, status).toBe(counts.counts[status]);
    expect(counts.counts).toMatchObject({ all: 4, live: 2, active: 1, expiring_soon: 1, expired: 1, revoked: 1 });
  });

  it("with a search, every chip counts the search's rows", async () => {
    const { admin, list } = await seedFour();
    const counts = await admin.query(api.proPasses.countProPasses, { search: "b@" });
    for (const status of FILTERS) expect((await list(status, "b@")).length, status).toBe(counts.counts[status]);
    expect(counts.counts).toMatchObject({ all: 1, live: 1, expiring_soon: 1, active: 0, expired: 0, revoked: 0 });
    expect(counts.total).toBe(1);
  });

  it("names the next moment a pass turns Expiring soon or ends, for the card's refresh timer", async () => {
    const { admin } = await seedFour();
    const counts = await admin.query(api.proPasses.countProPasses, {});
    // b@ ends in 10 days (already Expiring soon); a@ turns Expiring soon in 170 days.
    expect(counts.nextBoundaryAt).toBe(NOW + 10 * DAY_MS);
    vi.setSystemTime(NOW + 11 * DAY_MS);
    const later = await admin.query(api.proPasses.countProPasses, { asOf: Date.now() });
    expect(later.nextBoundaryAt).toBe(NOW + 170 * DAY_MS);
    expect(later.counts).toMatchObject({ live: 1, expired: 2 });
  });
});

describe("account deletion", () => {
  async function seedFriendWithPasses() {
    const s = await setup();
    const friend = await s.addUser({ clerk: "user_friend", email: "friend@example.com" });
    const other = await s.addUser({ clerk: "user_other", email: "other@example.com" });
    const grantOp = opId();
    const bound = await s.admin.mutation(api.proPasses.grantFriendProPass, { userId: friend, note: "Close friend", operationId: grantOp });
    // A pending email pass and another account's pass that carries the friend's email as a label.
    const [pendingId, otherId] = await s.t.run(async (ctx) => [
      await ctx.db.insert("proPasses", { ...s.base, expiresAt: NOW - DAY_MS, email: "friend@example.com", userId: null, note: "Pending", revokedReason: "old reason" }),
      await ctx.db.insert("proPasses", { ...s.base, email: "friend@example.com", userId: String(other) }),
      // An organization membership, and its receipt, carrying the raw Clerk id.
      await ctx.db.insert("auditLogs", {
        actorType: "webhook", category: "auth", action: "clerk_organization_membership.created", objectTable: "clerkOrganizationMemberships",
        objectId: await ctx.db.insert("clerkOrganizationMemberships", {
          clerkOrganizationMembershipId: "orgmem_1", clerkOrganizationId: "org_1", clerkUserId: "user_friend", userId: friend,
          rawRole: "org:member", status: "active", createdAt: NOW, updatedAt: NOW,
        }),
        metadata: { clerkOrganizationId: "org_1", clerkUserId: "user_friend" }, createdAt: NOW,
      } as never),
      // An older Clerk receipt that still carries the raw Clerk id and email.
      await ctx.db.insert("auditLogs", {
        actorType: "webhook", category: "auth", action: "clerk_user.updated", objectTable: "users", objectId: friend,
        metadata: { clerkUserId: "user_friend", email: "friend@example.com" }, createdAt: NOW,
      } as never),
    ]);
    return { ...s, friend, other, grantOp, boundId: bound.pass.id, pendingId, otherId };
  }

  async function expectErased(s: Awaited<ReturnType<typeof seedFriendWithPasses>>) {
    await drain(s.t);
    const left = await s.passes();
    expect(left.map((p) => String(p._id))).toEqual([String(s.otherId)]);
    expect(left[0]).toMatchObject({ email: null, userId: String(s.other) });
    expect(JSON.stringify(left)).not.toContain("friend@example.com");
    const receipts = await s.t.run((ctx) => ctx.db.query("auditLogs").collect());
    expect(JSON.stringify(receipts)).not.toContain("friend@example.com");
    expect(JSON.stringify(receipts)).not.toContain("user_friend");
    const passReceipts = receipts.filter((r) => r.action.startsWith("pro_pass."));
    expect(passReceipts.length).toBeGreaterThan(0);
    expect(passReceipts.some((r) => r.objectId === s.boundId)).toBe(false);
    const jobs = await s.t.run((ctx) => ctx.db.query("proPassErasureJobs").collect());
    expect(jobs.every((job) => job.status === "done" && job.emails.length === 0 && !job.clerkSubject)).toBe(true);
    expect(jobs[0]).toMatchObject({ deletedPassCount: 2, redactedPassCount: 1 });
    expect(await s.t.run((ctx) => ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", s.friend)).collect())).toEqual([]);
    // Replaying the original grant can never bring Pro back.
    await expect(s.admin.mutation(api.proPasses.grantFriendProPass, { userId: s.friend, operationId: s.grantOp }))
      .rejects.toThrow(/already made.*erased/);
    // Nothing left to give again: the row is gone, so the button is gone and the server refuses.
    await expect(s.admin.mutation(api.proPasses.regrantFriendProPass, { passId: s.boundId, operationId: opId(), expectedRevision: "x" }))
      .rejects.toThrow(/no longer exists/);
    // A grant that lands afterwards for the same email never reaches the deleted account.
    await s.admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    const late = (await s.passes()).find((p) => p.email === "friend@example.com")!;
    expect(late.userId).toBeNull();
    await s.t.run((ctx) => ctx.db.patch(s.friend, { email: "friend@example.com", status: "active" }));
    expect(await s.proFor(s.friend)).toBeNull();
    await expect(s.admin.mutation(api.proPasses.grantFriendProPass, { userId: s.friend, operationId: opId() }))
      .rejects.toThrow(/deleted or turned off/);
  }

  it("the person's own deletion erases their passes, notes, reasons and receipt links", async () => {
    const s = await seedFriendWithPasses();
    const person = s.t.withIdentity(nativeWebsiteIdentity("user_friend", undefined, "sess_friend"));
    const requestId = await person.mutation(api.accountPrivacy.requestAccountDeletion, {});
    await person.mutation(api.accountPrivacy.completeAccountDeletion, { requestId, confirmation: ACCOUNT_DELETION_CONFIRMATION });
    expect((await s.userDoc(s.friend)).status).toBe("disabled");
    // The deletion committed before any pass was touched; erasure follows in steps.
    expect(await s.t.run((ctx) => ctx.db.query("accountDeletionTombstones").collect())).toHaveLength(1);
    expect(await s.proFor(s.friend)).toBeNull();
    // Neither a still-valid sign-in token nor a late Clerk update brings the account back.
    await expect(person.mutation(api.users.upsertCurrent, {})).rejects.toThrow(/deleted/);
    expect(await s.t.mutation(internal.clerkUsers.upsertFromWebhook, { clerkUserId: "user_friend", email: "friend@example.com", verifiedEmails: ["friend@example.com"] }))
      .toBeNull();
    const after = await s.userDoc(s.friend);
    expect(after.status).toBe("disabled");
    expect(after.email).toBeUndefined();
    await expectErased(s);
  });

  it("a Clerk user.deleted webhook erases them the same way, and a late update cannot undo it", async () => {
    const s = await seedFriendWithPasses();
    await s.t.mutation(internal.clerkUsers.disableFromWebhook, { clerkUserId: "user_friend" });
    const late = await s.t.mutation(internal.clerkUsers.upsertFromWebhook, {
      clerkUserId: "user_friend", email: "friend@example.com", verifiedEmails: ["friend@example.com"],
    });
    expect(late).toBeNull();
    expect((await s.userDoc(s.friend)).status).toBe("disabled");
    await expectErased(s);
    const tombstones = await s.t.run((ctx) => ctx.db.query("accountDeletionTombstones").collect());
    expect(JSON.stringify(tombstones)).not.toContain("user_friend");
    expect(JSON.stringify(await s.t.run((ctx) => ctx.db.query("users").collect()))).not.toContain("user_friend");
    expect(JSON.stringify(await s.t.run((ctx) => ctx.db.query("clerkOrganizationMemberships").collect()))).not.toContain("user_friend");
    // A late membership event cannot write the raw id back either.
    await s.t.mutation(internal.clerkUsers.upsertOrganizationMembershipFromWebhook, {
      clerkOrganizationMembershipId: "orgmem_2", clerkOrganizationId: "org_1", clerkUserId: "user_friend", rawRole: "org:member",
    });
    expect(JSON.stringify(await s.t.run((ctx) => ctx.db.query("clerkOrganizationMemberships").collect()))).not.toContain("user_friend");
    // A still-valid sign-in token cannot recreate the account.
    await expect(s.t.withIdentity(nativeWebsiteIdentity("user_friend", undefined, "sess_late")).mutation(api.users.upsertCurrent, {}))
      .rejects.toThrow(/deleted/);
  });

  it("a Clerk deletion for someone Moving never saw still blocks a late create", async () => {
    const { t } = await setup();
    await t.mutation(internal.clerkUsers.disableFromWebhook, { clerkUserId: "user_ghost" });
    expect(await t.mutation(internal.clerkUsers.upsertFromWebhook, { clerkUserId: "user_ghost", email: "ghost@example.com" })).toBeNull();
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    expect(users.some((u) => u.clerkUserId === "user_ghost")).toBe(false);
    expect(JSON.stringify(await t.run((ctx) => ctx.db.query("accountDeletionTombstones").collect()))).not.toContain("user_ghost");
  });

  it("erases in steps of at most 100 rows, and schedules nothing but the job id", async () => {
    const s = await seedFriendWithPasses();
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 250; i += 1) {
        await ctx.db.insert("auditLogs", {
          actorType: "user", category: "admin", action: "pro_pass.extend", objectTable: "proPasses", objectId: s.boundId, createdAt: NOW,
        } as never);
      }
    });
    await s.t.mutation(internal.clerkUsers.disableFromWebhook, { clerkUserId: "user_friend" });
    const scheduled = await s.t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(scheduled.length).toBeGreaterThan(0);
    for (const job of scheduled) expect(Object.keys(job.args[0] as object)).toEqual(["jobId"]);
    expect(JSON.stringify(scheduled)).not.toContain("friend@example.com");

    const [job] = await s.t.run((ctx) => ctx.db.query("proPassErasureJobs").collect());
    await s.t.mutation(internal.proPasses.runProPassErasureStep, { jobId: job._id });
    const unlinked = await s.t.run(async (ctx) =>
      (await ctx.db.query("auditLogs").collect()).filter((r) => r.action.startsWith("pro_pass.") && r.objectId === undefined).length);
    // Each receipt is deleted and written again (two writes), so one step handles half as many.
    expect(unlinked).toBe(PRO_PASS_ERASE_STEP_ROWS / 2);
    expect((await s.t.run((ctx) => ctx.db.get(job._id)))?.status).toBe("pending");
    await expectErased(s);
  });

  it("leaves a pass given after the deletion alone, and sweeps every verified address however many", async () => {
    const s = await seedFriendWithPasses();
    await s.t.run(async (ctx) => {
      // Sixty addresses it verified and later stopped verifying (after the old pass was created).
      for (let i = 0; i < 60; i += 1) {
        await ctx.db.insert("accountVerifiedEmails", {
          userId: s.friend, email: `old${i}@example.com`, current: false, source: "clerk_webhook", verifiedAt: NOW, updatedAt: NOW + 500,
        });
      }
      await ctx.db.insert("proPasses", { ...s.base, email: "old59@example.com", userId: null });
    });
    await s.t.mutation(internal.clerkUsers.disableFromWebhook, { clerkUserId: "user_friend" });
    vi.setSystemTime(NOW + 1000);
    const fresh = await s.admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    await drain(s.t);
    const left = await s.passes();
    expect(left.map((p) => String(p._id)).sort()).toEqual([String(s.otherId), fresh.pass.id].sort());
    expect(left.some((p) => p.email === "old59@example.com")).toBe(false);
    expect(await s.t.run((ctx) => ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", s.friend)).collect())).toEqual([]);
  });

  it("a grant right after deletion is a new pass: it never renews the pass being erased, and erasure leaves it", async () => {
    const s = await seedFriendWithPasses();
    const doomed = await s.t.run((ctx) => ctx.db.insert("proPasses", { ...s.base, email: "friend@example.com", userId: null }));
    await s.t.mutation(internal.clerkUsers.disableFromWebhook, { clerkUserId: "user_friend" });
    // Same millisecond as the deletion: only the erasure epoch decides.
    const fresh = await s.admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    expect(fresh.action).toBe("create");
    expect(fresh.pass.id).not.toBe(String(doomed));
    // The pass being erased leaves the list and the counts at once, so no refused button shows.
    const rows = (await s.admin.query(api.proPasses.listProPasses, page)).page;
    expect(rows.some((p) => p.id === String(doomed))).toBe(false);
    expect(rows.some((p) => p.id === fresh.pass.id)).toBe(true);
    expect((await s.admin.query(api.proPasses.countProPasses, {})).counts.all).toBe(rows.length);
    // A stale page or direct call is still refused.
    await expect(s.admin.mutation(api.proPasses.extendFriendProPass, { passId: String(doomed), operationId: opId(), expectedRevision: "stale", extraDays: 365 }))
      .rejects.toThrow(/being erased/);
    await drain(s.t);
    const left = (await s.passes()).map((p) => String(p._id));
    expect(left).toContain(fresh.pass.id);
    expect(left).not.toContain(String(doomed));
  });

  it("sweeps every organization membership and its receipts, however many", async () => {
    const s = await setup();
    const friend = await s.addUser({ clerk: "user_friend", email: "friend@example.com" });
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 120; i += 1) {
        const membershipId = await ctx.db.insert("clerkOrganizationMemberships", {
          clerkOrganizationMembershipId: `orgmem_${i}`, clerkOrganizationId: `org_${i}`, clerkUserId: "user_friend", userId: friend,
          rawRole: "org:member", status: "active", createdAt: NOW, updatedAt: NOW,
        });
        for (let r = 0; r < 3; r += 1) {
          await ctx.db.insert("auditLogs", {
            actorType: "webhook", category: "auth", action: "clerk_organization_membership.updated", objectTable: "clerkOrganizationMemberships",
            objectId: membershipId, metadata: { clerkUserId: "user_friend" }, createdAt: NOW,
          } as never);
        }
      }
    });
    await s.t.mutation(internal.clerkUsers.disableFromWebhook, { clerkUserId: "user_friend" });
    // One membership per step (a Convex function may paginate once), so allow plenty of steps.
    // convex-test accepts maxIterations at runtime though its type omits it.
    const finishAll = s.t.finishAllScheduledFunctions as (advanceTimers: () => void, maxIterations?: number) => Promise<void>;
    await finishAll(vi.runAllTimers, 1000);
    expect(JSON.stringify(await s.t.run((ctx) => ctx.db.query("clerkOrganizationMemberships").collect()))).not.toContain("user_friend");
    expect(JSON.stringify(await s.t.run((ctx) => ctx.db.query("auditLogs").collect()))).not.toContain("user_friend");
    expect(JSON.stringify(await s.t.run((ctx) => ctx.db.query("proPassErasureJobs").collect()))).not.toContain("user_friend");
  });
});

describe("R4: ownership, legacy deletions, one pass per person, limits and retries", () => {
  it("erases email passes only through addresses the deleted account verified, and only those created while it did", async () => {
    const s = await setup();
    // Someone else's pending pass, for an address the deleting account only typed in (never verified).
    const victim = await s.t.run((ctx) => ctx.db.insert("proPasses", { ...s.base, email: "victim@example.com", userId: null }));
    const attacker = await s.addUser({ clerk: "user_attacker", email: "victim@example.com", verified: false });
    // An address the account stopped verifying before a pass for it was created: that pass is someone else's.
    await s.t.run((ctx) => ctx.db.insert("accountVerifiedEmails", {
      userId: attacker, email: "moved@example.com", current: false, source: "clerk_webhook", verifiedAt: NOW - 2000, updatedAt: NOW - 1000,
    }));
    const moved = await s.t.run((ctx) => ctx.db.insert("proPasses", { ...s.base, email: "moved@example.com", userId: null }));
    await s.t.mutation(internal.clerkUsers.disableFromWebhook, { clerkUserId: "user_attacker" });
    await drain(s.t);
    const left = (await s.passes()).map((p) => String(p._id));
    expect(left).toContain(String(victim));
    expect(left).toContain(String(moved));
    expect(await s.t.run((ctx) => ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", attacker)).collect())).toEqual([]);
  });

  it("promotes an admin when Clerk newly verifies the address already stored, and ignores an older read", async () => {
    vi.stubEnv("ADMIN_EMAILS", "boss@example.com");
    const { t, addUser, userDoc } = await setup();
    const boss = await addUser({ clerk: "user_boss", email: "boss@example.com", verified: false });
    const apply = (verifiedEmails: string[], sourceUpdatedAt: number) =>
      t.mutation(internal.clerkIdentity.applyVerifiedEmailAndClaim, { clerkUserId: "user_boss", email: "boss@example.com", verifiedEmails, sourceUpdatedAt });
    await apply([], NOW + 500);
    expect((await userDoc(boss)).appRole).toBe("member");
    // An older Backend API read that still listed the address is ignored entirely.
    await apply(["boss@example.com"], NOW + 100);
    expect((await userDoc(boss)).appRole).toBe("member");
    await apply(["boss@example.com"], NOW + 900);
    expect((await userDoc(boss)).appRole).toBe("admin");
  });

  it("recognizes an account deleted before tombstones existed: a late Clerk event or token never reactivates it", async () => {
    const { t, addUser, userDoc } = await setup();
    const legacy = await t.run((ctx) => ctx.db.insert("users", {
      clerkUserId: "user_legacy", name: "Deleted user", appRole: "member", status: "disabled", createdAt: NOW, updatedAt: NOW, lastSeenAt: NOW,
    }));
    const late = await t.mutation(internal.clerkUsers.upsertFromWebhook, {
      clerkUserId: "user_legacy", email: "legacy@example.com", verifiedEmails: ["legacy@example.com"], sourceUpdatedAt: NOW + 1000,
    });
    expect(late).toBeNull();
    const row = await userDoc(legacy);
    expect(row.status).toBe("disabled");
    expect(row.email).toBeUndefined();
    expect(row.clerkUserId).not.toBe("user_legacy");
    expect(await t.run((ctx) => ctx.db.query("accountDeletionTombstones").collect())).toHaveLength(1);
    await expect(t.withIdentity(nativeWebsiteIdentity("user_legacy", undefined, "sess_legacy")).mutation(api.users.upsertCurrent, {}))
      .rejects.toThrow(/deleted/);
    // A legacy Moving deletion (completed request) is recognized too, without the anonymized name.
    const moving = await addUser({ clerk: "user_moving_legacy", status: "disabled" });
    await t.run((ctx) => ctx.db.insert("accountDeletionRequests", { userId: moving, status: "completed", requestedAt: NOW, scheduledDeletionAt: NOW, completedAt: NOW }));
    await t.mutation(internal.clerkUsers.upsertFromWebhook, { clerkUserId: "user_moving_legacy", email: "m@example.com", verifiedEmails: ["m@example.com"] });
    expect((await userDoc(moving)).status).toBe("disabled");
    expect(await t.run((ctx) => ctx.db.query("accountDeletionTombstones").collect())).toHaveLength(2);
  });

  it("verifying an address that has its own pass merges the account's live passes into one bound pass", async () => {
    const { t, addUser, base, passes, proFor } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    await t.run(async (ctx) => {
      await ctx.db.insert("proPasses", { ...base, email: null, userId: String(friend), expiresAt: NOW + 100 * DAY_MS });
      await ctx.db.insert("proPasses", { ...base, email: "new@example.com", userId: null, expiresAt: NOW + 300 * DAY_MS });
    });
    await t.mutation(internal.clerkUsers.upsertFromWebhook, {
      clerkUserId: "user_friend", email: "friend@example.com", verifiedEmails: ["friend@example.com", "new@example.com"], sourceUpdatedAt: NOW + 1,
    });
    const live = (await passes()).filter((p) => p.revokedAt === null);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ userId: String(friend), expiresAt: NOW + 300 * DAY_MS });
    expect((await passes()).find((p) => p.revokedAt !== null)?.foldedIntoPassId).toBe(live[0]._id);
    expect((await proFor(friend))?.id).toBe(String(live[0]._id));
  });

  it("an address verified on two accounts belongs to neither: no Pro from its email pass, no grant without the account, no cross-account changes", async () => {
    const { t, admin, addUser, base, passes, proFor } = await setup();
    const a = await addUser({ clerk: "user_a", email: "a@example.com" });
    const b = await addUser({ clerk: "user_b", email: "b@example.com" });
    const shared = (userId: Id<"users">) => ({ userId, email: "shared@example.com", current: true, source: "clerk_webhook" as const, verifiedAt: NOW, updatedAt: NOW });
    const [sharedPass, bPass] = await t.run(async (ctx) => {
      await ctx.db.insert("accountVerifiedEmails", shared(a));
      await ctx.db.insert("accountVerifiedEmails", shared(b));
      return [
        await ctx.db.insert("proPasses", { ...base, email: "shared@example.com", userId: null }),
        await ctx.db.insert("proPasses", { ...base, email: null, userId: String(b) }),
      ];
    });
    expect(await proFor(a)).toBeNull();
    expect((await proFor(b))?.id).toBe(String(bPass));
    await expect(admin.mutation(api.proPasses.grantFriendProPass, { email: "shared@example.com", operationId: opId() }))
      .rejects.toThrow(/more than one Moving account/);
    // Extending the shared pass touches only that pass: B's own pass stays live.
    const row = (await admin.query(api.proPasses.listProPasses, page)).page.find((p) => p.id === String(sharedPass))!;
    await admin.mutation(api.proPasses.extendFriendProPass, { passId: row.id, operationId: opId(), expectedRevision: row.revision, extraDays: 365 });
    expect((await passes()).find((p) => p._id === bPass)?.revokedAt).toBeNull();
    expect((await passes()).find((p) => p._id === sharedPass)?.userId).toBeNull();
    // Naming the account settles it.
    const named = await admin.mutation(api.proPasses.grantFriendProPass, { userId: a, email: "shared@example.com", operationId: opId() });
    expect(named.pass.userId).toBe(a);
    expect(await proFor(a)).not.toBeNull();
  });

  it("refuses a change whose linked passes are too many to read, and changes nothing", async () => {
    const { t, admin, addUser, base, passes } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    const boundId = await t.run(async (ctx) => {
      for (let i = 0; i < 51; i += 1) await ctx.db.insert("proPasses", { ...base, email: "friend@example.com", userId: null, expiresAt: NOW + (10 + i) * DAY_MS });
      return ctx.db.insert("proPasses", { ...base, email: null, userId: String(friend) });
    });
    const before = JSON.stringify(await passes());
    const row = (await admin.query(api.proPasses.listProPasses, page)).page.find((p) => p.id === String(boundId))!;
    await expect(admin.mutation(api.proPasses.extendFriendProPass, { passId: row.id, operationId: opId(), expectedRevision: row.revision, extraDays: 365 }))
      .rejects.toThrow(/too many passes or addresses/);
    expect(JSON.stringify(await passes())).toBe(before);
    expect(() => new ProPassReads(2).spend(3)).toThrow(/too many passes or addresses/);
  });

  it("binds an operation id to its request: the same id with another request is refused", async () => {
    const { admin, passes } = await setup();
    const id = opId();
    await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: id });
    await expect(admin.mutation(api.proPasses.grantFriendProPass, { email: "other@example.com", operationId: id }))
      .rejects.toThrow(/already used for a different change/);
    const row = (await admin.query(api.proPasses.listProPasses, page)).page[0];
    await expect(admin.mutation(api.proPasses.extendFriendProPass, { passId: row.id, operationId: id, expectedRevision: row.revision, extraDays: 365 }))
      .rejects.toThrow(/already used for a different change/);
    expect(await passes()).toHaveLength(1);
    expect((await passes())[0].expiresAt).toBe(NOW + 365 * DAY_MS);
  });
});

describe("R4b: stale revoke, fresh Clerk reads, sequential verification, notes, bounded counts", () => {
  it("revoking a pass that is being erased never ends the fresh pass given to the same email after the deletion", async () => {
    const s = await setup();
    const friend = await s.addUser({ clerk: "user_friend", email: "friend@example.com" });
    const doomed = await s.t.run((ctx) => ctx.db.insert("proPasses", { ...s.base, email: "friend@example.com", userId: null }));
    const staleRow = (await s.admin.query(api.proPasses.listProPasses, page)).page.find((p) => p.id === String(doomed))!;
    await s.t.mutation(internal.clerkUsers.disableFromWebhook, { clerkUserId: "user_friend" });
    void friend;
    const fresh = await s.admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    expect(fresh.pass.id).not.toBe(String(doomed));
    await s.admin.mutation(api.proPasses.revokeFriendProPass, { passId: staleRow.id, operationId: opId(), expectedRevision: staleRow.revision });
    expect((await s.passes()).find((p) => String(p._id) === fresh.pass.id)?.revokedAt).toBeNull();
  });

  it("records every Clerk read, so the app re-reads Clerk when the last read is old even after a stored email", async () => {
    const { t, addUser } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com", verified: false });
    const bootstrap = () => t.withIdentity(nativeWebsiteIdentity("user_friend", undefined, "sess_friend")).query(api.moves.workspaceBootstrap, {});
    expect((await bootstrap())?.user?.verifiedEmailsCheckedAt).toBeNull();
    const apply = (verifiedEmails: string[], sourceUpdatedAt: number) =>
      t.mutation(internal.clerkIdentity.applyVerifiedEmailAndClaim, { clerkUserId: "user_friend", email: "friend@example.com", verifiedEmails, sourceUpdatedAt });
    await apply(["friend@example.com"], NOW + 500);
    expect((await bootstrap())?.user?.verifiedEmailsCheckedAt).toBe(NOW);
    // A later read that changes nothing (same or older Clerk updated_at) still counts as a read.
    vi.setSystemTime(NOW + 20 * 60 * 1000);
    await apply(["friend@example.com"], NOW + 100);
    expect((await bootstrap())?.user?.verifiedEmailsCheckedAt).toBe(NOW + 20 * 60 * 1000);
    // And a newer read removes an address Clerk no longer lists.
    await apply([], NOW + 900);
    const rows = await t.run((ctx) => ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", friend)).collect());
    expect(rows.every((row) => !row.current)).toBe(true);
  });

  it("addresses verified one snapshot at a time still leave the account one bound pass", async () => {
    const { t, addUser, base, passes, proFor } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com", verified: false });
    await t.run(async (ctx) => {
      await ctx.db.insert("proPasses", { ...base, email: "x@example.com", userId: null, expiresAt: NOW + 100 * DAY_MS });
      await ctx.db.insert("proPasses", { ...base, email: "y@example.com", userId: null, expiresAt: NOW + 200 * DAY_MS });
    });
    const snapshot = (verifiedEmails: string[], at: number) =>
      t.mutation(internal.clerkUsers.upsertFromWebhook, { clerkUserId: "user_friend", email: "friend@example.com", verifiedEmails, sourceUpdatedAt: at });
    await snapshot(["x@example.com"], NOW + 1);
    await snapshot(["x@example.com", "y@example.com"], NOW + 2);
    const live = (await passes()).filter((p) => p.revokedAt === null);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ userId: String(friend), expiresAt: NOW + 200 * DAY_MS });
    expect((await proFor(friend))?.id).toBe(String(live[0]._id));
  });

  it("a blank note on a renewing grant keeps the note, and an omitted note differs from null for retries", async () => {
    const { admin, passes } = await setup();
    await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", note: "Beta tester", operationId: opId() });
    // The card sends null for a blank note.
    const renewed = await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", note: null, operationId: opId() });
    expect(renewed.action).toBe("extend");
    expect((await passes())[0].note).toBe("Beta tester");
    const id = opId();
    const row = (await admin.query(api.proPasses.listProPasses, page)).page[0];
    await admin.mutation(api.proPasses.revokeFriendProPass, { passId: row.id, operationId: opId(), expectedRevision: row.revision });
    const ended = (await admin.query(api.proPasses.listProPasses, page)).page[0];
    await admin.mutation(api.proPasses.regrantFriendProPass, { passId: ended.id, operationId: id, expectedRevision: ended.revision, durationDays: 365 });
    await expect(admin.mutation(api.proPasses.regrantFriendProPass, { passId: ended.id, operationId: id, expectedRevision: ended.revision, durationDays: 365, note: null }))
      .rejects.toThrow(/already used for a different change/);
    expect((await passes())[0].note).toBe("Beta tester");
  });

  it("the counts stay within Convex's read limits however many passes were made around a deletion", async () => {
    const s = await setup();
    await s.addUser({ clerk: "user_friend", email: "friend@example.com" });
    // Made well before the deletion: hidden with no epoch read at all.
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 100; i += 1) await ctx.db.insert("proPasses", { ...s.base, email: "friend@example.com", userId: null });
    });
    vi.setSystemTime(NOW + 5 * 60 * 1000);
    await s.t.mutation(internal.clerkUsers.disableFromWebhook, { clerkUserId: "user_friend" });
    let counts = await s.admin.query(api.proPasses.countProPasses, {});
    expect(counts.exact).toBe(true);
    expect(counts.counts.all).toBe(0);
    // Hundreds made right at the deletion each need their epoch: the count stops as capped instead of failing.
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 600; i += 1) await ctx.db.insert("proPasses", { ...s.base, email: "friend@example.com", userId: null });
    });
    counts = await s.admin.query(api.proPasses.countProPasses, {});
    expect(counts.exact).toBe(false);
    expect(counts.cappedBy).toBe("rows");
    expect((await s.admin.query(api.proPasses.listProPasses, page)).page.length).toBeLessThanOrEqual(50);
  });
});

describe("R5: fresh ownership, reactivation, no-op operation ids, late membership receipts", () => {
  it("an email gift never binds to a holder Clerk has not confirmed recently; a fresh read binds it to the real holder", async () => {
    const { t, admin, addUser, passes, proFor } = await setup();
    const previous = await addUser({ clerk: "user_previous", email: "friend@example.com" });
    // Clerk last confirmed the address for this account a day ago; it has since moved in Clerk.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", previous).eq("email", "friend@example.com")).first())!;
      await ctx.db.patch(row._id, { verifiedAt: NOW - DAY_MS });
    });
    const gift = await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    expect(gift.pass.userId).toBeNull();
    expect((await passes())[0].userId).toBeNull();
    // A fresh Clerk read: the address is gone from the previous holder and verified on the new one.
    await t.mutation(internal.clerkUsers.upsertFromWebhook, {
      clerkUserId: "user_previous", email: "old@example.com", verifiedEmails: ["old@example.com"], sourceUpdatedAt: NOW + 1,
    });
    const current = await addUser({ clerk: "user_current", email: "other@example.com" });
    await t.mutation(internal.clerkUsers.upsertFromWebhook, {
      clerkUserId: "user_current", email: "friend@example.com", verifiedEmails: ["friend@example.com"], sourceUpdatedAt: NOW + 2,
    });
    expect(await proFor(previous)).toBeNull();
    const live = (await passes()).filter((p) => p.revokedAt === null);
    expect(live).toHaveLength(1);
    expect(live[0].userId).toBe(String(current));
    expect((await proFor(current))?.id).toBe(String(live[0]._id));
  });

  it("a recent Clerk read of an older entry still counts as fresh, so the gift binds", async () => {
    const { t, admin, addUser } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("accountVerifiedEmails").withIndex("by_user", (q) => q.eq("userId", friend).eq("email", "friend@example.com")).first())!;
      await ctx.db.patch(row._id, { verifiedAt: NOW - DAY_MS });
      await ctx.db.insert("accountVerifiedEmailSyncs", { userId: friend, sourceUpdatedAt: NOW - DAY_MS, checkedAt: NOW - 60_000 });
    });
    const gift = await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    expect(gift.pass.userId).toBe(String(friend));
  });

  it("reactivating an account merges a pass given while it was off with its bound pass", async () => {
    const { t, admin, addUser, base, passes, proFor } = await setup();
    const friend = await addUser({ clerk: "user_friend", email: "friend@example.com" });
    await t.run((ctx) => ctx.db.insert("proPasses", { ...base, email: null, userId: String(friend), expiresAt: NOW + 100 * DAY_MS }));
    await t.run((ctx) => ctx.db.patch(friend, { status: "disabled" }));
    const gift = await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    expect(gift.pass.userId).toBeNull();
    expect((await passes()).filter((p) => p.revokedAt === null)).toHaveLength(2);
    // Clerk's update reactivates the account; the address was already current.
    await t.mutation(internal.clerkUsers.upsertFromWebhook, {
      clerkUserId: "user_friend", email: "friend@example.com", verifiedEmails: ["friend@example.com"], sourceUpdatedAt: NOW + 1,
    });
    expect((await userDocStatus(t, friend))).toBe("active");
    const live = (await passes()).filter((p) => p.revokedAt === null);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ userId: String(friend), expiresAt: NOW + 365 * DAY_MS });
    expect((await proFor(friend))?.id).toBe(String(live[0]._id));
  });

  it("a successful no-op uses its operation id: a different request with that id is refused, the same one replays", async () => {
    const { admin, passes } = await setup();
    await admin.mutation(api.proPasses.grantFriendProPass, { email: "friend@example.com", operationId: opId() });
    const row = (await admin.query(api.proPasses.listProPasses, page)).page[0];
    await admin.mutation(api.proPasses.revokeFriendProPass, { passId: row.id, operationId: opId(), expectedRevision: row.revision });
    const ended = (await admin.query(api.proPasses.listProPasses, page)).page[0];
    const noopId = opId();
    const noop = await admin.mutation(api.proPasses.revokeFriendProPass, { passId: ended.id, operationId: noopId, expectedRevision: ended.revision });
    expect(noop.action).toBe("unchanged");
    await expect(admin.mutation(api.proPasses.regrantFriendProPass, { passId: ended.id, operationId: noopId, expectedRevision: ended.revision, durationDays: 365 }))
      .rejects.toThrow(/already used for a different change/);
    const replay = await admin.mutation(api.proPasses.revokeFriendProPass, { passId: ended.id, operationId: noopId, expectedRevision: ended.revision });
    expect(replay.action).toBe("unchanged");
    expect((await passes())[0].revokedAt).not.toBeNull();
  });

  it("a late membership deletion after erasure keeps a bare receipt, never the person's ids", async () => {
    const s = await setup();
    const friend = await s.addUser({ clerk: "user_friend", email: "friend@example.com" });
    const membershipId = await s.t.run((ctx) => ctx.db.insert("clerkOrganizationMemberships", {
      clerkOrganizationMembershipId: "orgmem_late", clerkOrganizationId: "org_late", clerkUserId: "user_friend", userId: friend,
      rawRole: "org:member", status: "active", createdAt: NOW, updatedAt: NOW,
    }));
    await s.t.mutation(internal.clerkUsers.disableFromWebhook, { clerkUserId: "user_friend" });
    await drain(s.t);
    await s.t.mutation(internal.clerkUsers.disableOrganizationMembershipFromWebhook, { clerkOrganizationMembershipId: "orgmem_late" });
    const receipts = await s.t.run((ctx) => ctx.db.query("auditLogs")
      .withIndex("by_object_time", (q) => q.eq("objectTable", "clerkOrganizationMemberships").eq("objectId", membershipId)).collect());
    expect(receipts.some((r) => r.action === "clerk_organization_membership.disabled")).toBe(true);
    expect(receipts.every((r) => r.metadata === undefined)).toBe(true);
    const all = JSON.stringify(await s.t.run((ctx) => ctx.db.query("auditLogs").collect()));
    expect(all).not.toContain("user_friend");
    expect(all).not.toContain("org_late");
  });

  it("a membership deletion while erasure is still pending writes no ids either", async () => {
    const s = await setup();
    const friend = await s.addUser({ clerk: "user_friend", email: "friend@example.com" });
    const membershipId = await s.t.run((ctx) => ctx.db.insert("clerkOrganizationMemberships", {
      clerkOrganizationMembershipId: "orgmem_mid", clerkOrganizationId: "org_mid", clerkUserId: "user_friend", userId: friend,
      rawRole: "org:member", status: "active", createdAt: NOW, updatedAt: NOW,
    }));
    await s.t.mutation(internal.clerkUsers.disableFromWebhook, { clerkUserId: "user_friend" });
    await s.t.mutation(internal.clerkUsers.disableOrganizationMembershipFromWebhook, { clerkOrganizationMembershipId: "orgmem_mid" });
    const receipt = (await s.t.run((ctx) => ctx.db.query("auditLogs")
      .withIndex("by_object_time", (q) => q.eq("objectTable", "clerkOrganizationMemberships").eq("objectId", membershipId)).collect()))
      .find((r) => r.action === "clerk_organization_membership.disabled")!;
    expect(receipt.metadata).toBeUndefined();
  });
});

async function userDocStatus(t: Awaited<ReturnType<typeof setup>>["t"], id: Id<"users">) {
  return t.run(async (ctx) => (await ctx.db.get(id))?.status);
}
