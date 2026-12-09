import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLAN_STORED_BYTES, PRO_PLAN_STORED_BYTES_PRESETS, USAGE_LIMITS_CORE_VERSION,
  DEFAULT_LIMITS, applyCommit, applyReserve, checkUpload, effectiveLimits, emptyCounters, mcpLimitText,
} from "../../convex/lib/usageLimits/core";
import {
  ADMIN_UNBOUNDED_BYTES, UNLIMITED_FEATURES, USAGE_LIMITS_PRO_GATES_VERSION, applyAdminPlanPatch, checkFeature, defineProPlanConfig,
  existingDataAccess, gateWindowKey, hasProAccess, proAccessSource, inspectProPlan, mcpFeatureText, nextMonthStart, planKey,
  resolveProPlanConfig, sanitizeProPlanSettings, storageLimitInputs, validateAdminPlanPatch, validateProPlanConfig,
  type ProPlanConfig,
} from "../../convex/lib/usageLimits/pro-gates";

const now = Date.parse("2026-12-08T15:00:00Z");
const free = { isPro: false, isAdmin: false };
const pro = { isPro: true, isAdmin: false };
const admin = { isPro: false, isAdmin: true };

const site: ProPlanConfig = defineProPlanConfig({
  enforcement: "on",
  featureGates: {
    voiceTranscription: { freeLimit: 20, proLimit: 500, window: "month", monthlyDollarCeilingCents: 300 },
    scannedPdfOcr: { requiresPro: true },
    ttsMonthlyChars: { freeLimit: 5_000, proLimit: 200_000, adminLimit: 2_000_000 },
    bulkExport: { requiresPro: true, proLimit: 10, window: "day" },
    autoTitle: { freeLimit: 100, window: "day" },
  },
});

describe("versions", () => {
  it("ships core v2.0.1 and gates v2.1.0", () => {
    expect(USAGE_LIMITS_CORE_VERSION).toBe("2.0.1");
    expect(USAGE_LIMITS_PRO_GATES_VERSION).toBe("2.1.0");
  });
});

describe("hasProAccess", () => {
  it("gives an admin Pro whatever isPro says", () => {
    expect(hasProAccess({ isAdmin: true })).toBe(true);
    expect(hasProAccess({ isAdmin: true, isPro: false })).toBe(true);
    expect(hasProAccess({ isAdmin: true, isPro: null })).toBe(true);
    expect(planKey(admin)).toBe("pro");
  });
  it("needs a literal true, never a truthy stand-in", () => {
    expect(hasProAccess({ isPro: true })).toBe(true);
    expect(hasProAccess({})).toBe(false);
    expect(hasProAccess(null)).toBe(false);
    expect(hasProAccess({ isPro: "yes" as unknown as boolean, isAdmin: 1 as unknown as boolean })).toBe(false);
  });
});

describe("hasProAccess with a time-limited pass", () => {
  const day = 86_400_000;
  const until = now + 365 * day;
  it("treats an active proPass or proExpiresAt as Pro and an ended one as free", () => {
    expect(hasProAccess({ proPass: { expiresAt: until, revokedAt: null } }, now)).toBe(true);
    expect(hasProAccess({ proPass: { expiresAt: until, revokedAt: null } }, until - 1)).toBe(true);
    expect(hasProAccess({ proPass: { expiresAt: until, revokedAt: null } }, until)).toBe(false);
    expect(hasProAccess({ proPass: { expiresAt: until, revokedAt: now } }, now)).toBe(false);
    expect(hasProAccess({ proExpiresAt: until }, now)).toBe(true);
    expect(hasProAccess({ proExpiresAt: until }, until)).toBe(false);
    expect(hasProAccess({ proExpiresAt: null, proPass: null }, now)).toBe(false);
    expect(planKey({ proExpiresAt: until }, now)).toBe("pro");
    expect(planKey({ proExpiresAt: until }, until + 1)).toBe("free");
  });
  it("names where Pro comes from", () => {
    expect(proAccessSource({ isAdmin: true, proExpiresAt: 0 }, now)).toBe("admin");
    expect(proAccessSource({ isPro: true }, now)).toBe("pro");
    expect(proAccessSource({ proPass: { expiresAt: until, revokedAt: null } }, now)).toBe("pass");
    expect(proAccessSource({ proExpiresAt: until }, now)).toBe("pass");
    expect(proAccessSource({ proExpiresAt: now - 1 }, now)).toBe("free");
    expect(proAccessSource(null, now)).toBe("free");
  });
  it("fails closed on NaN and Infinity times", () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(hasProAccess({ proExpiresAt: bad }, now)).toBe(false);
      expect(hasProAccess({ proPass: { expiresAt: bad, revokedAt: null } }, now)).toBe(false);
      expect(hasProAccess({ proExpiresAt: until, proPass: { expiresAt: until, revokedAt: null } }, bad)).toBe(false);
      expect(hasProAccess({ proPass: { expiresAt: until, revokedAt: bad } }, now)).toBe(false);
    }
    expect(hasProAccess({ proExpiresAt: String(until) as unknown as number }, now)).toBe(false);
    // Admins and isPro never depend on the clock.
    expect(hasProAccess({ isAdmin: true }, NaN)).toBe(true);
    expect(hasProAccess({ isPro: true }, NaN)).toBe(true);
  });
  it("reads pass fields as own properties only", () => {
    const inherited = Object.create({ proExpiresAt: until, proPass: { expiresAt: until, revokedAt: null } });
    expect(hasProAccess(inherited, now)).toBe(false);
    const passWithInheritedEnd = { proPass: Object.assign(Object.create({ expiresAt: until }), { revokedAt: null }) };
    expect(hasProAccess(passWithInheritedEnd, now)).toBe(false);
    const polluted = JSON.parse('{"__proto__": {"proExpiresAt": 9e15}}');
    expect(hasProAccess(polluted, now)).toBe(false);
  });
  it("never trusts an inherited isAdmin or isPro", () => {
    const inheritedAdmin = Object.create({ isAdmin: true });
    const inheritedPro = Object.create({ isPro: true });
    expect(hasProAccess(inheritedAdmin, now)).toBe(false);
    expect(hasProAccess(inheritedPro, now)).toBe(false);
    expect(proAccessSource(inheritedAdmin, now)).toBe("free");
    expect(planKey(inheritedPro, now)).toBe("free");
    expect(storageLimitInputs(site, inheritedAdmin, null, now).plan).toBe("free");
    expect(checkFeature(site, "scannedPdfOcr", inheritedAdmin, {}, now)).toMatchObject({ allowed: false, isAdmin: false, plan: "free" });
    expect(checkFeature(site, "ttsMonthlyChars", inheritedAdmin, { used: 5_000 }, now)).toMatchObject({ allowed: false, limit: 5_000 });
    expect(storageLimitInputs(site, { isAdmin: true }, null, now).plan).toBe("admin");
  });
  it("needs an own revokedAt: null on a pass", () => {
    expect(hasProAccess({ proPass: { expiresAt: until } as never }, now)).toBe(false);
    expect(hasProAccess({ proPass: Object.assign(Object.create({ revokedAt: null }), { expiresAt: until }) }, now)).toBe(false);
    expect(hasProAccess({ proPass: { expiresAt: until, revokedAt: undefined } as never }, now)).toBe(false);
  });
  it("lets a supplied pass decide over a stale proExpiresAt, keeping admin and isPro first", () => {
    const revoked = { expiresAt: until, revokedAt: now };
    const ended = { expiresAt: now - 1, revokedAt: null };
    expect(hasProAccess({ proPass: revoked, proExpiresAt: until }, now)).toBe(false);
    expect(hasProAccess({ proPass: ended, proExpiresAt: until }, now)).toBe(false);
    expect(proAccessSource({ proPass: ended, proExpiresAt: until }, now)).toBe("free");
    expect(hasProAccess({ proPass: null, proExpiresAt: until }, now)).toBe(true);
    expect(hasProAccess({ isAdmin: true, proPass: revoked, proExpiresAt: 0 }, now)).toBe(true);
    expect(hasProAccess({ isPro: true, proPass: revoked }, now)).toBe(true);
  });
  it("only accepts whole-millisecond times from 1970 to 2500", () => {
    const max = 16_725_225_600_000;
    for (const bad of [Number.MAX_VALUE, Number.MAX_SAFE_INTEGER, max + 1, until + 0.5]) {
      expect(hasProAccess({ proExpiresAt: bad }, now), String(bad)).toBe(false);
      expect(hasProAccess({ proPass: { expiresAt: bad, revokedAt: null } }, now), String(bad)).toBe(false);
    }
    expect(hasProAccess({ proExpiresAt: max }, now)).toBe(true);
    for (const badNow of [-1, -day, now + 0.5, max + 1]) {
      expect(hasProAccess({ proExpiresAt: until }, badNow), String(badNow)).toBe(false);
    }
    expect(hasProAccess({ isAdmin: true }, -1)).toBe(true);
  });
  it("keeps working when Object.prototype.hasOwnProperty is polluted", () => {
    const original = Object.prototype.hasOwnProperty;
    try {
      // @ts-expect-error deliberate pollution
      Object.prototype.hasOwnProperty = 1;
      expect(hasProAccess({ proPass: { expiresAt: until, revokedAt: null } }, now)).toBe(true);
      expect(hasProAccess({ proExpiresAt: until }, now)).toBe(true);
      expect(hasProAccess(Object.create({ isAdmin: true }), now)).toBe(false);
      expect(checkFeature(site, "scannedPdfOcr", { isAdmin: true }, {}, now).allowed).toBe(true);
      expect(storageLimitInputs(site, { isAdmin: true }, null, now).plan).toBe("admin");
      // Through core: plan tables, file caps and refusal labels all read own keys without the prototype method.
      const { plan, site: layer } = storageLimitInputs(site, { isPro: true }, null, now);
      expect(effectiveLimits(layer, null, plan).limits.storedBytesPerUser).toBe(site.planStoredBytes.pro);
      expect(effectiveLimits(layer, null, "constructor").limits.storedBytesPerUser).toBe(DEFAULT_LIMITS.storedBytesPerUser);
      expect(effectiveLimits({ planStoredBytes: { free: 5 } }, { planStoredBytes: { free: 7 } }, "free").limits.storedBytesPerUser).toBe(7);
      const refusal = checkUpload(emptyCounters(now), DEFAULT_LIMITS, DEFAULT_LIMITS.storedBytesPerUser + 1, now)!;
      expect(refusal).not.toBeNull();
      expect(mcpLimitText({ ...refusal, limit: "toString" as never })).toMatch(/Upload refused: usage limit reached/);
    } finally {
      Object.prototype.hasOwnProperty = original;
    }
  });
  it("stays backward compatible without a now argument", () => {
    expect(hasProAccess({ isPro: true })).toBe(true);
    expect(hasProAccess({ proExpiresAt: Date.now() + day })).toBe(true);
    expect(hasProAccess({ proExpiresAt: Date.now() - day })).toBe(false);
  });
  it("keeps every existing-data right after a pass ends", () => {
    const ended = { proPass: { expiresAt: now - 1, revokedAt: null } };
    expect(planKey(ended, now)).toBe("free");
    expect(existingDataAccess(ended)).toEqual({ read: true, export: true, edit: true, delete: true });
  });
});

describe("defineProPlanConfig", () => {
  it("defaults to warn, the standard storage preset and open gates", () => {
    const c = defineProPlanConfig({ featureGates: { autoTitle: {} } });
    expect(c.enforcement).toBe("warn");
    expect(c.planStoredBytes).toEqual({ free: 1_000_000_000, pro: 50_000_000_000 });
    expect(c.featureGates.autoTitle).toEqual({ requiresPro: false, enabled: true });
  });
  it("takes the large preset for Research and Memory style sites", () => {
    expect(defineProPlanConfig({ planStoredBytes: "large" }).planStoredBytes).toEqual(PRO_PLAN_STORED_BYTES_PRESETS.large);
    expect(PRO_PLAN_STORED_BYTES_PRESETS.large.free).toBe(2_000_000_000);
  });
  it("refuses to gate a protected feature or take bad numbers", () => {
    for (const key of UNLIMITED_FEATURES) {
      expect(() => defineProPlanConfig({ featureGates: { [key]: { requiresPro: true } } })).toThrow(/unlimited/);
    }
    expect(() => defineProPlanConfig({ featureGates: { Notes: {} } })).toThrow(/unlimited/);
    expect(() => defineProPlanConfig({ featureGates: { autoTitle: { freeLimit: -1 } } })).toThrow(/whole number/);
    expect(() => defineProPlanConfig({ planStoredBytes: { free: 5, pro: 4 } })).toThrow(/at least/);
  });
  it("accepts any site-defined key", () => {
    expect(validateProPlanConfig(defineProPlanConfig({ featureGates: { comboReadings: { requiresPro: true }, "unlimited-charts": {} } }))).toEqual([]);
  });
});

describe("checkFeature", () => {
  it("lets protected and ungated features through untouched", () => {
    expect(checkFeature(site, "notes", free, { used: 9e9 }, now)).toMatchObject({ allowed: true, reason: "protected", wouldRefuse: false });
    expect(checkFeature(site, "mcpConnection", free, {}, now).reason).toBe("protected");
    expect(checkFeature(site, "somethingNew", free, {}, now)).toMatchObject({ allowed: true, reason: "ungated" });
    expect(checkFeature(site, "toString", free, {}, now).reason).toBe("ungated");
  });
  it("counts free use against the free limit and reports the reset", () => {
    const ok = checkFeature(site, "voiceTranscription", free, { used: 19 }, now);
    expect(ok).toMatchObject({ allowed: true, reason: "allowed", limit: 20, remaining: 1, windowKey: "2026-12", resetsAt: "2027-01-01T00:00:00.000Z" });
    const over = checkFeature(site, "voiceTranscription", free, { used: 20 }, now);
    expect(over).toMatchObject({ allowed: false, wouldRefuse: true, reason: "limit_reached", limit: 20, remaining: 0, proWouldAllow: true });
    expect(over.message).toMatch(/20 of 20 for voice transcription this month/);
  });
  it("gives Pro the Pro limit and refuses free on Pro-only features", () => {
    expect(checkFeature(site, "voiceTranscription", pro, { used: 20 }, now)).toMatchObject({ allowed: true, limit: 500 });
    expect(checkFeature(site, "scannedPdfOcr", free, {}, now)).toMatchObject({ allowed: false, reason: "requires_pro", proWouldAllow: true });
    expect(checkFeature(site, "scannedPdfOcr", pro, { used: 10_000 }, now)).toMatchObject({ allowed: true, limit: null, remaining: null });
  });
  it("treats an admin as Pro and lifts every non-Pro cap", () => {
    expect(checkFeature(site, "scannedPdfOcr", admin, {}, now)).toMatchObject({ allowed: true, plan: "pro", isAdmin: true });
    expect(checkFeature(site, "voiceTranscription", admin, { used: 100_000, spentCentsThisMonth: 1e6 }, now)).toMatchObject({ allowed: true, limit: null });
    expect(checkFeature(site, "bulkExport", admin, { used: 1_000 }, now).allowed).toBe(true);
  });
  it("still holds an admin to an explicit abuse ceiling", () => {
    expect(checkFeature(site, "ttsMonthlyChars", admin, { used: 1_999_000, requested: 1_000 }, now).allowed).toBe(true);
    expect(checkFeature(site, "ttsMonthlyChars", admin, { used: 1_999_000, requested: 1_001 }, now)).toMatchObject({ allowed: false, reason: "limit_reached", limit: 2_000_000 });
  });
  it("counts TTS characters through requested", () => {
    expect(checkFeature(site, "ttsMonthlyChars", free, { used: 4_000, requested: 1_000 }, now).allowed).toBe(true);
    expect(checkFeature(site, "ttsMonthlyChars", free, { used: 4_000, requested: 1_001 }, now).allowed).toBe(false);
    expect(checkFeature(site, "ttsMonthlyChars", pro, { used: 4_000, requested: 1_001 }, now).allowed).toBe(true);
  });
  it("holds free and Pro to the monthly dollar ceiling", () => {
    expect(checkFeature(site, "voiceTranscription", pro, { used: 1, spentCentsThisMonth: 290, estimatedCents: 10 }, now).allowed).toBe(true);
    const over = checkFeature(site, "voiceTranscription", pro, { used: 1, spentCentsThisMonth: 290, estimatedCents: 11 }, now);
    expect(over).toMatchObject({ allowed: false, reason: "dollar_ceiling_reached", proWouldAllow: false, resetsAt: "2027-01-01T00:00:00.000Z" });
    expect(checkFeature(site, "voiceTranscription", free, { used: 0, spentCentsThisMonth: 301 }, now).reason).toBe("dollar_ceiling_reached");
  });
  it("uses day and total windows", () => {
    expect(checkFeature(site, "autoTitle", free, { used: 100 }, now)).toMatchObject({ allowed: false, windowKey: "2026-12-08", resetsAt: "2026-12-09T00:00:00.000Z" });
    const total = defineProPlanConfig({ enforcement: "on", featureGates: { unlimitedCharts: { freeLimit: 3, window: "total" } } });
    expect(checkFeature(total, "unlimitedCharts", free, { used: 3 }, now)).toMatchObject({ allowed: false, windowKey: "total", resetsAt: null });
    expect(checkFeature(total, "unlimitedCharts", free, { used: 3 }, now).message).toMatch(/this account\.$/);
  });
  it("follows enforcement: off and warn allow but record, on refuses", () => {
    for (const enforcement of ["off", "warn"] as const) {
      const d = checkFeature({ ...site, enforcement }, "scannedPdfOcr", free, {}, now);
      expect(d).toMatchObject({ allowed: true, wouldRefuse: true, reason: "requires_pro", enforcement });
    }
    expect(checkFeature(site, "scannedPdfOcr", free, {}, now).allowed).toBe(false);
  });
  it("refuses a disabled feature for everyone, whatever the enforcement", () => {
    const killed = resolveProPlanConfig({ ...site, enforcement: "off" }, { featureGates: { voiceTranscription: { enabled: false } } });
    for (const who of [free, pro, admin]) {
      expect(checkFeature(killed, "voiceTranscription", who, {}, now)).toMatchObject({ allowed: false, reason: "disabled" });
    }
  });
});

describe("dynamic changes from stored settings, no deploy", () => {
  it("flips requiresPro on and off", () => {
    const on = resolveProPlanConfig(site, { featureGates: { autoTitle: { requiresPro: true } } });
    expect(checkFeature(on, "autoTitle", free, {}, now).reason).toBe("requires_pro");
    const off = resolveProPlanConfig(site, { featureGates: { scannedPdfOcr: { requiresPro: false, freeLimit: 5 } } });
    expect(checkFeature(off, "scannedPdfOcr", free, { used: 4 }, now)).toMatchObject({ allowed: true, limit: 5 });
  });
  it("changes, clears and adds numeric limits", () => {
    const changed = resolveProPlanConfig(site, { featureGates: { voiceTranscription: { freeLimit: 50, monthlyDollarCeilingCents: null } } });
    expect(changed.featureGates.voiceTranscription).toEqual({ requiresPro: false, enabled: true, freeLimit: 50, proLimit: 500, window: "month" });
    expect(checkFeature(changed, "voiceTranscription", free, { used: 30, spentCentsThisMonth: 9_999 }, now).allowed).toBe(true);
    const cleared = resolveProPlanConfig(site, { featureGates: { voiceTranscription: { freeLimit: null } } });
    expect(checkFeature(cleared, "voiceTranscription", free, { used: 10_000 }, now)).toMatchObject({ allowed: true, limit: null });
    const added = resolveProPlanConfig(site, { featureGates: { comboReadings: { requiresPro: true } } });
    expect(checkFeature(added, "comboReadings", free, {}, now).reason).toBe("requires_pro");
  });
  it("changes enforcement and storage bytes", () => {
    const c = resolveProPlanConfig(site, { enforcement: "warn", planStoredBytes: { pro: 60_000_000_000 } });
    expect(c.enforcement).toBe("warn");
    expect(c.planStoredBytes).toEqual({ free: 1_000_000_000, pro: 60_000_000_000 });
  });
  it("ignores invalid stored values instead of trusting them", () => {
    const bad = {
      enforcement: "maybe",
      planStoredBytes: { free: -1, pro: "lots" },
      featureGates: { notes: { requiresPro: true }, autoTitle: { freeLimit: 1.5, requiresPro: "yes", window: "week" }, "bad key": { enabled: false } },
    };
    expect(sanitizeProPlanSettings(bad)).toEqual({});
    expect(resolveProPlanConfig(site, bad)).toEqual(site);
    expect(resolveProPlanConfig(site, "nonsense")).toEqual(site);
    expect(resolveProPlanConfig(site, { planStoredBytes: { free: 70_000_000_000 } }).planStoredBytes).toEqual(site.planStoredBytes);
  });
  it("never mutates the site default", () => {
    const before = JSON.stringify(site);
    resolveProPlanConfig(site, { featureGates: { voiceTranscription: { freeLimit: null, enabled: false } } });
    expect(JSON.stringify(site)).toBe(before);
  });
});

describe("downgrade keeps existing data", () => {
  it("reads, exports, edits and removes the same on every plan", () => {
    for (const who of [free, pro, admin, null]) expect(existingDataAccess(who)).toEqual({ read: true, export: true, edit: true, delete: true });
  });
  it("only blocks new uploads once a former Pro account is over the free cap", () => {
    let counters = emptyCounters(now);
    const proLimits = effectiveLimits(...storageArgs(pro)).limits;
    const file = 1_500_000_000;
    expect(checkUpload(counters, proLimits, file, now)).toBeNull();
    counters = applyCommit(applyReserve(counters, file), file, file, true);
    const freeLimits = effectiveLimits(...storageArgs(free)).limits;
    expect(freeLimits.storedBytesPerUser).toBe(1_000_000_000);
    expect(checkUpload(counters, freeLimits, 1, now)?.limit).toBe("storedBytesPerUser");
    expect(counters.storedBytes).toBe(file);
    // Bulk export stays Pro-only for new runs, but reading and exporting existing data never is.
    expect(checkFeature(site, "bulkExport", free, {}, now).allowed).toBe(false);
    expect(checkFeature(site, "export", free, {}, now).allowed).toBe(true);
    expect(checkFeature(site, "read", free, {}, now).allowed).toBe(true);
  });
});

function storageArgs(access: { isPro: boolean; isAdmin: boolean }) {
  const { plan, site: siteRow } = storageLimitInputs(site, access, { enforcement: "on" });
  return [siteRow, null, plan] as const;
}

describe("storageLimitInputs and v1.5 compatibility", () => {
  it("maps Pro to the Pro cap and leaves admins unbounded", () => {
    expect(effectiveLimits(...storageArgs(admin)).limits.storedBytesPerUser).toBe(ADMIN_UNBOUNDED_BYTES);
    expect(effectiveLimits(...storageArgs(pro)).limits.storedBytesPerUser).toBe(50_000_000_000);
  });
  it("keeps v1.5 stored plan caps and owner overrides above the v2 config", () => {
    const { site: row, plan } = storageLimitInputs(site, pro, { planStoredBytes: { pro: 20_000_000_000 } });
    expect(effectiveLimits(row, null, plan).limits.storedBytesPerUser).toBe(20_000_000_000);
    expect(effectiveLimits(row, { storedBytesPerUser: 7 }, plan).limits.storedBytesPerUser).toBe(7);
    expect(effectiveLimits(row, { planStoredBytes: { pro: 8 } }, plan).limits.storedBytesPerUser).toBe(8);
  });
  it("leaves every v1.5 default untouched for sites that never adopt v2", () => {
    expect(DEFAULT_PLAN_STORED_BYTES).toEqual({ free: 1_000_000_000, pro: 10_000_000_000 });
    expect(effectiveLimits(null, null, "pro").limits.storedBytesPerUser).toBe(10_000_000_000);
    expect(effectiveLimits().enforcement).toBe("off");
  });
});

describe("admin plan patch", () => {
  const actor = "admin:scott";
  it("validates the shape and requires a reason", () => {
    expect(validateAdminPlanPatch({ enforcement: "on", reason: "Launch" })).toEqual([]);
    expect(validateAdminPlanPatch({ enforcement: "on" })).toContain("A reason is required");
    expect(validateAdminPlanPatch({ reason: "x" })).toContain("The change has nothing to apply");
    expect(validateAdminPlanPatch({ reason: "x", isPro: true })).toContain("isPro is not a plan setting");
    expect(validateAdminPlanPatch({ reason: "x", featureGates: { notes: { requiresPro: true } } })[0]).toMatch(/unlimited/);
    expect(validateAdminPlanPatch({ reason: "x", featureGates: { autoTitle: { freeLimit: 2.5, color: "red" } } })).toHaveLength(2);
    expect(validateAdminPlanPatch({ reason: "x", planStoredBytes: { team: 5 } })).toHaveLength(1);
    expect(validateAdminPlanPatch(null)).toEqual(["The change must be an object"]);
  });
  it("applies a change, audits only what changed and takes effect at once", () => {
    const r = applyAdminPlanPatch(site, null, {
      reason: "Voice costs are fine; open it up",
      featureGates: { voiceTranscription: { freeLimit: 40 }, scannedPdfOcr: { requiresPro: false } },
    }, { actor, now });
    if (!r.ok) throw new Error(r.problems.join("; "));
    expect(r.next).toEqual({ featureGates: { voiceTranscription: { freeLimit: 40 }, scannedPdfOcr: { requiresPro: false } } });
    expect(r.audit.map((a) => [a.field, a.before, a.after])).toEqual([
      ["proPlan.featureGates.scannedPdfOcr.requiresPro", true, false],
      ["proPlan.featureGates.voiceTranscription.freeLimit", 20, 40],
    ]);
    expect(r.audit.every((a) => a.actor === actor && a.at === now && a.target === "site" && a.reason === "Voice costs are fine; open it up")).toBe(true);
    const live = resolveProPlanConfig(site, r.next);
    expect(checkFeature(live, "scannedPdfOcr", free, {}, now).allowed).toBe(true);
    expect(checkFeature(live, "voiceTranscription", free, { used: 39 }, now).allowed).toBe(true);
  });
  it("reverts a gate to its code default with null and records it", () => {
    const stored = { featureGates: { voiceTranscription: { freeLimit: 40 } } };
    const r = applyAdminPlanPatch(site, stored, { reason: "Back to default", featureGates: { voiceTranscription: null } }, { actor, now });
    if (!r.ok) throw new Error(r.problems.join("; "));
    expect(r.next).toEqual({});
    expect(r.audit).toMatchObject([{ field: "proPlan.featureGates.voiceTranscription.freeLimit", before: 40, after: 20 }]);
  });
  it("records a cleared limit as null and a new gate field by field", () => {
    const r = applyAdminPlanPatch(site, null, {
      reason: "Try it",
      featureGates: { autoTitle: { freeLimit: null }, comboReadings: { requiresPro: true, enabled: true } },
      enforcement: "warn",
      planStoredBytes: { free: 2_000_000_000 },
    }, { actor, now });
    if (!r.ok) throw new Error(r.problems.join("; "));
    expect(r.audit.map((a) => [a.field, a.before, a.after])).toEqual([
      ["proPlan.enforcement", "on", "warn"],
      ["proPlan.planStoredBytes.free", 1_000_000_000, 2_000_000_000],
      ["proPlan.featureGates.autoTitle.freeLimit", 100, null],
      ["proPlan.featureGates.comboReadings.requiresPro", null, true],
      ["proPlan.featureGates.comboReadings.enabled", null, true],
    ]);
  });
  it("refuses Pro storage below free, a missing actor and bad values, changing nothing", () => {
    expect(applyAdminPlanPatch(site, null, { reason: "x", planStoredBytes: { pro: 5 } }, { actor, now })).toEqual({ ok: false, problems: ["planStoredBytes.pro must be at least planStoredBytes.free"] });
    expect(applyAdminPlanPatch(site, null, { reason: "x", enforcement: "on" }, { actor: "", now }).ok).toBe(false);
    expect(applyAdminPlanPatch(site, null, { reason: "x", featureGates: { byoAi: { requiresPro: true } } }, { actor, now }).ok).toBe(false);
  });
  it("produces no audit rows for a no-op", () => {
    const r = applyAdminPlanPatch(site, null, { reason: "Same", enforcement: "on" }, { actor, now });
    expect(r.ok && r.audit).toEqual([]);
  });
});

describe("inspectProPlan", () => {
  it("lists effective gates with their source and the unlimited list", () => {
    const view = inspectProPlan(site, { enforcement: "warn", featureGates: { autoTitle: { freeLimit: 5 }, comboReadings: { requiresPro: true } } });
    expect(view.enforcement).toBe("warn");
    expect(view.enforcementSource).toBe("stored");
    expect(view.unlimited).toContain("mcpConnection");
    const byKey = Object.fromEntries(view.gates.map((g) => [g.feature, g]));
    expect(byKey.autoTitle).toMatchObject({ freeLimit: 5, window: "day", source: "stored" });
    expect(byKey.comboReadings).toMatchObject({ requiresPro: true, window: "month", source: "stored-only" });
    expect(byKey.scannedPdfOcr.source).toBe("code");
    expect(view.gates.map((g) => g.feature)).toEqual([...view.gates.map((g) => g.feature)].sort());
  });
});

describe("windows and AI text", () => {
  it("keys and resets windows in UTC", () => {
    expect(gateWindowKey("day", now)).toBe("2026-12-08");
    expect(gateWindowKey("month", now)).toBe("2026-12");
    expect(gateWindowKey("total", now)).toBe("total");
    expect(new Date(nextMonthStart(Date.parse("2026-12-31T23:59:59Z"))).toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });
  it("tells an AI what happened and when to retry", () => {
    expect(mcpFeatureText(checkFeature(site, "autoTitle", free, { used: 1 }, now))).toBeNull();
    expect(mcpFeatureText(checkFeature(site, "autoTitle", free, { used: 100 }, now))).toMatch(/^Refused: .* connection is unaffected\. Retry .* after 2026-12-09T00:00:00\.000Z\.$/);
    expect(mcpFeatureText(checkFeature(site, "scannedPdfOcr", free, {}, now))).toMatch(/part of Pro.*do not retry/);
    expect(mcpFeatureText(checkFeature({ ...site, enforcement: "warn" }, "scannedPdfOcr", free, {}, now))).toMatch(/^Warning \(not refused yet\)/);
  });
});

describe("audit R1 regressions", () => {
  it("1: an admin at the Pro cap still uploads; only an explicit admin ceiling binds", () => {
    const counters = { ...emptyCounters(now), storedBytes: 50_000_000_000 };
    const adminLimits = effectiveLimits(...storageArgs(admin)).limits;
    expect(adminLimits.storedBytesPerUser).toBe(ADMIN_UNBOUNDED_BYTES);
    expect(checkUpload(counters, adminLimits, 1, now)).toBeNull();
    expect(checkUpload(counters, effectiveLimits(...storageArgs(pro)).limits, 1, now)?.limit).toBe("storedBytesPerUser");
    const capped = defineProPlanConfig({ planStoredBytes: { admin: 60_000_000_000 } });
    const { site: row, plan } = storageLimitInputs(capped, admin, null);
    expect(plan).toBe("admin");
    expect(effectiveLimits(row, null, plan).limits.storedBytesPerUser).toBe(60_000_000_000);
    // Stored settings can set and then clear the admin ceiling with no deploy.
    const set = applyAdminPlanPatch(site, null, { reason: "Abuse guard", planStoredBytes: { admin: 70_000_000_000 } }, { actor: "a", now });
    if (!set.ok) throw new Error(set.problems.join("; "));
    expect(set.audit.map((a) => [a.field, a.before, a.after])).toEqual([["proPlan.planStoredBytes.admin", null, 70_000_000_000]]);
    expect(resolveProPlanConfig(site, set.next).planStoredBytes.admin).toBe(70_000_000_000);
    const cleared = resolveProPlanConfig(capped, { planStoredBytes: { admin: null } });
    expect(cleared.planStoredBytes.admin).toBeUndefined();
  });
  it("2: lists, words and metadata can never be gated", () => {
    for (const key of ["lists", "words", "metadata"]) {
      expect(UNLIMITED_FEATURES).toContain(key);
      expect(() => defineProPlanConfig({ featureGates: { [key]: { requiresPro: true } } })).toThrow(/unlimited/);
      expect(validateAdminPlanPatch({ reason: "x", featureGates: { [key]: { requiresPro: true } } })[0]).toMatch(/unlimited/);
      expect(resolveProPlanConfig(site, { featureGates: { [key]: { requiresPro: true } } }).featureGates[key]).toBeUndefined();
      expect(checkFeature(site, key, free, {}, now).reason).toBe("protected");
    }
  });
  it("3: refuses arrays as objects and a change past 64 gates", () => {
    expect(validateAdminPlanPatch({ reason: "x", planStoredBytes: [] })).toContain("planStoredBytes must be an object");
    expect(validateAdminPlanPatch({ reason: "x", featureGates: [] })).toContain("featureGates must be an object");
    expect(validateAdminPlanPatch({ reason: "x", featureGates: { autoTitle: [] } })).toContain("autoTitle must be an object or null");
    expect(validateAdminPlanPatch([])).toEqual(["The change must be an object"]);
    expect(applyAdminPlanPatch(site, null, { reason: "x", planStoredBytes: [] as never }, { actor: "a", now }).ok).toBe(false);
    expect(sanitizeProPlanSettings({ planStoredBytes: [1, 2], featureGates: [{ enabled: false }] })).toEqual({});

    const room = 64 - Object.keys(site.featureGates).length;
    const gates = (n: number, from = 0) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`extra${from + i}`, { requiresPro: true }]));
    const full = applyAdminPlanPatch(site, null, { reason: "fill", featureGates: gates(room) }, { actor: "a", now });
    if (!full.ok) throw new Error(full.problems.join("; "));
    expect(Object.keys(full.effective.featureGates)).toHaveLength(64);
    const over = applyAdminPlanPatch(site, full.next, { reason: "one more", featureGates: gates(1, room) }, { actor: "a", now });
    expect(over).toEqual({ ok: false, problems: ["At most 64 feature gates are allowed; this change would make 65"] });
  });
  it("4: proWouldAllow is false when Pro would still hit the spending ceiling or the Pro limit", () => {
    expect(checkFeature(site, "voiceTranscription", free, { used: 20 }, now).proWouldAllow).toBe(true);
    expect(checkFeature(site, "voiceTranscription", free, { used: 20, spentCentsThisMonth: 300, estimatedCents: 5 }, now))
      .toMatchObject({ reason: "limit_reached", proWouldAllow: false });
    expect(checkFeature(site, "voiceTranscription", free, { used: 500 }, now).proWouldAllow).toBe(false);
    const proCeiling = resolveProPlanConfig(site, { featureGates: { scannedPdfOcr: { monthlyDollarCeilingCents: 100, proLimit: 3 } } });
    expect(checkFeature(proCeiling, "scannedPdfOcr", free, { spentCentsThisMonth: 100, estimatedCents: 1 }, now))
      .toMatchObject({ reason: "requires_pro", proWouldAllow: false });
    expect(checkFeature(proCeiling, "scannedPdfOcr", free, { used: 3 }, now).proWouldAllow).toBe(false);
    expect(checkFeature(proCeiling, "scannedPdfOcr", free, { used: 2, spentCentsThisMonth: 50 }, now).proWouldAllow).toBe(true);
  });
  it("5: off emits no warning text; warn and on do", () => {
    const off = checkFeature({ ...site, enforcement: "off" }, "scannedPdfOcr", free, {}, now);
    expect(off).toMatchObject({ allowed: true, wouldRefuse: true });
    expect(mcpFeatureText(off)).toBeNull();
    expect(mcpFeatureText(checkFeature({ ...site, enforcement: "warn" }, "scannedPdfOcr", free, {}, now))).toMatch(/^Warning/);
    expect(mcpFeatureText(checkFeature(site, "scannedPdfOcr", free, {}, now))).toMatch(/^Refused/);
    // The kill switch still explains itself under off, because it really refuses.
    const killed = resolveProPlanConfig({ ...site, enforcement: "off" }, { featureGates: { autoTitle: { enabled: false } } });
    expect(mcpFeatureText(checkFeature(killed, "autoTitle", free, {}, now))).toMatch(/^Refused: .*paused/);
  });
});

describe("audit R2 regressions", () => {
  it("1: enforcement off returns no refusal message on the decision itself", () => {
    const off = { ...site, enforcement: "off" as const };
    for (const [key, usage, who] of [
      ["scannedPdfOcr", {}, free],
      ["voiceTranscription", { used: 20 }, free],
      ["voiceTranscription", { used: 1, spentCentsThisMonth: 400 }, pro],
    ] as const) {
      const d = checkFeature(off, key, who, usage, now);
      expect(d).toMatchObject({ allowed: true, wouldRefuse: true, message: null });
    }
    expect(checkFeature({ ...site, enforcement: "warn" }, "scannedPdfOcr", free, {}, now).message).toMatch(/part of Pro/);
    // The kill switch really refuses, so it keeps its message even under off.
    const killed = resolveProPlanConfig(off, { featureGates: { autoTitle: { enabled: false } } });
    expect(checkFeature(killed, "autoTitle", free, {}, now)).toMatchObject({ allowed: false, message: expect.stringMatching(/paused/) });
  });
  it("2: runtime resolution never exceeds 64 gates and drops extras deterministically", () => {
    const sixtyFour = defineProPlanConfig({
      featureGates: Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`base${String(i).padStart(2, "0")}`, { freeLimit: 1 }])),
    });
    const stored = { featureGates: { zzExtra: { requiresPro: true }, aaExtra: { requiresPro: true }, base00: { freeLimit: 9 } } };
    const resolved = resolveProPlanConfig(sixtyFour, stored);
    expect(Object.keys(resolved.featureGates)).toHaveLength(64);
    expect(resolved.featureGates.aaExtra).toBeUndefined();
    expect(resolved.featureGates.base00.freeLimit).toBe(9);
    expect(validateProPlanConfig(resolved)).toEqual([]);

    const sixtyTwo = defineProPlanConfig({
      featureGates: Object.fromEntries(Array.from({ length: 62 }, (_, i) => [`base${String(i).padStart(2, "0")}`, {}])),
    });
    const extras = { featureGates: { zzExtra: { requiresPro: true }, mmExtra: { requiresPro: true }, aaExtra: { requiresPro: true } } };
    const reordered = { featureGates: { aaExtra: { requiresPro: true }, zzExtra: { requiresPro: true }, mmExtra: { requiresPro: true } } };
    const a = resolveProPlanConfig(sixtyTwo, extras);
    expect(Object.keys(a.featureGates)).toHaveLength(64);
    expect(a.featureGates.aaExtra).toBeDefined();
    expect(a.featureGates.mmExtra).toBeDefined();
    expect(a.featureGates.zzExtra).toBeUndefined();
    expect(resolveProPlanConfig(sixtyTwo, reordered)).toEqual(a);
    expect(inspectProPlan(sixtyTwo, extras).gates).toHaveLength(64);
  });
});

describe("audit R3 regressions", () => {
  const bad = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  it("1: NaN or non-finite usage can never bypass an enforced count limit", () => {
    for (const v of bad) {
      for (const usage of [{ used: v }, { used: 0, requested: v }]) {
        const d = checkFeature(site, "voiceTranscription", free, usage, now);
        expect(d).toMatchObject({ allowed: false, wouldRefuse: true, reason: "limit_reached", remaining: "requested" in usage ? 20 : 0 });
        expect(d.message).not.toMatch(/NaN|Infinity|∞/);
        // Pro over its own count limit too.
        expect(checkFeature(site, "voiceTranscription", pro, usage, now)).toMatchObject({ allowed: false, reason: "limit_reached" });
        // An explicit admin ceiling is enforced as well.
        expect(checkFeature(site, "ttsMonthlyChars", admin, usage, now)).toMatchObject({ allowed: false, reason: "limit_reached" });
        // Warn still flags it rather than passing silently.
        expect(checkFeature({ ...site, enforcement: "warn" }, "voiceTranscription", free, usage, now)).toMatchObject({ allowed: true, wouldRefuse: true });
      }
    }
    // A non-number sneaking in from untyped callers also fails closed.
    expect(checkFeature(site, "voiceTranscription", free, { used: "3" as unknown as number }, now).allowed).toBe(false);
    // Missing values keep their defaults, and finite negatives still clamp to zero.
    expect(checkFeature(site, "voiceTranscription", free, { used: undefined, requested: undefined }, now).allowed).toBe(true);
    expect(checkFeature(site, "voiceTranscription", free, { used: -5 }, now)).toMatchObject({ allowed: true, used: 0 });
  });
  it("1: NaN or non-finite spend can never bypass an enforced spending ceiling", () => {
    for (const v of bad) {
      for (const usage of [{ spentCentsThisMonth: v }, { estimatedCents: v }]) {
        expect(checkFeature(site, "voiceTranscription", pro, { used: 1, ...usage }, now))
          .toMatchObject({ allowed: false, reason: "dollar_ceiling_reached" });
      }
    }
    // Pro is never offered as a fix for an unreadable spend total.
    const lifted = checkFeature(site, "voiceTranscription", free, { used: 20, spentCentsThisMonth: Number.NaN }, now);
    expect(lifted).toMatchObject({ allowed: false, reason: "limit_reached", proWouldAllow: false });
    // Admins stay exempt from the spending ceiling.
    expect(checkFeature(site, "voiceTranscription", admin, { spentCentsThisMonth: Number.NaN }, now).allowed).toBe(true);
  });
  it("1: a NaN limit in a hand-built config refuses rather than allowing", () => {
    const broken: ProPlanConfig = { ...site, featureGates: { ...site.featureGates, autoTitle: { requiresPro: false, enabled: true, freeLimit: Number.NaN, monthlyDollarCeilingCents: Number.NaN } } };
    expect(checkFeature(broken, "autoTitle", free, {}, now).allowed).toBe(false);
    const spendOnly: ProPlanConfig = { ...site, featureGates: { autoTitle: { requiresPro: false, enabled: true, monthlyDollarCeilingCents: Number.NaN } } };
    expect(checkFeature(spendOnly, "autoTitle", free, {}, now)).toMatchObject({ allowed: false, reason: "dollar_ceiling_reached" });
  });
  it("2: stored gates named after Object.prototype members never read the prototype", () => {
    for (const key of ["constructor", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString"]) {
      const resolved = resolveProPlanConfig(site, { featureGates: { [key]: { freeLimit: 2 } } });
      expect(Object.prototype.hasOwnProperty.call(resolved.featureGates, key)).toBe(true);
      expect(resolved.featureGates[key]).toEqual({ requiresPro: false, enabled: true, freeLimit: 2 });
      expect(validateProPlanConfig(resolved)).toEqual([]);
      // Usable for everyone up to the limit, refused above it; never silently disabled.
      expect(checkFeature(resolved, key, free, { used: 1 }, now)).toMatchObject({ allowed: true, reason: "allowed", limit: 2 });
      expect(checkFeature(resolved, key, free, { used: 2 }, now)).toMatchObject({ allowed: false, reason: "limit_reached" });
      expect(checkFeature(resolved, key, pro, {}, now)).toMatchObject({ allowed: true, reason: "allowed" });
      // Without a stored gate the key is simply ungated, not read from the prototype.
      expect(checkFeature(site, key, free, {}, now).reason).toBe("ungated");
      // The admin patch path builds the same gate.
      const patched = applyAdminPlanPatch(site, {}, { featureGates: { [key]: { freeLimit: 2 } }, reason: "R3" }, { actor: "admin", now });
      expect(patched.ok).toBe(true);
      if (patched.ok) {
        expect(patched.next.featureGates?.[key]).toEqual({ freeLimit: 2 });
        expect(patched.effective.featureGates[key]).toEqual({ requiresPro: false, enabled: true, freeLimit: 2 });
      }
      expect(inspectProPlan(site, { featureGates: { [key]: { freeLimit: 2 } } }).gates.find((g) => g.feature === key))
        .toMatchObject({ enabled: true, requiresPro: false, freeLimit: 2, source: "stored-only" });
    }
  });
  it("2: __proto__ keys and inherited settings are ignored, never merged", () => {
    const stored = JSON.parse('{"featureGates":{"__proto__":{"enabled":false},"autoTitle":{"freeLimit":3}}}');
    const resolved = resolveProPlanConfig(site, stored);
    expect(Object.getPrototypeOf(resolved.featureGates)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(resolved.featureGates, "__proto__")).toBe(false);
    expect(resolved.featureGates.autoTitle.freeLimit).toBe(3);
    expect(({} as Record<string, unknown>).enabled).toBeUndefined();
    // Settings only reachable through a prototype are not stored settings.
    const inherited = Object.create({ enforcement: "off", featureGates: { autoTitle: { enabled: false } } });
    expect(sanitizeProPlanSettings(inherited)).toEqual({});
    const gateProto = { featureGates: { autoTitle: Object.assign(Object.create(null), { freeLimit: 4 }) } };
    expect(sanitizeProPlanSettings(gateProto)).toEqual({ featureGates: { autoTitle: { freeLimit: 4 } } });
    // A storage preset named after a prototype member is unknown, not a function.
    expect(() => defineProPlanConfig({ planStoredBytes: "toString" as "standard" })).toThrow(/Unknown storage preset/);
  });
});

describe("audit R4 regressions", () => {
  // Hand-built (not via defineProPlanConfig, which would reject Infinity).
  const handBuilt: ProPlanConfig = {
    enforcement: "on",
    planStoredBytes: { free: 1, pro: 2 },
    featureGates: {
      infiniteCount: { requiresPro: false, enabled: true, freeLimit: Infinity, proLimit: Infinity },
      infiniteCeiling: { requiresPro: false, enabled: true, monthlyDollarCeilingCents: Infinity },
      proOnlyInfinite: { requiresPro: true, enabled: true, proLimit: Infinity, monthlyDollarCeilingCents: Infinity },
    },
  };
  it("refuses non-finite usage against an Infinity count limit", () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(checkFeature(handBuilt, "infiniteCount", free, { used: bad }, now)).toMatchObject({ allowed: false, reason: "limit_reached" });
      expect(checkFeature(handBuilt, "infiniteCount", pro, { requested: bad }, now)).toMatchObject({ allowed: false, reason: "limit_reached" });
    }
    expect(checkFeature(handBuilt, "infiniteCount", free, { used: 1e15 }, now).allowed).toBe(true);
  });
  it("refuses non-finite spend against an Infinity spending ceiling", () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(checkFeature(handBuilt, "infiniteCeiling", free, { spentCentsThisMonth: bad }, now)).toMatchObject({ allowed: false, reason: "dollar_ceiling_reached" });
      expect(checkFeature(handBuilt, "infiniteCeiling", pro, { estimatedCents: bad }, now)).toMatchObject({ allowed: false, reason: "dollar_ceiling_reached" });
    }
    expect(checkFeature(handBuilt, "infiniteCeiling", free, { spentCentsThisMonth: 1e12 }, now).allowed).toBe(true);
  });
  it("never promises Pro would allow non-finite usage or spend", () => {
    expect(checkFeature(handBuilt, "proOnlyInfinite", free, { used: NaN }, now)).toMatchObject({ reason: "requires_pro", proWouldAllow: false });
    expect(checkFeature(handBuilt, "proOnlyInfinite", free, { spentCentsThisMonth: Infinity }, now)).toMatchObject({ reason: "requires_pro", proWouldAllow: false });
    expect(checkFeature(handBuilt, "proOnlyInfinite", free, { used: 5 }, now).proWouldAllow).toBe(true);
  });
});
