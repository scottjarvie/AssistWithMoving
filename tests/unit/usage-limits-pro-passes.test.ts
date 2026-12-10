import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DAY_MS, DEFAULT_PRO_PASS_DAYS, MAX_PRO_PASS_DAYS, MAX_PRO_PASS_TIME_MS, PRO_PASS_DURATION_PRESETS, ProPassError,
  USAGE_LIMITS_PRO_PASSES_VERSION, attachProPassUser, createProPass, extendProPass, findActiveProPass,
  applyProPassGrant, isProPassActive, normalizeProPassEmail, planProPassGrant, proPassStatus, regrantProPass, revokeProPass, type ProPassRecord,
} from "../../convex/lib/usageLimits/proPasses";
import { checkFeature, defineProPlanConfig, existingDataAccess, hasProAccess, planKey, storageLimitInputs } from "../../convex/lib/usageLimits/proGates";

const now = Date.parse("2026-12-08T15:00:00Z");
const admin = "user_scott";

const grant = (over: Partial<Parameters<typeof createProPass>[0]> = {}) =>
  createProPass({ email: "Friend@Example.com", grantedBy: admin, now, ...over });

const code = (fn: () => unknown) => {
  try { fn(); } catch (e) { return e instanceof ProPassError ? e.code : `not a ProPassError: ${String(e)}`; }
  return "no error";
};

describe("version and defaults", () => {
  it("ships v1.0.0 with a one-year default", () => {
    expect(USAGE_LIMITS_PRO_PASSES_VERSION).toBe("1.1.0");
    expect(DEFAULT_PRO_PASS_DAYS).toBe(365);
    expect(PRO_PASS_DURATION_PRESETS).toEqual([30, 90, 365]);
    expect(Object.isFrozen(PRO_PASS_DURATION_PRESETS)).toBe(true);
  });
  it("contains no payment code and imports nothing", () => {
    const source = readFileSync(new URL("../../convex/lib/usageLimits/proPasses.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/stripe|checkout|invoice|subscription|price_/i);
    expect(source).not.toMatch(/^import /m);
    const gates = readFileSync(new URL("../../convex/lib/usageLimits/proGates.ts", import.meta.url), "utf8");
    expect(gates).not.toMatch(/stripe/i);
    expect(gates).not.toMatch(/from "\.\/(?:pro-passes|proPasses)"/);
    // Both modules share the same time bound and use Object.hasOwn, never the mutable prototype method.
    expect(gates).toContain(`MAX_PASS_TIME_MS = 16_725_225_600_000`);
    expect(source).toContain(`MAX_PRO_PASS_TIME_MS = 16_725_225_600_000`);
    for (const text of [source, gates]) expect(text).not.toMatch(/hasOwnProperty\.call/);
  });
});

describe("normalizeProPassEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeProPassEmail("  Friend.Name+test@Example.CO.uk \n")).toBe("friend.name+test@example.co.uk");
    expect(normalizeProPassEmail("a@b.io")).toBe("a@b.io");
  });
  it("rejects anything that is not a real-looking address", () => {
    for (const bad of [
      "", "   ", "friend", "friend@", "@example.com", "friend@example", "friend@@example.com", "a@b@c.com",
      "fri end@example.com", "friend@exa mple.com", ".friend@example.com", "friend.@example.com", "fr..iend@example.com",
      "friend@-example.com", "friend@example-.com", "friend@example..com", "friend@example.c", "friend@example.123",
      `${"a".repeat(65)}@example.com`, `a@${"b".repeat(250)}.com`, "friend@exam_ple.com", "<friend@example.com>",
    ]) {
      expect(normalizeProPassEmail(bad), bad).toBeNull();
    }
    for (const bad of [null, undefined, 42, {}, ["a@b.io"]]) expect(normalizeProPassEmail(bad)).toBeNull();
  });
});

describe("createProPass", () => {
  it("grants a pre-signup friend one year by email", () => {
    const pass = grant({ note: "  Beta tester  " });
    expect(pass).toEqual({
      email: "friend@example.com", userId: null, grantedAt: now, expiresAt: now + 365 * DAY_MS, durationDays: 365,
      note: "Beta tester", grantedBy: admin, revokedAt: null, revokedReason: null, lastExtendedAt: null,
    });
    expect("id" in pass).toBe(false);
    expect(isProPassActive(pass, now)).toBe(true);
  });
  it("grants by user id alone, or both, and passes an id through", () => {
    expect(createProPass({ userId: " user_abc ", grantedBy: admin, now })).toMatchObject({ email: null, userId: "user_abc" });
    expect(createProPass({ id: "row1", email: "a@b.io", userId: "user_abc", grantedBy: admin, now, durationDays: 30 }))
      .toMatchObject({ id: "row1", email: "a@b.io", userId: "user_abc", durationDays: 30, expiresAt: now + 30 * DAY_MS });
  });
  it("takes any whole number of days from 1 to the maximum", () => {
    for (const d of [1, 30, 90, 365, 400, MAX_PRO_PASS_DAYS]) expect(grant({ durationDays: d }).expiresAt).toBe(now + d * DAY_MS);
  });
  it("fails closed on a bad duration", () => {
    for (const d of [0, -1, 1.5, NaN, Infinity, -Infinity, MAX_PRO_PASS_DAYS + 1, "365" as unknown as number]) {
      expect(code(() => grant({ durationDays: d })), String(d)).toBe("invalid_duration");
    }
  });
  it("fails closed on a non-finite now", () => {
    for (const t of [NaN, Infinity, -Infinity, undefined as unknown as number, "now" as unknown as number]) {
      expect(code(() => grant({ now: t })), String(t)).toBe("invalid_time");
    }
  });
  it("refuses a bad email, a bad user id, no identity, a long note or no admin", () => {
    expect(code(() => grant({ email: "nope" }))).toBe("invalid_email");
    expect(code(() => grant({ email: null, userId: "   " }))).toBe("invalid_user_id");
    expect(code(() => grant({ email: null, userId: "user\u0000x" }))).toBe("invalid_user_id");
    expect(code(() => createProPass({ grantedBy: admin, now }))).toBe("missing_identity");
    expect(code(() => grant({ email: "" }))).toBe("missing_identity");
    expect(code(() => grant({ note: "x".repeat(501) }))).toBe("invalid_note");
    expect(code(() => grant({ grantedBy: "  " }))).toBe("invalid_granted_by");
    expect(grant({ note: "   " }).note).toBeNull();
  });
});

describe("isProPassActive and proPassStatus", () => {
  const pass = grant();
  it("is active up to, not at, the exact 365-day boundary", () => {
    const end = now + 365 * DAY_MS;
    expect(pass.expiresAt).toBe(end);
    expect(isProPassActive(pass, end - 1)).toBe(true);
    expect(isProPassActive(pass, end)).toBe(false);
    expect(isProPassActive(pass, end + 1)).toBe(false);
    expect(proPassStatus(pass, end - 1)).toEqual({ status: "expiring_soon", daysRemaining: 1, expiresAt: end });
    expect(proPassStatus(pass, end)).toEqual({ status: "expired", daysRemaining: 0, expiresAt: end });
  });
  it("counts days and flags the last 30 as expiring soon", () => {
    expect(proPassStatus(pass, now)).toEqual({ status: "active", daysRemaining: 365, expiresAt: pass.expiresAt });
    expect(proPassStatus(pass, pass.expiresAt - 31 * DAY_MS).status).toBe("active");
    expect(proPassStatus(pass, pass.expiresAt - 30 * DAY_MS)).toMatchObject({ status: "expiring_soon", daysRemaining: 30 });
    expect(proPassStatus(pass, pass.expiresAt - 1.5 * DAY_MS).daysRemaining).toBe(2);
  });
  it("fails closed on NaN or Infinity times and odd revokedAt values", () => {
    for (const t of [NaN, Infinity, -Infinity]) {
      expect(isProPassActive(pass, t)).toBe(false);
      expect(proPassStatus(pass, t).status).toBe("expired");
    }
    for (const e of [NaN, Infinity, -Infinity, undefined as unknown as number, "2027" as unknown as number]) {
      expect(isProPassActive({ ...pass, expiresAt: e }, now)).toBe(false);
      expect(proPassStatus({ ...pass, expiresAt: e }, now)).toMatchObject({ status: "expired", expiresAt: null });
    }
    for (const r of [0, NaN, now + DAY_MS]) {
      expect(isProPassActive({ ...pass, revokedAt: r }, now)).toBe(false);
      expect(proPassStatus({ ...pass, revokedAt: r }, now).status).toBe("revoked");
    }
    expect(isProPassActive(null, now)).toBe(false);
    expect(isProPassActive(undefined, now)).toBe(false);
  });
});

describe("revokeProPass", () => {
  it("ends the pass now and keeps the record for the audit trail", () => {
    const pass = grant({ id: "p1", note: "tester" });
    const later = now + 10 * DAY_MS;
    const revoked = revokeProPass(pass, later, "  Left the beta ");
    expect(revoked).toEqual({ ...pass, revokedAt: later, revokedReason: "Left the beta" });
    expect(pass.revokedAt).toBeNull();
    expect(isProPassActive(revoked, later)).toBe(false);
    expect(proPassStatus(revoked, later)).toMatchObject({ status: "revoked", daysRemaining: 0 });
  });
  it("is idempotent and keeps the first revoke", () => {
    const once = revokeProPass(grant(), now + 1, "first");
    expect(revokeProPass(once, now + 2, "second")).toBe(once);
  });
  it("refuses a bad now", () => expect(code(() => revokeProPass(grant(), NaN))).toBe("invalid_time"));
});

describe("extendProPass", () => {
  it("extends an active pass from its current end, one year by default", () => {
    const pass = grant();
    const at = now + 100 * DAY_MS;
    const next = extendProPass(pass, undefined, at);
    expect(next.expiresAt).toBe(pass.expiresAt + 365 * DAY_MS);
    expect(next).toMatchObject({ durationDays: 730, lastExtendedAt: at, grantedAt: now, revokedAt: null });
  });
  it("extends an expired pass from now, never giving back the gap", () => {
    const pass = grant({ durationDays: 30 });
    const at = pass.expiresAt + 50 * DAY_MS;
    const next = extendProPass(pass, 90, at);
    expect(next.expiresAt).toBe(at + 90 * DAY_MS);
    expect(isProPassActive(next, at)).toBe(true);
  });
  it("extends from now when the stored end is unreadable", () => {
    expect(extendProPass({ ...grant(), expiresAt: NaN }, 30, now).expiresAt).toBe(now + 30 * DAY_MS);
  });
  it("never un-revokes", () => {
    const revoked = revokeProPass(grant(), now + 1);
    expect(code(() => extendProPass(revoked, 365, now + 2))).toBe("revoked");
    expect(code(() => extendProPass({ ...grant(), revokedAt: 0 }, 365, now))).toBe("revoked");
  });
  it("fails closed on bad days or a bad now", () => {
    expect(code(() => extendProPass(grant(), 0, now))).toBe("invalid_duration");
    expect(code(() => extendProPass(grant(), NaN, now))).toBe("invalid_duration");
    expect(code(() => extendProPass(grant(), 30, Infinity))).toBe("invalid_time");
  });
});

describe("regrantProPass", () => {
  it("is the only way back from revoked, with a fresh period from now", () => {
    const revoked = revokeProPass(grant({ id: "p1", userId: "user_f" }), now + DAY_MS, "oops");
    const at = now + 2 * DAY_MS;
    const back = regrantProPass(revoked, { grantedBy: "user_other_admin", now: at });
    expect(back).toMatchObject({
      id: "p1", email: "friend@example.com", userId: "user_f", grantedAt: at, expiresAt: at + 365 * DAY_MS,
      durationDays: 365, grantedBy: "user_other_admin", revokedAt: null, revokedReason: null,
    });
    expect(isProPassActive(back, at)).toBe(true);
  });
  it("keeps or replaces the note and validates its input", () => {
    const pass = grant({ note: "keep me" });
    expect(regrantProPass(pass, { grantedBy: admin, now }).note).toBe("keep me");
    expect(regrantProPass(pass, { grantedBy: admin, now, note: null }).note).toBeNull();
    expect(code(() => regrantProPass(pass, { grantedBy: admin, now: NaN }))).toBe("invalid_time");
    expect(code(() => regrantProPass(pass, { grantedBy: admin, now, durationDays: 0 }))).toBe("invalid_duration");
    expect(code(() => regrantProPass(pass, { grantedBy: "", now }))).toBe("invalid_granted_by");
  });
});

describe("attachProPassUser", () => {
  const me = { userId: "user_f", email: "FRIEND@example.com ", emailVerified: true };
  it("binds an active email pass to the account with that verified email", () => {
    const pass = grant();
    const bound = attachProPassUser(pass, me, now);
    expect(bound).toMatchObject({ userId: "user_f", email: "friend@example.com" });
    expect(attachProPassUser(bound, me, now)).toBe(bound);
    expect(attachProPassUser(bound, { userId: "user_f" }, now)).toBe(bound);
  });
  it("refuses a user id alone or an unverified email", () => {
    const pass = grant();
    expect(code(() => attachProPassUser(pass, { userId: "user_f" }, now))).toBe("unverified_email");
    expect(code(() => attachProPassUser(pass, { userId: "user_f", email: "friend@example.com" }, now))).toBe("unverified_email");
    expect(code(() => attachProPassUser(pass, { ...me, emailVerified: false }, now))).toBe("unverified_email");
    const inherited = Object.assign(Object.create({ emailVerified: true }), { userId: "user_f", email: "friend@example.com" });
    expect(code(() => attachProPassUser(pass, inherited, now))).toBe("unverified_email");
  });
  it("refuses the wrong email, the wrong account, an ended pass and bad input", () => {
    const pass = grant();
    expect(code(() => attachProPassUser(pass, { ...me, email: "someone@example.com" }, now))).toBe("email_mismatch");
    expect(code(() => attachProPassUser(createProPass({ userId: "user_x", grantedBy: admin, now }), me, now))).toBe("user_mismatch");
    const bound = attachProPassUser(pass, me, now);
    expect(code(() => attachProPassUser(bound, { userId: "user_g", email: "friend@example.com", emailVerified: true }, now))).toBe("user_mismatch");
    expect(code(() => attachProPassUser(revokeProPass(pass, now), me, now))).toBe("inactive");
    expect(code(() => attachProPassUser(pass, me, pass.expiresAt))).toBe("inactive");
    expect(code(() => attachProPassUser(pass, { ...me, userId: " " }, now))).toBe("invalid_user_id");
    expect(code(() => attachProPassUser(pass, me, NaN))).toBe("invalid_time");
  });
});

describe("findActiveProPass", () => {
  const emailPass = grant({ id: "email" });
  const longer = grant({ id: "longer", email: "FRIEND@example.com", durationDays: 400 });
  const bound = createProPass({ id: "bound", email: "bound@example.com", userId: "user_b", grantedBy: admin, now });
  const expired = grant({ id: "expired", durationDays: 1, email: "old@example.com" });
  const revoked = revokeProPass(grant({ id: "revoked", email: "gone@example.com" }), now);
  const all: ProPassRecord[] = [emailPass, longer, bound, expired, revoked];

  it("finds a pre-signup email pass by normalized email, latest end first", () => {
    expect(findActiveProPass(all, { email: "  Friend@EXAMPLE.com ", emailVerified: true }, now)?.id).toBe("longer");
    expect(findActiveProPass([emailPass], { userId: "user_new", email: "friend@example.com", emailVerified: true }, now)?.id).toBe("email");
  });
  it("matches a bound pass by user id only", () => {
    expect(findActiveProPass(all, { userId: "user_b" }, now)?.id).toBe("bound");
    expect(findActiveProPass(all, { email: "bound@example.com", emailVerified: true }, now)).toBeNull();
    expect(findActiveProPass(all, { userId: "user_x", email: "bound@example.com", emailVerified: true }, now)).toBeNull();
  });
  it("skips expired and revoked passes", () => {
    expect(findActiveProPass(all, { email: "old@example.com", emailVerified: true }, now + 2 * DAY_MS)).toBeNull();
    expect(findActiveProPass(all, { email: "gone@example.com", emailVerified: true }, now)).toBeNull();
  });
  it("matches an email only when it is verified as an own true", () => {
    expect(findActiveProPass(all, { email: "friend@example.com" }, now)).toBeNull();
    expect(findActiveProPass(all, { email: "friend@example.com", emailVerified: false }, now)).toBeNull();
    expect(findActiveProPass(all, { email: "friend@example.com", emailVerified: "true" as unknown as boolean }, now)).toBeNull();
    expect(findActiveProPass(all, Object.assign(Object.create({ emailVerified: true }), { email: "friend@example.com" }), now)).toBeNull();
    // An authenticated user id still matches its bound pass with no email at all.
    expect(findActiveProPass(all, { userId: "user_b", emailVerified: false }, now)?.id).toBe("bound");
  });
  it("reads pass and identity fields as own properties only", () => {
    const inheritedPass = Object.assign(Object.create({ expiresAt: now + DAY_MS, revokedAt: null }), { email: "friend@example.com", userId: null });
    expect(findActiveProPass([inheritedPass], { email: "friend@example.com", emailVerified: true }, now)).toBeNull();
    const inheritedUser = Object.assign(Object.create({ userId: "user_b" }), { ...emailPass, userId: undefined });
    delete (inheritedUser as { userId?: unknown }).userId;
    expect(findActiveProPass([inheritedUser], { userId: "user_b" }, now)).toBeNull();
    expect(findActiveProPass(all, Object.create({ userId: "user_b" }), now)).toBeNull();
    expect(isProPassActive(Object.create({ expiresAt: now + DAY_MS }), now)).toBe(false);
  });
  it("fails closed on missing identity or a bad now", () => {
    expect(findActiveProPass(all, {}, now)).toBeNull();
    expect(findActiveProPass(all, { email: "not an email", emailVerified: true }, now)).toBeNull();
    expect(findActiveProPass(all, { email: "friend@example.com", emailVerified: true }, NaN)).toBeNull();
    expect(findActiveProPass(null, { email: "friend@example.com", emailVerified: true }, now)).toBeNull();
  });
});

describe("planProPassGrant", () => {
  const unbound = grant({ id: "unbound" });
  const bound = createProPass({ id: "bound", email: "bound@example.com", userId: "user_b", grantedBy: admin, now });
  it("creates when nothing matches", () => {
    expect(planProPassGrant([unbound, bound], { email: "new@example.com" }, now)).toEqual({ action: "create" });
    expect(planProPassGrant(null, { userId: "user_new" }, now)).toEqual({ action: "create" });
  });
  it("extends an active match and re-grants an ended or revoked one", () => {
    expect(planProPassGrant([unbound], { email: " FRIEND@example.com" }, now)).toEqual({ action: "extend", pass: unbound, bindUserId: null, supersede: [] });
    expect(planProPassGrant([bound], { userId: "user_b" }, now)).toEqual({ action: "extend", pass: bound, bindUserId: null, supersede: [] });
    expect(planProPassGrant([bound], { userId: "user_b", email: "bound@example.com" }, now)).toEqual({ action: "extend", pass: bound, bindUserId: null, supersede: [] });
    const revoked = revokeProPass(unbound, now);
    expect(planProPassGrant([revoked], { email: "friend@example.com" }, now)).toEqual({ action: "regrant", pass: revoked, bindUserId: null, supersede: [] });
    expect(planProPassGrant([unbound], { email: "friend@example.com" }, unbound.expiresAt)).toEqual({ action: "regrant", pass: unbound, bindUserId: null, supersede: [] });
  });
  it("prefers the named account's own pass, even an ended one, over an active unbound email pass", () => {
    const endedBound = createProPass({ id: "endedBound", email: null, userId: "user_f", grantedBy: admin, now, durationDays: 1 });
    const at = now + 2 * DAY_MS;
    expect(planProPassGrant([unbound, endedBound], { userId: "user_f", email: "friend@example.com" }, at))
      .toEqual({ action: "regrant", pass: endedBound, bindUserId: null, supersede: [] });
  });
  it("binds an unbound email pass to the named account only with proof it owns the email", () => {
    expect(planProPassGrant([unbound], { userId: "user_f", email: "friend@example.com", userEmailVerified: true }, now))
      .toEqual({ action: "extend", pass: unbound, bindUserId: "user_f", supersede: [] });
    for (const proof of [undefined, false, "true" as unknown as boolean]) {
      expect(planProPassGrant([unbound], { userId: "user_f", email: "friend@example.com", userEmailVerified: proof }, now))
        .toEqual({ action: "extend", pass: unbound, bindUserId: null, supersede: [] });
    }
    const inherited = Object.assign(Object.create({ userEmailVerified: true }), { userId: "user_f", email: "friend@example.com" });
    expect(planProPassGrant([unbound], inherited, now)).toEqual({ action: "extend", pass: unbound, bindUserId: null, supersede: [] });
  });
  it("refuses records with a missing or invalid user id field", () => {
    const missing = { ...unbound } as Partial<ProPassRecord>;
    delete missing.userId;
    for (const bad of [missing, { ...unbound, userId: undefined }, { ...unbound, userId: " user_f " }, { ...unbound, userId: 7 as unknown as string },
      Object.assign(Object.create({ userId: null }), { ...missing })]) {
      expect(code(() => planProPassGrant([bad as ProPassRecord], { email: "friend@example.com" }, now))).toBe("invalid_pass");
      expect(findActiveProPass([bad as ProPassRecord], { email: "friend@example.com", emailVerified: true }, now)).toBeNull();
      expect(code(() => attachProPassUser(bad as ProPassRecord, { userId: "user_f", email: "friend@example.com", emailVerified: true }, now))).toBe("invalid_pass");
      expect(code(() => extendProPass(bad as ProPassRecord, 30, now))).toBe("invalid_pass");
      expect(code(() => regrantProPass(bad as ProPassRecord, { grantedBy: admin, now }))).toBe("invalid_pass");
    }
    // Unrelated malformed rows do not block a grant for someone else.
    expect(planProPassGrant([missing as ProPassRecord], { email: "new@example.com" }, now)).toEqual({ action: "create" });
  });
  it("never renews another account's pass by email", () => {
    expect(code(() => planProPassGrant([bound], { email: "bound@example.com" }, now))).toBe("email_linked");
    expect(planProPassGrant([bound], { email: "bound@example.com", userId: "user_other" }, now)).toEqual({ action: "create" });
    // A user id never picks up an unbound pass for a different email.
    expect(planProPassGrant([unbound], { userId: "user_b", email: "other@example.com" }, now)).toEqual({ action: "create" });
  });
  it("validates its input", () => {
    expect(code(() => planProPassGrant([], {}, now))).toBe("missing_identity");
    expect(code(() => planProPassGrant([], { email: "nope" }, now))).toBe("invalid_email");
    expect(code(() => planProPassGrant([], { userId: "  " }, now))).toBe("invalid_user_id");
    expect(code(() => planProPassGrant([], { email: "a@b.io" }, NaN))).toBe("invalid_time");
  });
});

describe("applyProPassGrant", () => {
  const unbound = grant({ id: "unbound", note: "old" });
  it("creates a one-year pass when nothing matches", () => {
    const r = applyProPassGrant([], { email: "New@example.com", grantedBy: admin, now });
    expect(r).toMatchObject({ action: "create", previous: null, pass: { email: "new@example.com", userId: null, expiresAt: now + 365 * DAY_MS } });
  });
  it("renews but keeps an unbound pass unbound without proof the account owns the email", () => {
    const r = applyProPassGrant([unbound], { email: "friend@example.com", userId: "user_wrong", grantedBy: admin, now });
    expect(r).toMatchObject({ action: "extend", pass: { id: "unbound", userId: null } });
  });
  it("extends and binds an unbound pass for a named account in one record", () => {
    const r = applyProPassGrant([unbound], { email: "friend@example.com", userId: "user_f", userEmailVerified: true, grantedBy: admin, now });
    expect(r.action).toBe("extend");
    expect(r.previous).toBe(unbound);
    expect(r.pass).toMatchObject({ id: "unbound", userId: "user_f", expiresAt: unbound.expiresAt + 365 * DAY_MS, note: "old" });
  });
  it("re-grants a revoked pass with a new note", () => {
    const r = applyProPassGrant([revokeProPass(unbound, now)], { email: "friend@example.com", note: "back", durationDays: 90, grantedBy: admin, now: now + 1 });
    expect(r).toMatchObject({ action: "regrant", pass: { revokedAt: null, note: "back", expiresAt: now + 1 + 90 * DAY_MS } });
  });
  it("refuses a conflict and bad input before writing anything", () => {
    const bound = createProPass({ email: "b@example.com", userId: "user_b", grantedBy: admin, now });
    expect(code(() => applyProPassGrant([bound], { email: "b@example.com", grantedBy: admin, now }))).toBe("email_linked");
    expect(code(() => applyProPassGrant([], { email: "a@b.io", grantedBy: admin, now: NaN }))).toBe("invalid_time");
    expect(code(() => applyProPassGrant([], { email: "a@b.io", grantedBy: "", now }))).toBe("invalid_granted_by");
  });
});

describe("own-property reads in the mutation helpers", () => {
  it("createProPass ignores inherited input fields", () => {
    const input = Object.assign(Object.create({ email: "evil@example.com", userId: "user_evil", durationDays: 3650 }), { grantedBy: admin, now });
    expect(code(() => createProPass(input))).toBe("missing_identity");
    const withEmail = Object.assign(Object.create({ userId: "user_evil", durationDays: 3650, id: "x" }), { email: "a@b.io", grantedBy: admin, now });
    expect(createProPass(withEmail)).toEqual(expect.objectContaining({ userId: null, durationDays: 365 }));
    expect("id" in createProPass(withEmail) && Object.prototype.hasOwnProperty.call(createProPass(withEmail), "id")).toBe(false);
    expect(code(() => createProPass(Object.assign(Object.create({ now }), { email: "a@b.io", grantedBy: admin })))).toBe("invalid_time");
  });
  it("extendProPass ignores an inherited expiresAt and revokedAt", () => {
    const base = grant();
    const { expiresAt: _e, ...rest } = base;
    const inheritedEnd = Object.assign(Object.create({ expiresAt: now + 3000 * DAY_MS }), rest) as ProPassRecord;
    expect(extendProPass(inheritedEnd, 30, now).expiresAt).toBe(now + 30 * DAY_MS);
    const { revokedAt: _r, ...live } = base;
    const inheritedRevoke = Object.assign(Object.create({ revokedAt: now }), live) as ProPassRecord;
    expect(code(() => extendProPass(inheritedRevoke, 30, now))).toBe("invalid_pass");
  });
  it("revokeProPass is not fooled by an inherited revokedAt", () => {
    const { revokedAt: _r, ...live } = grant();
    const sneaky = Object.assign(Object.create({ revokedAt: 1 }), live) as ProPassRecord;
    const revoked = revokeProPass(sneaky, now + 5);
    expect(revoked).not.toBe(sneaky);
    expect(Object.prototype.hasOwnProperty.call(revoked, "revokedAt") && revoked.revokedAt).toBe(now + 5);
  });
  it("regrantProPass ignores inherited input fields", () => {
    const input = Object.assign(Object.create({ durationDays: 3650, note: "inherited" }), { grantedBy: admin, now });
    expect(regrantProPass(grant({ note: "kept" }), input)).toMatchObject({ durationDays: 365, note: "kept" });
  });
});

describe("R3 hardening", () => {
  it("a stored pass needs its own revokedAt: null to be active, attached, extended or re-granted", () => {
    const { revokedAt: _r, ...noRevoke } = grant();
    const missing = noRevoke as unknown as ProPassRecord;
    const inherited = Object.assign(Object.create({ revokedAt: null }), noRevoke) as ProPassRecord;
    const undef = { ...grant(), revokedAt: undefined } as unknown as ProPassRecord;
    for (const bad of [missing, inherited]) {
      expect(isProPassActive(bad, now)).toBe(false);
      expect(proPassStatus(bad, now).status).toBe("expired");
      expect(findActiveProPass([bad], { email: "friend@example.com", emailVerified: true }, now)).toBeNull();
      expect(code(() => attachProPassUser(bad, { userId: "user_f", email: "friend@example.com", emailVerified: true }, now))).toBe("invalid_pass");
      expect(code(() => extendProPass(bad, 30, now))).toBe("invalid_pass");
      expect(code(() => regrantProPass(bad, { grantedBy: admin, now }))).toBe("invalid_pass");
      expect(hasProAccess({ proPass: bad }, now)).toBe(false);
      expect(revokeProPass(bad, now).revokedAt).toBe(now);
    }
    expect(isProPassActive(undef, now)).toBe(false);
    expect(hasProAccess({ proPass: undef }, now)).toBe(false);
  });
  it("refuses negative, fractional and out-of-range times", () => {
    for (const t of [-1, -DAY_MS, now + 0.5, Number.MAX_VALUE, MAX_PRO_PASS_TIME_MS + 1]) {
      expect(code(() => grant({ now: t })), String(t)).toBe("invalid_time");
      expect(code(() => extendProPass(grant(), 30, t)), String(t)).toBe("invalid_time");
      expect(code(() => revokeProPass(grant(), t)), String(t)).toBe("invalid_time");
      expect(isProPassActive(grant(), t)).toBe(false);
    }
    for (const e of [Number.MAX_VALUE, Number.MAX_SAFE_INTEGER, MAX_PRO_PASS_TIME_MS + 1, now + DAY_MS + 0.5]) {
      expect(isProPassActive({ ...grant(), expiresAt: e }, now), String(e)).toBe(false);
      expect(hasProAccess({ proPass: { ...grant(), expiresAt: e } }, now), String(e)).toBe(false);
    }
  });
  it("refuses a grant or extension that would end past 2500 instead of silently not advancing", () => {
    const late = MAX_PRO_PASS_TIME_MS - 10 * DAY_MS;
    expect(code(() => grant({ now: late, durationDays: 365 }))).toBe("invalid_duration");
    expect(grant({ now: late, durationDays: 10 }).expiresAt).toBe(MAX_PRO_PASS_TIME_MS);
    const nearEnd = { ...grant(), expiresAt: MAX_PRO_PASS_TIME_MS - DAY_MS };
    expect(code(() => extendProPass(nearEnd, 2, now))).toBe("invalid_duration");
    expect(code(() => extendProPass(nearEnd, MAX_PRO_PASS_DAYS, now))).toBe("invalid_duration");
    expect(code(() => regrantProPass(grant(), { grantedBy: admin, now: late, durationDays: 365 }))).toBe("invalid_duration");
    // A stored huge expiry is unreadable: extending counts from now and stays in range.
    const huge = { ...grant(), expiresAt: Number.MAX_VALUE };
    expect(isProPassActive(huge, now)).toBe(false);
    const fixed = extendProPass(huge, 30, now);
    expect(fixed.expiresAt).toBe(now + 30 * DAY_MS);
  });
  it("keeps working when Object.prototype.hasOwnProperty is polluted", () => {
    const original = Object.prototype.hasOwnProperty;
    try {
      // @ts-expect-error deliberate pollution
      Object.prototype.hasOwnProperty = 1;
      const pass = grant();
      expect(isProPassActive(pass, now)).toBe(true);
      expect(findActiveProPass([pass], { email: "friend@example.com", emailVerified: true }, now)).toBe(pass);
      expect(extendProPass(pass, 30, now).expiresAt).toBe(pass.expiresAt + 30 * DAY_MS);
      expect(revokeProPass(pass, now).revokedAt).toBe(now);
      expect(regrantProPass(pass, { grantedBy: admin, now }).durationDays).toBe(365);
      expect(attachProPassUser(pass, { userId: "user_f", email: "friend@example.com", emailVerified: true }, now).userId).toBe("user_f");
      expect(applyProPassGrant([pass], { email: "friend@example.com", grantedBy: admin, now }).action).toBe("extend");
      expect(hasProAccess({ proPass: pass }, now)).toBe(true);
    } finally {
      Object.prototype.hasOwnProperty = original;
    }
  });
});

describe("R4 hardening", () => {
  const malformed = (): [string, ProPassRecord][] => {
    const { revokedAt: _r, ...noRevoke } = grant({ id: "m" });
    return [
      ["own undefined", { ...grant({ id: "m" }), revokedAt: undefined } as unknown as ProPassRecord],
      ["missing", noRevoke as unknown as ProPassRecord],
      ["inherited", Object.assign(Object.create({ revokedAt: null }), noRevoke) as ProPassRecord],
      ["own NaN", { ...grant({ id: "m" }), revokedAt: NaN }],
      ["own string", { ...grant({ id: "m" }), revokedAt: "2026" as unknown as number }],
    ];
  };
  it("refuses to extend, re-grant or attach a pass without a valid own revokedAt", () => {
    for (const [label, bad] of malformed()) {
      expect(code(() => extendProPass(bad, 30, now)), label).toBe("invalid_pass");
      expect(code(() => regrantProPass(bad, { grantedBy: admin, now })), label).toBe("invalid_pass");
      expect(code(() => attachProPassUser(bad, { userId: "user_f", email: "friend@example.com", emailVerified: true }, now)), label).toBe("invalid_pass");
      expect(isProPassActive(bad, now), label).toBe(false);
    }
  });
  it("refuses to plan or apply a renewal of a matching malformed pass", () => {
    for (const [label, bad] of malformed()) {
      expect(code(() => planProPassGrant([bad], { email: "friend@example.com" }, now)), label).toBe("invalid_pass");
      expect(code(() => applyProPassGrant([bad], { email: "friend@example.com", grantedBy: admin, now })), label).toBe("invalid_pass");
      const boundBad = { ...bad, userId: "user_f" } as ProPassRecord;
      if (label === "inherited") Object.setPrototypeOf(boundBad, { revokedAt: null });
      if (label === "missing" || label === "inherited") delete (boundBad as Partial<ProPassRecord>).revokedAt;
      expect(code(() => planProPassGrant([boundBad], { userId: "user_f" }, now)), label).toBe("invalid_pass");
      // A malformed row for someone else never blocks an unrelated grant.
      expect(planProPassGrant([bad], { email: "other@example.com" }, now), label).toEqual({ action: "create" });
    }
  });
  it("still revokes a malformed pass", () => {
    for (const [label, bad] of malformed().slice(0, 3)) expect(revokeProPass(bad, now).revokedAt, label).toBe(now);
  });
  it("type-checks under a site's Convex lib ES2021 setting", async () => {
    const ts = await import("typescript");
    const files = ["core.ts", "proGates.ts", "proPasses.ts"].map((f) => new URL(`../../convex/lib/usageLimits/${f}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
    const program = ts.createProgram(files, {
      lib: ["lib.es2021.d.ts", "lib.dom.d.ts"], target: ts.ScriptTarget.ES2021, module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: true, isolatedModules: true,
    });
    const problems = ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    expect(problems).toEqual([]);
  }, 60_000);
});

describe("R5: recovery from an invalid stored revoke time", () => {
  it("revoke repairs an invalid revokedAt to now, then re-grant works", () => {
    for (const badTime of [-1, NaN, Infinity, 1.5, "2026" as unknown as number, MAX_PRO_PASS_TIME_MS + 1]) {
      const stored = { ...grant({ id: "r5" }), revokedAt: badTime, revokedReason: "old reason" };
      expect(code(() => regrantProPass(stored, { grantedBy: admin, now })), String(badTime)).toBe("invalid_pass");
      const revoked = revokeProPass(stored, now + 1);
      expect(revoked).toMatchObject({ id: "r5", revokedAt: now + 1, revokedReason: "old reason" });
      expect(proPassStatus(revoked, now + 1).status).toBe("revoked");
      const back = regrantProPass(revoked, { grantedBy: admin, now: now + 2 });
      expect(back).toMatchObject({ id: "r5", revokedAt: null, expiresAt: now + 2 + 365 * DAY_MS });
      expect(isProPassActive(back, now + 2)).toBe(true);
      expect(applyProPassGrant([revoked], { email: "friend@example.com", grantedBy: admin, now: now + 2 }))
        .toMatchObject({ action: "regrant", pass: { revokedAt: null } });
    }
  });
  it("keeps a valid first revoke untouched", () => {
    const once = revokeProPass(grant(), 0, "at epoch");
    expect(once.revokedAt).toBe(0);
    expect(revokeProPass(once, now, "later")).toBe(once);
  });
});

describe("pro-gates integration", () => {
  const config = defineProPlanConfig({ enforcement: "on", featureGates: { scannedPdfOcr: { requiresPro: true } } });
  const pass = grant();
  const end = pass.expiresAt;

  it("gives Pro while the pass is active and free once it ends", () => {
    expect(hasProAccess({ proPass: pass }, now)).toBe(true);
    expect(hasProAccess({ isPro: false, proPass: pass }, end - 1)).toBe(true);
    expect(hasProAccess({ proPass: pass }, end)).toBe(false);
    expect(planKey({ proPass: revokeProPass(pass, now) }, now)).toBe("free");
    expect(checkFeature(config, "scannedPdfOcr", { proPass: pass }, {}, now)).toMatchObject({ allowed: true, plan: "pro" });
    expect(checkFeature(config, "scannedPdfOcr", { proPass: pass }, {}, end)).toMatchObject({ allowed: false, reason: "requires_pro", plan: "free" });
    expect(storageLimitInputs(config, { proPass: pass }, null, now).plan).toBe("pro");
    expect(storageLimitInputs(config, { proPass: pass }, null, end).plan).toBe("free");
  });
  it("keeps full access to existing data after a pass ends", () => {
    const after = { proPass: revokeProPass(pass, now) };
    expect(existingDataAccess(after)).toEqual({ read: true, export: true, edit: true, delete: true });
  });
  it("agrees with isProPassActive on every edge", () => {
    const cases: [Partial<ProPassRecord>, number][] = [
      [{}, now], [{}, end - 1], [{}, end], [{}, NaN], [{}, Infinity],
      [{ expiresAt: NaN }, now], [{ expiresAt: Infinity }, now], [{ revokedAt: 0 }, now], [{ revokedAt: NaN }, now],
    ];
    for (const [over, t] of cases) {
      const p = { ...pass, ...over };
      expect(hasProAccess({ proPass: p }, t), JSON.stringify([over, t])).toBe(isProPassActive(p, t));
    }
  });
});
