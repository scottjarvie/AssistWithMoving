import { describe, expect, it } from "vitest";
import {
  ownerReady, ownerEnforcement, aiStorage, AI_STORAGE_NOTE,
  DEFAULT_PLAN_STORED_BYTES, applyStoredAddition, checkCommit, checkFileSize, effectiveFileCap,
  storageSummary, storageLine, formatBytes, validatePlanStoredBytes, validateFileCaps,
  DEFAULT_LIMITS, applyCommit, batchVerdict, applyRelease, applyReserve, checkBatchSize, checkDownload, checkUpload,
  effectiveLimits, emptyCounters, mcpLimitText, pressureBp, rollBuckets, usageLimitError, validateLimits,
  type RefusalInput,
} from "../../convex/lib/usageLimits/core";

const now = Date.parse("2026-10-24T23:30:00Z");

describe("effectiveLimits", () => {
  it("is off with defaults when the site has no settings row", () => {
    expect(effectiveLimits()).toEqual({ limits: DEFAULT_LIMITS, enforcement: "off", downloadEnforcement: "warn", plan: null });
  });
  it("layers site settings under a personal override", () => {
    const e = effectiveLimits({ enforcement: "on", uploadsPerDay: 500 }, { uploadsPerDay: 50, enforcement: "warn" });
    expect(e.limits.uploadsPerDay).toBe(50);
    expect(e.limits.uploadsPerHour).toBe(200);
    expect(e.enforcement).toBe("warn");
  });
  it("keeps download limits at warn until the product decision is made", () => {
    expect(effectiveLimits({ downloadEnforcement: "on" }).downloadEnforcement).toBe("warn");
    expect(effectiveLimits({ downloadEnforcement: "off" }).downloadEnforcement).toBe("off");
  });
  it("rejects fractional or negative limits", () => {
    expect(validateLimits({ uploadsPerDay: 1.5, uploadsPerHour: -1, maxUploadsInFlight: 3 })).toHaveLength(2);
  });
});

describe("UTC buckets", () => {
  it("rolls hour and day counters but never stored bytes", () => {
    const c = { ...applyReserve(emptyCounters(now), 1_000), storedBytes: 5 };
    const later = rollBuckets(c, Date.parse("2026-10-25T00:00:01Z"));
    expect(later).toMatchObject({ hourUploads: 0, dayUploads: 0, dayUploadBytes: 0, storedBytes: 5, reservedBytes: 1_000, inFlight: 1 });
    expect(rollBuckets(c, now)).toEqual(c);
  });
});

describe("checkUpload", () => {
  const limits = { ...DEFAULT_LIMITS, maxUploadsInFlight: 2 };
  it("allows up to the cap and refuses the next one", () => {
    let c = emptyCounters(now);
    c = applyReserve(c, 10);
    c = applyReserve(c, 10);
    expect(checkUpload(c, limits, 10, now)?.limit).toBe("maxUploadsInFlight");
    expect(checkUpload(applyRelease(c, 10, true), limits, 10, now)).toBeNull();
  });
  it("counts reserved bytes against storage", () => {
    const c = { ...emptyCounters(now), storedBytes: 49_999_000_000, reservedBytes: 900_000 };
    expect(checkUpload(c, DEFAULT_LIMITS, 200_000, now)).toMatchObject({ limit: "storedBytesPerUser", resetsAt: null });
  });
  it("gives the next UTC midnight for daily limits", () => {
    const c = { ...emptyCounters(now), dayUploadBytes: 1_999_999_000 };
    expect(checkUpload(c, DEFAULT_LIMITS, 5_000, now)).toMatchObject({ limit: "uploadBytesPerDay", resetsAt: "2026-10-25T00:00:00.000Z" });
  });
  it("gives the next UTC hour for the hourly limit", () => {
    const c = { ...emptyCounters(now), hourUploads: 200 };
    expect(checkUpload(c, DEFAULT_LIMITS, 1, now)?.resetsAt).toBe("2026-10-25T00:00:00.000Z");
  });
});

describe("re-reserving a counted upload", () => {
  it("holds bytes again without charging the upload count twice", () => {
    const first = applyRelease(applyReserve(emptyCounters(now), 1_000), 1_000, true);
    const again = applyReserve(first, 1_000, { countUpload: false });
    expect(again).toMatchObject({ dayUploads: 1, hourUploads: 1, reservedBytes: 1_000, inFlight: 1, dayUploadBytes: 1_000 });
  });
  it("is not refused by the hourly count it already used", () => {
    const c = { ...emptyCounters(now), hourUploads: 200 };
    expect(checkUpload(c, DEFAULT_LIMITS, 1, now, { countUpload: false })).toBeNull();
  });
});

describe("commit and release", () => {
  it("moves reserved bytes to stored at the actual size and refunds the difference", () => {
    const c = applyCommit(applyReserve(emptyCounters(now), 1_000), 1_000, 600, true);
    expect(c).toMatchObject({ reservedBytes: 0, inFlight: 0, storedBytes: 600, dayUploadBytes: 600, dayUploads: 1 });
  });
  it("refunds bytes but keeps the upload count on release", () => {
    const c = applyRelease(applyReserve(emptyCounters(now), 1_000), 1_000, true);
    expect(c).toMatchObject({ reservedBytes: 0, inFlight: 0, dayUploadBytes: 0, dayUploads: 1, hourUploads: 1 });
  });
  it("does not refund a new day's bytes for an old reservation", () => {
    const c = applyRelease({ ...emptyCounters(now), reservedBytes: 1_000, inFlight: 1, dayUploadBytes: 50 }, 1_000, false);
    expect(c.dayUploadBytes).toBe(50);
  });
});

describe("downloads and pressure", () => {
  it("refuses past the daily download budget", () => {
    const c = { ...emptyCounters(now), dayDownloadBytes: 20_000_000_000 };
    expect(checkDownload(c, DEFAULT_LIMITS, 1, now)?.limit).toBe("downloadBytesPerDay");
  });
  it("reports the meter closest to its limit", () => {
    expect(pressureBp({ ...emptyCounters(now), dayUploads: 900, storedBytes: 1_000_000_000 }, DEFAULT_LIMITS)).toBe(9_000);
  });
});

describe("messages", () => {
  it("says the limit, the reset in local time, and that nothing is lost", () => {
    const r = checkUpload({ ...emptyCounters(now), dayUploadBytes: 2_000_000_000 }, DEFAULT_LIMITS, 1, now)!;
    const e = usageLimitError(r, { timeZone: "America/Phoenix" });
    expect(e).toMatchObject({ code: "USAGE_LIMIT_REACHED", limit: "uploadBytesPerDay", retryable: true, nothingSaved: true });
    expect(e.message).toBe("You've reached today's upload limit (2 GB). It resets at 5:00 PM. Nothing was saved; your file is still on your device.");
    expect(mcpLimitText(e)).toBe("Upload refused: upload size today limit reached (2 GB of 2 GB). Nothing was saved and this connection is unaffected. Retry the same call with the same operationId after 2026-10-25T00:00:00.000Z.");
  });
  it("rebuilds the same message from structured fields received over the network", () => {
    const r = checkUpload({ ...emptyCounters(now), hourUploads: 200 }, DEFAULT_LIMITS, 1, now)!;
    const sent = JSON.parse(JSON.stringify(usageLimitError(r)));
    expect(usageLimitError(sent, { timeZone: "America/Phoenix" }).message).toContain("You can upload more at 5:00 PM.");
  });
});

describe("checkBatchSize", () => {
  it("lets 25 small items through", () => {
    expect(checkBatchSize(Array.from({ length: 25 }, (_, i) => ({ i })), DEFAULT_LIMITS)).toBeNull();
  });
  it("refuses too many items and suggests the cap", () => {
    expect(checkBatchSize(Array.from({ length: 100 }, () => ({})), DEFAULT_LIMITS)).toMatchObject({
      limit: "mcpBatchMaxItems", max: 25, got: 100, suggestedItemsPerCall: 25,
    });
  });
  it("refuses too many bytes and suggests a size that fits", () => {
    const items = Array.from({ length: 20 }, () => ({ text: "x".repeat(4_000) }));
    const r = checkBatchSize(items, DEFAULT_LIMITS)!;
    expect(r.limit).toBe("mcpBatchMaxBytes");
    expect(r.suggestedItemsPerCall).toBe(11);
    expect(checkBatchSize(items.slice(0, r.suggestedItemsPerCall), DEFAULT_LIMITS)).toBeNull();
  });
  it("judges a request from its sizes alone", () => {
    expect(batchVerdict({ items: 3, bytes: 47_999 }, DEFAULT_LIMITS)).toBeNull();
    expect(batchVerdict({ items: 20, bytes: 88_210 }, DEFAULT_LIMITS)).toMatchObject({ limit: "mcpBatchMaxBytes", suggestedItemsPerCall: 10 });
  });
});


describe("plan storage allowances", () => {
  it("uses the owner scalar before every table, including zero", () => {
    expect(effectiveLimits({ storedBytesPerUser: 90, planStoredBytes: { free: 80 } }, {
      storedBytesPerUser: 0, planStoredBytes: { free: 70 },
    }, "free").limits.storedBytesPerUser).toBe(0);
  });
  it("uses the owner table before the site table", () => {
    expect(effectiveLimits({ planStoredBytes: { free: 80 } }, { planStoredBytes: { free: 70 } }, "free").limits.storedBytesPerUser).toBe(70);
  });
  it("uses the site table before the default table", () => {
    expect(effectiveLimits({ storedBytesPerUser: 90, planStoredBytes: { free: 0 } }, null, "free").limits.storedBytesPerUser).toBe(0);
  });
  it.each(["free", "pro"])("uses the default %s allowance before the site scalar", (plan) => {
    const e = effectiveLimits({ storedBytesPerUser: 90 }, null, plan);
    expect(e.limits.storedBytesPerUser).toBe(DEFAULT_PLAN_STORED_BYTES[plan]);
    expect(e.plan).toBe(plan);
  });
  it("falls back to the legacy site scalar or code default for unknown plans", () => {
    expect(effectiveLimits({ storedBytesPerUser: 90 }, null, "unknown").limits.storedBytesPerUser).toBe(90);
    expect(effectiveLimits(null, null, "unknown").limits.storedBytesPerUser).toBe(DEFAULT_LIMITS.storedBytesPerUser);
    expect(effectiveLimits(null, null, "toString").limits.storedBytesPerUser).toBe(DEFAULT_LIMITS.storedBytesPerUser);
  });
  it("supports custom site and owner plan keys", () => {
    expect(effectiveLimits({ planStoredBytes: { launch: 123 } }, null, "launch").limits.storedBytesPerUser).toBe(123);
    expect(effectiveLimits(null, { planStoredBytes: { plus: 456 } }, "plus").limits.storedBytesPerUser).toBe(456);
  });
  it("ignores plan tables when the plan is omitted or null", () => {
    const site = { storedBytesPerUser: 90, planStoredBytes: { free: 80 } };
    const override = { storedBytesPerUser: 70, planStoredBytes: { free: 60 } };
    expect(effectiveLimits(site, override)).toEqual({
      limits: { ...DEFAULT_LIMITS, storedBytesPerUser: 70 }, plan: null, enforcement: "off", downloadEnforcement: "warn",
    });
    expect(effectiveLimits(site, override, null)).toEqual(effectiveLimits(site, override));
    expect(effectiveLimits({ planStoredBytes: { free: 80 } }).limits).toEqual(DEFAULT_LIMITS);
  });
});

describe("remaining room and storage messages", () => {
  const limits = { ...DEFAULT_LIMITS, storedBytesPerUser: 1_000_000_000 };
  it("includes stored and reserved bytes in remaining room and preserves it in errors", () => {
    const r = checkUpload({ ...emptyCounters(now), storedBytes: 900_000_000, reservedBytes: 50_000_000 }, limits, 100_000_000, now)!;
    expect(r.remaining).toBe(50_000_000);
    expect(usageLimitError(r).remaining).toBe(50_000_000);
    expect(usageLimitError(r).message).toBe("Not enough storage: this needs 100 MB and you have 50 MB left of 1 GB. Nothing was lost; your file is still on your device.");
    expect(usageLimitError(r, { subject: "upload" }).message).toBe("Not enough storage: this needs 100 MB and you have 50 MB left of 1 GB. Nothing was lost; your file is still on your device.");
    expect(mcpLimitText(r)).toBe("Upload refused: storage needs 100 MB, with 50 MB left of 1 GB. Nothing was saved and this connection is unaffected. Retry the same call with the same operationId once the person has more room.");
    expect(mcpLimitText(r, { subject: "upload" })).toBe("Upload refused: storage needs 100 MB, with 50 MB left of 1 GB. Nothing was saved and this connection is unaffected. Retry the same call with the same operationId once the person has more room.");
  });
  it.each([1_000_000_000, 1_100_000_000])("uses full-storage wording at or above the cap (%i)", (storedBytes) => {
    const r = checkUpload({ ...emptyCounters(now), storedBytes }, limits, 1, now)!;
    expect(r.remaining).toBe(0);
    expect(usageLimitError(r).message).toBe(`Your storage is full: ${storedBytes === 1_000_000_000 ? "1 GB" : "1.1 GB"} of 1 GB used. Nothing was lost; your file is still on your device.`);
    expect(usageLimitError(r, { subject: "upload" }).message).toBe(`Your storage is full: ${storedBytes === 1_000_000_000 ? "1 GB" : "1.1 GB"} of 1 GB used. Nothing was lost; your file is still on your device.`);
  });
  it.each([
    ["inFlight", 20, "maxUploadsInFlight", 0],
    ["hourUploads", 201, "uploadsPerHour", 0],
    ["dayUploads", 1_000, "uploadsPerDay", 0],
    ["dayUploadBytes", 1_999_999_999, "uploadBytesPerDay", 1],
  ])("includes remaining room for %s", (field, used, limit, remaining) => {
    expect(checkUpload({ ...emptyCounters(now), [field]: used }, DEFAULT_LIMITS, 2, now)).toMatchObject({ limit, remaining });
  });
  it("works out the room left when a refusal arrives without it (1.3.0 backend or stored event)", () => {
    const r = checkUpload({ ...emptyCounters(now), storedBytes: 900_000_000, reservedBytes: 50_000_000 }, { ...DEFAULT_LIMITS, storedBytesPerUser: 1_000_000_000 }, 100_000_000, now)!;
    const { remaining: _dropped, ...legacy } = r;
    expect(usageLimitError(legacy).remaining).toBe(50_000_000);
    expect(usageLimitError(legacy).message).toBe(usageLimitError(r).message);
    expect(mcpLimitText(legacy)).toBe(mcpLimitText(r));
  });
  it("includes remaining download bytes, floored at zero", () => {
    expect(checkDownload({ ...emptyCounters(now), dayDownloadBytes: 19_999_999_999 }, DEFAULT_LIMITS, 2, now)?.remaining).toBe(1);
    expect(checkDownload({ ...emptyCounters(now), dayDownloadBytes: 20_000_000_001 }, DEFAULT_LIMITS, 1, now)?.remaining).toBe(0);
  });
});

describe("generated file refusals", () => {
  const limits = { ...DEFAULT_LIMITS, storedBytesPerUser: 1_000_000_000 };
  const r = checkCommit({ ...emptyCounters(now), storedBytes: 900_000_000, reservedBytes: 50_000_000 }, limits, 0, 100_000_000)!;
  it("describes the output ceiling when some storage remains and preserves the error fields", () => {
    expect(usageLimitError(r, { subject: "generated" })).toEqual({
      ...usageLimitError(r),
      message: "Not enough storage to make this: it needs up to 100 MB and you have 50 MB left of 1 GB. Nothing was made and nothing was charged.",
    });
  });
  it.each([1_000_000_000, 1_100_000_000])("describes full storage at or above the cap (%i)", (storedBytes) => {
    const full = checkCommit({ ...emptyCounters(now), storedBytes }, limits, 0, 100_000_000)!;
    expect(usageLimitError(full, { subject: "generated" }).message).toBe(
      `Your storage is full: ${storedBytes === 1_000_000_000 ? "1 GB" : "1.1 GB"} of 1 GB used. Nothing was made and nothing was charged.`,
    );
  });
  it("tells the AI no provider was called and how to retry", () => {
    expect(mcpLimitText(r, { subject: "generated" })).toBe("Generation refused: storage needs up to 100 MB, with 50 MB left of 1 GB. Nothing was made, no provider was called and this connection is unaffected. Retry the same call with the same operationId once the person has more room.");
  });
  it("keeps non-storage messages unchanged", () => {
    const hourly = checkUpload({ ...emptyCounters(now), hourUploads: 200 }, DEFAULT_LIMITS, 1, now)!;
    expect(usageLimitError(hourly, { subject: "generated", timeZone: "America/Phoenix" })).toEqual(usageLimitError(hourly, { timeZone: "America/Phoenix" }));
    expect(mcpLimitText(hourly, { subject: "generated" })).toBe(mcpLimitText(hourly));
  });
  it("works out remaining storage for a RefusalInput without remaining", () => {
    const { remaining: _dropped, ...legacy } = r;
    expect(usageLimitError(legacy, { subject: "generated" })).toEqual(usageLimitError(r, { subject: "generated" }));
    expect(usageLimitError(legacy, { subject: "generated" }).remaining).toBe(50_000_000);
    expect(mcpLimitText(legacy, { subject: "generated" })).toBe(mcpLimitText(r, { subject: "generated" }));
    const full = { ...legacy, used: limits.storedBytesPerUser };
    expect(usageLimitError(full, { subject: "generated" }).message).toBe("Your storage is full: 1 GB of 1 GB used. Nothing was made and nothing was charged.");
  });
});

describe("storage summary", () => {
  it("counts reserved room and describes the effective plan and enforcement", () => {
    const s = storageSummary({ storedBytes: 400_000_000, reservedBytes: 12_000_000 }, effectiveLimits({ enforcement: "on" }, null, "free"));
    expect(s).toEqual({ storedBytes: 400_000_000, reservedBytes: 12_000_000, usedBytes: 412_000_000,
      capBytes: 1_000_000_000, remainingBytes: 588_000_000, plan: "free", enforcement: "on", ready: true });
    expect(storageLine(s)).toBe("412 MB of 1 GB used; 588 MB left.");
  });
  it("floors remaining room and uses a null plan for legacy calls", () => {
    const s = storageSummary({ storedBytes: 51_000_000_000, reservedBytes: 1 }, effectiveLimits());
    expect(s.remainingBytes).toBe(0);
    expect(s.plan).toBeNull();
  });
  it("never shows numbers before counting is ready", () => {
    const s = storageSummary({ storedBytes: 123, reservedBytes: 456 }, effectiveLimits(), { ready: false });
    expect(s.ready).toBe(false);
    expect(storageLine(s)).toBe("Storage is still being counted.");
  });
});

describe("finish re-check and derived copies", () => {
  const c = { ...emptyCounters(now), storedBytes: 800, reservedBytes: 100 };
  const limits = { ...DEFAULT_LIMITS, storedBytesPerUser: 1_000 };
  it.each([50, 100, 150, 200])("allows actual bytes %i when no extra room is needed or the extra fits", (actual) => {
    expect(checkCommit(c, limits, 100, actual)).toBeNull();
  });
  it("refuses only the extra bytes that do not fit", () => {
    expect(checkCommit(c, limits, 100, 201)).toEqual({ limit: "storedBytesPerUser", unit: "bytes",
      used: 900, requested: 101, cap: 1_000, remaining: 100, resetsAt: null });
    expect(checkCommit({ ...c, storedBytes: 1_000 }, limits, 100, 101)?.remaining).toBe(0);
  });
  it("allows smaller and equal finishes even if the account is now over cap", () => {
    expect(checkCommit(c, { ...limits, storedBytesPerUser: 0 }, 100, 50)).toBeNull();
    expect(checkCommit(c, { ...limits, storedBytesPerUser: 0 }, 100, 100)).toBeNull();
  });
  it("adds derived bytes without refusing or changing other counters", () => {
    expect(applyStoredAddition(c, 500)).toEqual({ ...c, storedBytes: 1_300 });
    expect(applyStoredAddition(c, -10)).toEqual(c);
    expect(applyStoredAddition(c, 0)).toEqual(c);
    expect(applyStoredAddition({ ...c, storedBytes: -10 }, 0).storedBytes).toBe(0);
    expect(c.storedBytes).toBe(800);
  });
});

describe("per-file caps", () => {
  it("resolves override, site, default, then no known cap", () => {
    const defaults = { image: 100 };
    const site = { maxFileBytes: { image: 80 } };
    expect(effectiveFileCap("image", defaults, site, { maxFileBytes: { image: 0 } })).toBe(0);
    expect(effectiveFileCap("image", defaults, site)).toBe(80);
    expect(effectiveFileCap("image", defaults, null, null)).toBe(100);
    expect(effectiveFileCap("other", defaults)).toBeNull();
    expect(effectiveFileCap("toString", defaults)).toBeNull();
  });
  it("allows equal, smaller, and unknown caps, including an empty file at zero", () => {
    expect(checkFileSize("image", 100, 100)).toBeNull();
    expect(checkFileSize("image", 50, 100)).toBeNull();
    expect(checkFileSize("other", 1_000, null)).toBeNull();
    expect(checkFileSize("image", 0, 0)).toBeNull();
  });
  it("returns the file kind and formatted sizes on refusal", () => {
    expect(checkFileSize("image", 6_000_000, 5_000_000)).toEqual({ code: "FILE_TOO_LARGE", kind: "image", max: 5_000_000, got: 6_000_000,
      message: "This file is 6 MB; the largest image file this site takes is 5 MB. Nothing was saved." });
    expect(checkFileSize("image", 1, 0)?.max).toBe(0);
  });
});

describe.each([validatePlanStoredBytes, validateFileCaps])("byte table validator %s", (validate) => {
  it("accepts empty tables, valid key boundaries, zero and safe integers", () => {
    expect(validate({})).toEqual([]);
    expect(validate({ a: 0, free: 1_000_000_000, "plus-2_0": Number.MAX_SAFE_INTEGER, ["a".repeat(32)]: 1 })).toEqual([]);
  });
  it.each(["", "Free", "1free", "a.b", "a b", "a".repeat(33)])("rejects invalid key %s", (key) => {
    expect(validate({ [key]: 1 })).toHaveLength(1);
  });
  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])("rejects invalid bytes %s", (bytes) => {
    expect(validate({ free: bytes })).toHaveLength(1);
  });
  it("accepts 16 keys and rejects 17", () => {
    const table = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`plan${i}`, i]));
    expect(validate(table)).toEqual([]);
    expect(validate({ ...table, extra: 0 })).toHaveLength(1);
  });
});


describe("owner readiness", () => {
  it("uses an existing row's readiness, including legacy rows", () => {
    expect(ownerReady({ ready: true })).toBe(true);
    expect(ownerReady({ ready: false }, { backfillCompletedAt: now })).toBe(false);
    expect(ownerReady({})).toBe(true);
  });
  it.each([null, undefined])("keeps a missing row (%s) not ready before backfill", (counter) => {
    expect(ownerReady(counter)).toBe(false);
    expect(ownerReady(counter, null)).toBe(false);
    expect(ownerReady(counter, {})).toBe(false);
  });
  it.each([now, 0])("treats a missing row as empty and ready after backfill (%i)", (backfillCompletedAt) => {
    expect(ownerReady(null, { backfillCompletedAt })).toBe(true);
    expect(ownerReady(undefined, { backfillCompletedAt })).toBe(true);
  });
  it.each([NaN, Infinity, -Infinity])("rejects nonfinite backfill completion (%s)", (backfillCompletedAt) => {
    expect(ownerReady(null, { backfillCompletedAt })).toBe(false);
  });
});

describe("owner enforcement", () => {
  it("warns instead of refusing until ready", () => {
    const effective = effectiveLimits({ enforcement: "on" });
    expect(ownerEnforcement(effective, true)).toBe("on");
    expect(ownerEnforcement(effective, false)).toBe("warn");
  });
  it.each(["warn", "off"] as const)("preserves %s regardless of readiness", (enforcement) => {
    const effective = effectiveLimits({ enforcement });
    expect(ownerEnforcement(effective, true)).toBe(enforcement);
    expect(ownerEnforcement(effective, false)).toBe(enforcement);
  });
});

describe("AI storage", () => {
  it("provides all six fields when ready", () => {
    const s = storageSummary({ storedBytes: 400_000_000, reservedBytes: 12_000_000 }, effectiveLimits(null, null, "free"));
    expect(aiStorage(s)).toEqual({ ready: true, plan: "free", line: storageLine(s),
      usedBytes: 412_000_000, capBytes: 1_000_000_000, remainingBytes: 588_000_000 });
  });
  it("omits every byte field until ready", () => {
    const s = storageSummary({ storedBytes: 123, reservedBytes: 456 }, effectiveLimits(), { ready: false });
    const storage = aiStorage(s);
    expect(storage).toEqual({ ready: false, plan: null, line: "Storage is still being counted." });
    expect(Object.keys(storage).sort()).toEqual(["ready", "plan", "line"].sort());
    expect(JSON.stringify(storage)).not.toContain("Bytes");
  });
  it("provides shared tool wording about readiness", () => {
    expect(typeof AI_STORAGE_NOTE).toBe("string");
    expect(AI_STORAGE_NOTE.length).toBeGreaterThan(0);
    expect(AI_STORAGE_NOTE).toContain("storage.ready");
  });
});


describe("byte formatting at unit boundaries", () => {
  it.each([
    [999_999_990, "1 GB"],
    [999_950, "1 MB"],
    [999_999, "1 MB"],
    [999_500_000, "1 GB"],
    [999_500, "1 MB"],
    [999_499_999, "999 MB"],
    [999_499, "999 KB"],
    [999_999_990_000, "1000 GB"],
    [1_500_000, "1.5 MB"],
    [412_000_000, "412 MB"],
    [2_000_000_000, "2 GB"],
    [999, "999 bytes"],
  ])("formats %i bytes as %s", (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected);
  });
  it("shows remaining room in GB when only 10 bytes of 1 GB are used", () => {
    const s = storageSummary({ storedBytes: 10, reservedBytes: 0 }, effectiveLimits(null, null, "free"));
    expect(storageLine(s)).toBe("10 bytes of 1 GB used; 1 GB left.");
  });
});

describe("audit R3: non-finite amounts fail closed", () => {
  const t = Date.parse("2026-12-08T15:00:00Z");
  const limits = effectiveLimits().limits;
  const bad = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1];
  it("refuses an upload, download or commit with an unreadable or negative size", () => {
    for (const v of bad) {
      expect(checkUpload(emptyCounters(t), limits, v, t)?.limit).toBe("storedBytesPerUser");
      expect(checkDownload(emptyCounters(t), limits, v, t)?.limit).toBe("downloadBytesPerDay");
      expect(checkCommit(emptyCounters(t), limits, 100, v)?.limit).toBe("storedBytesPerUser");
    }
    // Zero still never trips a meter, and normal sizes still pass.
    expect(checkUpload(emptyCounters(t), limits, 0, t)).toBeNull();
    expect(checkUpload(emptyCounters(t), limits, 1_000, t)).toBeNull();
    expect(checkDownload(emptyCounters(t), limits, 1_000, t)).toBeNull();
    expect(checkCommit(emptyCounters(t), limits, 100, 50)).toBeNull();
  });
  it("refuses when a stored counter or cap is NaN", () => {
    expect(checkUpload({ ...emptyCounters(t), storedBytes: Number.NaN }, limits, 10, t)?.limit).toBe("storedBytesPerUser");
    expect(checkUpload({ ...emptyCounters(t), hourUploads: Number.NaN }, limits, 10, t)?.limit).toBe("uploadsPerHour");
    expect(checkUpload(emptyCounters(t), { ...limits, uploadsPerDay: Number.NaN }, 10, t)?.limit).toBe("uploadsPerDay");
    expect(checkDownload({ ...emptyCounters(t), dayDownloadBytes: Number.NaN }, limits, 10, t)).not.toBeNull();
    expect(checkCommit({ ...emptyCounters(t), reservedBytes: Number.NaN }, limits, 0, 10)).not.toBeNull();
  });
  it("never reads an inherited label for an unknown limit name", () => {
    const r = { limit: "constructor", unit: "uploads", used: 1, cap: 1, requested: 1, resetsAt: null } as unknown as RefusalInput;
    expect(usageLimitError(r).message).toBe("Limit reached: usage.");
    expect(mcpLimitText(r)).not.toMatch(/function|native code/);
  });
});
