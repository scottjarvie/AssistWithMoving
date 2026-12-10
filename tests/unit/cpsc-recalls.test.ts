import { createHash } from "node:crypto";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { fetchCpscRecalls } from "../../convex/cpscRecalls";
import { CPSC_CACHE_SLOTS, CPSC_CACHE_TTL_MS } from "../../convex/cpscRecallCache";
import { CPSC_CACHE_PAYLOAD_BYTES, CPSC_MAX_RECALLS } from "../../convex/lib/cpscRecallPayload";
import schema from "../../convex/schema";
import { CPSC_ATTRIBUTION, CPSC_DISCLAIMER, normalizeCpscKeyword, officialCpscRecallUrl } from "../../shared/cpsc-recalls";

const modules = import.meta.glob("../../convex/**/*.ts");
const principal = {
  issuer: "https://cpsc-test.clerk.accounts.dev",
  subject: "user_cpsc_test",
  clientId: "cpsc-test-client",
};
const cpscNotice = (recallId = 1) => ({
  RecallID: recallId,
  RecallNumber: `260${recallId}`,
  RecallDate: `2026-01-${String(recallId).padStart(2, "0")}T00:00:00`,
  Title: "Example CPSC notice",
  URL: "https://www.cpsc.gov/Recalls/2026/example",
  Products: [{ Name: "Example heater" }],
  Hazards: [{ Name: "Risk of overheating" }],
  Remedies: [{ Name: "Contact the manufacturer for a refund" }],
});

async function seedAccount() {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", principal.issuer);
  const t = convexTest(schema, modules);
  const { userId, householdId } = await t.run(async (ctx) => {
    const now = Date.now();
    const userId = await ctx.db.insert("users", {
      clerkUserId: principal.subject, appRole: "member", status: "active",
      createdAt: now, updatedAt: now, lastSeenAt: now,
    });
    const householdId = await ctx.db.insert("households", {
      name: "Synthetic recall test household", createdByUserId: userId, ownerUserId: userId,
      createdAt: now, updatedAt: now,
    });
    await ctx.db.patch(userId, { defaultHouseholdId: householdId });
    return { userId, householdId };
  });
  const web = t.withIdentity({ subject: principal.subject, issuer: principal.issuer, sid: "sess_recall_test" });
  return { t, web, userId, householdId };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("CPSC keyword and link validation", () => {
  it("normalizes one product keyword and permits brand and model punctuation", () => {
    expect(normalizeCpscKeyword("  ＧＥ   HEATER 300-A  ")).toBe("ge heater 300-a");
    expect(normalizeCpscKeyword("Fisher-Price (crib)")).toBe("fisher-price (crib)");
    expect(normalizeCpscKeyword("a".repeat(80))).toHaveLength(80);
  });

  it.each([
    "", "x", "a".repeat(81), "123456", "12-34", "https://example.com",
    "example.com", "//localhost", "user@example.com", "heater\ncrib",
    "stroller\t", "stroller\u0000", "stroller\u2066", "crib & ProductName=heater",
    "heater 555-123-4567", "crib 123 Main Street",
  ])("refuses an invalid keyword (%j)", (input) => {
    expect(normalizeCpscKeyword(input)).toBeNull();
  });

  it.each([
    "http://www.cpsc.gov/Recalls/item", "https://www.cpsc.gov.example.test/item",
    "https://cpsc.gov@example.test/item", "https://example.test@cpsc.gov/item",
    "https://cpsc.gov:8080/item", "javascript:alert(1)", "//cpsc.gov/Recalls/item",
  ])("omits an unapproved recall link (%s)", (url) => {
    expect(officialCpscRecallUrl(url)).toBeNull();
  });

  it.each(["cpsc.gov", "www.cpsc.gov", "saferproducts.gov"])("permits HTTPS notice links at %s", (host) => {
    const url = `https://${host}/Recalls/item`;
    expect(officialCpscRecallUrl(url)).toBe(url);
  });
});

describe("CPSC upstream", () => {
  it("sends only the keyword to the fixed HTTPS origin and returns compact sorted notices", async () => {
    const fetch = vi.fn(async () => Response.json([
      ...Array.from({ length: 9 }, (_, index) => cpscNotice(index + 1)),
      { ...cpscNotice(10), URL: "https://example.test/recall" },
    ]));
    vi.stubGlobal("fetch", fetch);

    const result = await fetchCpscRecalls("heater & fan");
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(
      new URL("https://www.saferproducts.gov/RestWebServices/Recall?format=json&ProductName=heater+%26+fan"),
      expect.objectContaining({
        headers: { "User-Agent": "AssistWithMoving/1.0 (+https://movingmanifest.com)", Accept: "application/json" },
        redirect: "error",
        credentials: "omit",
        signal: expect.any(AbortSignal),
      }),
    );
    expect(result?.totalCount).toBe(10);
    expect(result?.recalls.map(({ recallId }) => recallId)).toEqual([10, 9, 8, 7, 6, 5, 4, 3]);
    expect(result?.recalls[0]).toEqual({
      recallId: 10, recallNumber: "26010", recallDate: "2026-01-10", title: "Example CPSC notice",
      product: "Example heater", hazard: "Risk of overheating", remedy: "Contact the manufacturer for a refund",
      url: null,
    });
  });

  it("refuses redirects even if a fetch implementation returns the response", async () => {
    const fetch = vi.fn(async () => Response.redirect("https://example.test/redirect", 302));
    vi.stubGlobal("fetch", fetch);
    expect(await fetchCpscRecalls("heater")).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("cancels a stream after crossing 512 KiB even when Content-Length is smaller", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(512 * 1_024));
        controller.enqueue(new Uint8Array(1));
      },
      cancel,
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { headers: { "Content-Length": "2" } })));
    expect(await fetchCpscRecalls("heater")).toBeNull();
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it("accepts a response at the byte cap and compacts by serialized UTF-8 size", async () => {
    const largeText = "警".repeat(500);
    const output = JSON.stringify(Array.from({ length: 8 }, (_, index) => ({
      ...cpscNotice(index + 1),
      Title: largeText,
      Products: [{ Name: largeText }],
      Hazards: [{ Name: largeText }],
      Remedies: [{ Name: largeText }],
    })));
    const body = output + " ".repeat(512 * 1_024 - Buffer.byteLength(output));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body)));
    const result = await fetchCpscRecalls("heater");
    expect(result?.totalCount).toBe(8);
    expect(result?.recalls.length).toBeGreaterThan(0);
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(CPSC_CACHE_PAYLOAD_BYTES);
  });
});

describe("CPSC Convex actions and cache", () => {
  it("rejects signed-out users and invalid inputs without accessing CPSC", async () => {
    const { t, web } = await seedAccount();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(t.action(api.cpscRecalls.check, { keyword: "heater" })).rejects.toThrow("Authentication required");
    await expect(web.action(api.cpscRecalls.check, { keyword: "person@example.com" })).rejects.toThrow("product keyword");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("caches normalized keywords, uses the full digest, expires at 24 hours, and stays out of account exports", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = Date.now();
    const { web, t } = await seedAccount();
    const fetch = vi.fn(async () => Response.json([cpscNotice()]));
    vi.stubGlobal("fetch", fetch);
    const result = await web.action(api.cpscRecalls.check, { keyword: "  HEATER " });
    expect(result).toMatchObject({ status: "ok", totalCount: 1, attribution: CPSC_ATTRIBUTION, disclaimer: CPSC_DISCLAIMER });
    const rows = await t.run((ctx) => ctx.db.query("cpscRecallCache").collect());
    const key = createHash("sha256").update("heater").digest("hex");
    expect(rows).toEqual([expect.objectContaining({ key, expiresAt: now + CPSC_CACHE_TTL_MS })]);
    expect(Object.keys(rows[0]).sort()).toEqual(["_creationTime", "_id", "expiresAt", "key", "payload", "slot"]);

    const { exportJobId } = await web.mutation(api.accountPrivacy.createAccountExport);
    const { artifactText } = await web.query(api.accountPrivacy.getAccountExportArtifact, { exportJobId });
    expect(artifactText).not.toContain(key);
    expect(artifactText).not.toContain(cpscNotice().Title);

    vi.setSystemTime(now + CPSC_CACHE_TTL_MS - 1);
    expect(await web.action(api.cpscRecalls.check, { keyword: "heater" })).toEqual(result);
    expect(fetch).toHaveBeenCalledOnce();
    vi.setSystemTime(now + CPSC_CACHE_TTL_MS);
    await web.action(api.cpscRecalls.check, { keyword: "heater" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("replaces a colliding slot in place without crossing 250 rows or returning a mismatched digest", async () => {
    const { t, web } = await seedAccount();
    const key = createHash("sha256").update("stroller").digest("hex");
    const slot = Number.parseInt(key.slice(0, 8), 16) % CPSC_CACHE_SLOTS;
    const collision = key.slice(0, -1) + (key.endsWith("0") ? "1" : "0");
    for (let index = 0; index < CPSC_CACHE_SLOTS; index++) {
      const cacheKey = index === slot ? collision : index.toString(16).padStart(8, "0").padEnd(64, "0");
      await t.mutation(internal.cpscRecallCache.store, { key: cacheKey, payload: { totalCount: 0, recalls: [] } });
    }
    const readSlot = () => t.run((ctx) => ctx.db.query("cpscRecallCache")
      .withIndex("by_slot", (q) => q.eq("slot", slot)).unique());
    const before = await readSlot();
    expect(before?.key).toBe(collision);
    const fetch = vi.fn(async () => Response.json([cpscNotice()]));
    vi.stubGlobal("fetch", fetch);

    expect(await web.action(api.cpscRecalls.check, { keyword: "stroller" }))
      .toMatchObject({ status: "ok", totalCount: 1 });
    expect(fetch).toHaveBeenCalledOnce();
    expect(await readSlot()).toMatchObject({ _id: before?._id, key });
    expect(await t.run((ctx) => ctx.db.query("cpscRecallCache").collect())).toHaveLength(CPSC_CACHE_SLOTS);
  });

  it("refuses oversized, excess, or unsafe cache writes", async () => {
    const { t } = await seedAccount();
    const key = "a".repeat(64);
    const notice = {
      recallId: 1, recallNumber: "26001", recallDate: "2026-01-01",
      title: "Heater", product: "Heater", remedy: "Refund", hazard: "Fire", url: null,
    };
    const badRecalls = [
      [{ ...notice, title: "警".repeat(CPSC_CACHE_PAYLOAD_BYTES / 2) }],
      Array.from({ length: CPSC_MAX_RECALLS + 1 }, () => notice),
      [{ ...notice, url: "https://example.test/recall" }],
    ];
    for (const recalls of badRecalls) {
      await expect(t.mutation(internal.cpscRecallCache.store, {
        key, payload: { totalCount: recalls.length, recalls },
      })).rejects.toThrow("Invalid recall cache payload");
    }
    expect(await t.run((ctx) => ctx.db.query("cpscRecallCache").collect())).toEqual([]);
  });

  it.each([429, 503, 200])("never caches a %i response with no usable payload", async (status) => {
    const { web } = await seedAccount();
    const fetch = vi.fn(async () => new Response(status === 200 ? '[{"Oops":true}]' : "retry later", { status }));
    fetch.mockResolvedValueOnce(new Response("invalid JSON", { status }));
    vi.stubGlobal("fetch", fetch);
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await web.action(api.cpscRecalls.check, { keyword: "heater" }))
        .toEqual({ status: "unavailable", attribution: CPSC_ATTRIBUTION, disclaimer: CPSC_DISCLAIMER });
    }
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("aborts a stalled response body after eight seconds and retries without a cache entry", async () => {
    const { web } = await seedAccount();
    vi.useFakeTimers();
    const cancel = vi.fn();
    const fetch = vi.fn()
      .mockImplementationOnce(async () => new Response(new ReadableStream({ cancel })))
      .mockImplementationOnce(async () => Response.json([]));
    vi.stubGlobal("fetch", fetch);
    const pending = web.action(api.cpscRecalls.check, { keyword: "heater" });
    await vi.advanceTimersByTimeAsync(7_999);
    expect(fetch).toHaveBeenCalledOnce();
    expect(cancel).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toMatchObject({ status: "unavailable" });
    expect(cancel).toHaveBeenCalledOnce();
    expect(await web.action(api.cpscRecalls.check, { keyword: "heater" }))
      .toMatchObject({ status: "ok", totalCount: 0, recalls: [] });
    await web.action(api.cpscRecalls.check, { keyword: "heater" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each(["revoked", "read scope removed", "deleted"] as const)("refuses a warm cache when MCP access is %s", async (restriction) => {
    const { t, userId, web } = await seedAccount();
    const check = (keyword = "heater") => t.action(internal.cpscRecalls.checkForMcp, { keyword, principal });
    const fetch = vi.fn(async () => Response.json([]));
    vi.stubGlobal("fetch", fetch);
    await expect(check()).rejects.toThrow("GRANT_REQUIRED");
    await t.mutation(internal.aiGrants.touchLegacyConnection, { subject: principal.subject, clientId: principal.clientId });
    await expect(check("https://example.test/")).rejects.toThrow("INVALID_INPUT");
    expect(await check()).toMatchObject({ status: "ok" });
    const { grants } = await t.query(internal.aiGrants.grantsForPrincipal, { subject: principal.subject, clientId: principal.clientId });

    if (restriction === "deleted") {
      await t.run((ctx) => ctx.db.insert("accountDeletionTombstones", {
        userId, deletedAt: Date.now(), source: "moving",
      }));
      await expect(web.action(api.cpscRecalls.check, { keyword: "heater" })).rejects.toThrow("active Assist With Moving account");
    } else {
      await t.mutation(internal.aiGrants.reduceConnection, {
        subject: principal.subject, clientId: principal.clientId, opId: "test-cpsc-narrowing",
        expectedVersion: grants[0].version,
        ...(restriction === "revoked" ? { action: "revoke" } : { scopes: ["moving.work.write"] }),
      });
    }
    await expect(check()).rejects.toThrow(
      restriction === "deleted" ? "FORBIDDEN" : restriction === "revoked" ? "GRANT_REQUIRED" : "GRANT_SCOPE_MISSING",
    );
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("allows a public search when the read grant is restricted to selected moves", async () => {
    const { t, userId, householdId } = await seedAccount();
    const moveId = await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("householdMemberships", {
        householdId, userId, role: "owner", status: "active", createdByUserId: userId,
        createdAt: now, updatedAt: now,
      });
      return ctx.db.insert("moves", {
        householdId, title: "Synthetic recall test move", type: "local", status: "planning",
        unitSystem: "imperial", createdByUserId: userId, createdAt: now, updatedAt: now,
      });
    });
    await t.mutation(internal.aiGrants.touchLegacyConnection, { subject: principal.subject, clientId: principal.clientId });
    const { grants } = await t.query(internal.aiGrants.grantsForPrincipal, { subject: principal.subject, clientId: principal.clientId });
    await t.mutation(internal.aiGrants.reduceConnection, {
      subject: principal.subject, clientId: principal.clientId,
      opId: "test-cpsc-selected-moves", expectedVersion: grants[0].version, moveIds: [moveId],
    });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
    expect(await t.action(internal.cpscRecalls.checkForMcp, { keyword: "heater", principal }))
      .toMatchObject({ status: "ok", totalCount: 0 });
  });
});
