// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { resolveWalkthroughAllowance, parseWavHeader, wavDurationCeiling } from "../../convex/lib/walkthroughPolicy";
import { readWalkthroughStageToken, signWalkthroughStageToken } from "../../convex/lib/walkthroughStageToken";
import { STATELESS_MOVING_TOOL_NAMES } from "../../convex/httpRoutes/mcp";
import { scopeForTool } from "../../convex/lib/aiGrants";
import { accessFixture } from "../helpers/ai-access";
import { nativeWebsiteIdentity } from "../helpers/website-session";

// convex-test runs every function in-process; a few of these walk the whole staging flow.
vi.setConfig({ testTimeout: 30_000 });

const DAY = 86_400_000;
const ISSUER = "https://clerk.test";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", ISSUER);
  vi.stubEnv("MEDIA_RELAY_SECRET", "synthetic-walkthrough-relay-secret");
  vi.stubEnv("APP_URL", "https://movingmanifest.com");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

/** A 16 kHz mono 16-bit PCM WAV of the given length. */
function wav(seconds: number) {
  const samples = Math.round(seconds * 16_000);
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i += 1) bytes[offset + i] = value.charCodeAt(i); };
  text(0, "RIFF"); view.setUint32(4, 36 + samples * 2, true); text(8, "WAVE");
  text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true); view.setUint32(28, 32_000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, samples * 2, true);
  return bytes;
}

const jpeg = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9])], { type: "image/jpeg" });

async function walkFixture() {
  const f = await accessFixture();
  await f.t.run(async (ctx) => {
    await ctx.db.insert("householdBillingProfiles", { householdId: f.householdId, tier: "free", provider: "none", status: "none", createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("usageLimitSettings", { key: "site", enforcement: "off", updatedAt: 1, updatedBy: "synthetic" });
  });
  const scope = { householdId: f.householdId, moveId: f.moveId };
  // Real uploads record the request's Content-Type; convex-test does not, so set it here.
  const store = (blob: Blob) => f.t.run(async (ctx) => {
    const id = await ctx.storage.store(blob);
    await (ctx.db as unknown as { patch(id: string, value: object): Promise<void> }).patch(id, { contentType: blob.type });
    return id;
  });
  async function stage(options: { frames?: number; durationSec?: number; retainVideoClip?: boolean; person?: typeof f.person } = {}) {
    const person = options.person ?? f.person;
    const frames = options.frames ?? 3;
    const { walkthroughId } = await person.mutation(api.walkthroughs.beginStaging, {
      ...scope, source: "live", durationSec: options.durationSec ?? 12, chapterMarksSec: [6], chapterLabels: ["Hall", "Kitchen"],
      voicePauseMarksSec: [3], transcript: [{ startSec: 1, endSec: 4, text: "Blue sofa by the window" }],
      retainVideoClip: options.retainVideoClip ?? false, expectedFrames: frames, expectedSheets: 1,
    });
    for (let frameNumber = 1; frameNumber <= frames; frameNumber += 1) {
      await person.mutation(api.walkthroughs.stageFrame, {
        walkthroughId, frameNumber, timestampSec: frameNumber * 3, sharpnessScore: 40, isManualSnap: frameNumber === 2,
        chapterNumber: frameNumber * 3 >= 6 ? 2 : 1, width: 1600, height: 1200, storageId: await store(jpeg()),
        ...(frameNumber === 2 ? { cropStorageId: await store(jpeg()), cropBox: { x: 10, y: 10, width: 800, height: 600 } } : {}),
      });
    }
    await person.mutation(api.walkthroughs.stageSheet, {
      walkthroughId, sheetNumber: 1, width: 1800, height: 1080, storageId: await store(jpeg()),
      tiles: [{ frameNumber: 1, x: 0, y: 0, width: 300, height: 200, label: "#01" }],
    });
    await person.mutation(api.walkthroughs.finishStaging, { walkthroughId });
    return walkthroughId;
  }
  const assets = (walkthroughId: Id<"walkthroughs">) => f.t.run((ctx) => ctx.db.query("walkthroughAssets").withIndex("by_walkthrough_kind_number", (q) => q.eq("walkthroughId", walkthroughId)).collect());
  return { ...f, scope, store, stage, assets };
}

describe("walkthrough allowance", () => {
  it("defaults to 15 s free and 120 s pro, honours runtime overrides, and never passes 300 s", () => {
    expect(resolveWalkthroughAllowance("free", null, null).maxSeconds).toBe(15);
    expect(resolveWalkthroughAllowance("pro", null, null).maxSeconds).toBe(120);
    expect(resolveWalkthroughAllowance("pro", { walkthroughProMaxSeconds: 180 }, null).maxSeconds).toBe(180);
    expect(resolveWalkthroughAllowance("free", { walkthroughFreeMaxSeconds: 30 }, { walkthroughFreeMaxSeconds: 45 }).maxSeconds).toBe(45);
    expect(resolveWalkthroughAllowance("pro", { walkthroughProMaxSeconds: 9_999 }, null).maxSeconds).toBe(300);
  });

  it("reads the site setting on the next request, with no deploy", async () => {
    const f = await walkFixture();
    expect((await f.person.query(api.walkthroughs.capturePolicy, f.scope)).maxSeconds).toBe(15);
    await f.t.run(async (ctx) => {
      const site = await ctx.db.query("usageLimitSettings").withIndex("by_key", (q) => q.eq("key", "site")).unique();
      await ctx.db.patch(site!._id, { walkthroughFreeMaxSeconds: 40 });
    });
    expect((await f.person.query(api.walkthroughs.capturePolicy, f.scope)).maxSeconds).toBe(40);
  });

  it("refuses a walkthrough longer than the plan allows", async () => {
    const f = await walkFixture();
    await expect(f.stage({ durationSec: 30 })).rejects.toThrow(/out of range/);
  });
});

describe("WAV ceiling", () => {
  it("parses PCM WAV headers", () => {
    expect(parseWavHeader(wav(2))).toMatchObject({ sampleRate: 16_000, channels: 1, bitsPerSample: 16, durationSec: 2 });
    expect(parseWavHeader(new Uint8Array(64))).toBeNull();
  });

  it("caps a retained clip's audio at min(allowance + tolerance, max(measured, declared)) + 0.1", () => {
    expect(wavDurationCeiling({ maxSecondsAtCapture: 15, declaredDurationSec: 10, measuredDurationSec: 11, retainVideoClip: true })).toBeCloseTo(11.1);
    expect(wavDurationCeiling({ maxSecondsAtCapture: 15, declaredDurationSec: 10, measuredDurationSec: 40, retainVideoClip: true })).toBeCloseTo(15.6);
    expect(wavDurationCeiling({ maxSecondsAtCapture: 15, declaredDurationSec: 10, retainVideoClip: false })).toBeCloseTo(15.6);
  });

  it("rejects and deletes audio longer than the walkthrough allows", async () => {
    const f = await walkFixture();
    const { walkthroughId } = await f.person.mutation(api.walkthroughs.beginStaging, {
      ...f.scope, source: "import", durationSec: 10, measuredDurationSec: 10, chapterMarksSec: [], chapterLabels: [], voicePauseMarksSec: [],
      transcript: [], retainVideoClip: true, expectedFrames: 0, expectedSheets: 0,
    });
    const long = await f.store(new Blob([wav(13)], { type: "audio/wav" }));
    await expect(f.person.action(api.walkthroughs.stageAudio, { walkthroughId, storageId: long })).rejects.toThrow(/longer than this walkthrough allows/);
    expect(await f.t.run((ctx) => ctx.db.system.get(long))).toBeNull();
    const fits = await f.store(new Blob([wav(10)], { type: "audio/wav" }));
    await f.person.action(api.walkthroughs.stageAudio, { walkthroughId, storageId: fits });
    expect((await f.assets(walkthroughId)).filter((asset) => asset.kind === "audio")).toHaveLength(1);
  });

  it("only accepts the original clip when the person opted in", async () => {
    const f = await walkFixture();
    const { walkthroughId } = await f.person.mutation(api.walkthroughs.beginStaging, {
      ...f.scope, source: "import", durationSec: 10, chapterMarksSec: [], chapterLabels: [], voicePauseMarksSec: [],
      transcript: [], retainVideoClip: false, expectedFrames: 0, expectedSheets: 0,
    });
    const clip = await f.store(new Blob([new Uint8Array(32)], { type: "video/mp4" }));
    await expect(f.person.mutation(api.walkthroughs.stageClip, { walkthroughId, storageId: clip })).rejects.toThrow(/does not keep its original clip/);
  });
});

describe("relay tokens", () => {
  it("round-trip, refuse tampering and expiry, and carry no storage coordinates", async () => {
    const now = Date.now();
    const token = await signWalkthroughStageToken({ p: "web", a: "asset123", v: "still", u: "user123", e: now + 60_000 });
    expect(await readWalkthroughStageToken(token, now)).toMatchObject({ a: "asset123", v: "still" });
    const [body, signature] = token.split(".");
    expect(await readWalkthroughStageToken(`${body}x.${signature}`, now)).toBeNull();
    expect(await readWalkthroughStageToken(token, now + 61_000)).toBeNull();
    expect(await readWalkthroughStageToken(token, now, "another-secret")).toBeNull();
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    expect(Object.keys(claims).sort()).toEqual(["a", "e", "p", "u", "v"]);
  });
});

describe("Rescue Gallery and relay", () => {
  it("serves only relay paths, and only to the walker with a live session", async () => {
    const f = await walkFixture();
    const walkthroughId = await f.stage();
    const gallery = await f.person.query(api.walkthroughs.gallery, f.scope);
    const json = JSON.stringify(gallery);
    expect(json).not.toMatch(/X-Amz|amazonaws|backblaze|storageId|objectKey|versionId|bucket/i);
    const frame = gallery.walkthroughs[0].frames.find((entry) => entry.frameNumber === 2)!;
    expect(frame.stillUrl).toMatch(/^\/api\/walkthrough-stage\//);
    expect(frame.cropUrl).toMatch(/^\/api\/walkthrough-stage\//);
    expect(frame.isManualSnap).toBe(true);
    const token = frame.stillUrl!.split("/").pop()!;

    expect(await f.person.query(internal.walkthroughRelay.resolveStageFetch, { token })).toMatchObject({ contentType: "image/jpeg" });
    // No session, or somebody else's session, gets nothing.
    expect(await f.t.query(internal.walkthroughRelay.resolveStageFetch, { token })).toBeNull();
    await f.t.run((ctx) => ctx.db.insert("users", { clerkUserId: "someone-else", appRole: "member", status: "active", createdAt: 1, updatedAt: 1, lastSeenAt: 1 }));
    const other = f.t.withIdentity(nativeWebsiteIdentity("someone-else", undefined, "sess_other"));
    expect(await other.query(internal.walkthroughRelay.resolveStageFetch, { token })).toBeNull();
    // Another person on the same move still cannot open somebody else's staging.
    await expect(other.query(api.walkthroughs.gallery, f.scope)).rejects.toThrow();

    // A disabled account loses access at fetch time.
    await f.t.run((ctx) => ctx.db.patch(f.userId, { status: "disabled" }));
    expect(await f.person.query(internal.walkthroughRelay.resolveStageFetch, { token })).toBeNull();
    await f.t.run((ctx) => ctx.db.patch(f.userId, { status: "active" }));

    // Dropping the frame closes its URL immediately.
    await f.person.mutation(api.walkthroughs.dismissFrames, { walkthroughId, frameNumbers: [2] });
    expect(await f.person.query(internal.walkthroughRelay.resolveStageFetch, { token })).toBeNull();
  });

  it("clean up unpicked releases staging now and leaves nothing to fetch", async () => {
    const f = await walkFixture();
    const walkthroughId = await f.stage();
    const result = await f.person.mutation(api.walkthroughs.cleanUpUnpicked, f.scope);
    expect(result.dismissedFrames).toBe(3);
    expect((await f.assets(walkthroughId)).every((asset) => asset.status === "dismissed")).toBe(true);
    await f.t.mutation(internal.walkthroughs.drainBlobReleases, {});
    const blobs = await f.t.run((ctx) => ctx.db.system.query("_storage").collect());
    expect(blobs).toHaveLength(0);
  });
});

describe("seven-day staging", () => {
  it("the daily sweep expires only staged rows and never a kept frame or its move photo", async () => {
    const f = await walkFixture();
    const walkthroughId = await f.stage();
    const frames = await f.assets(walkthroughId);
    const keptFrame = frames.find((asset) => asset.kind === "frame" && asset.number === 1)!;
    const photoId = await f.t.run((ctx) => ctx.db.insert("itemPhotos", {
      householdId: f.householdId, moveId: f.moveId, documentationProfileTypes: [], originalStorageKey: "synthetic/key", originalBucket: "synthetic",
      derivativeRefs: {}, mimeType: "image/jpeg", sizeBytes: 10, photoType: "room", privacyLevel: "normal", visibilityScope: "moveCollaborators",
      source: "manualUpload", exifHandlingStatus: "stripped", confidence: "manual", verificationStatus: "unreviewed", aiProcessed: false,
      uploadedByUserId: f.userId, createdAt: Date.now(), updatedAt: Date.now(),
    }));
    await f.person.mutation(internal.walkthroughs.commitPersonKeep, {
      walkthroughId, keepers: [{ frameNumber: 1, recordId: f.moveId }], dismissRemaining: false, photos: [{ frameNumber: 1, photoIds: [photoId] }],
    });
    expect(await f.t.run((ctx) => ctx.db.get(keptFrame._id))).toMatchObject({ status: "kept", expiresAt: null, keptRecordKind: "move" });
    expect((await f.t.run((ctx) => ctx.db.get(photoId)))!.caption).toMatch(/^Walkthrough #01/);

    vi.setSystemTime(Date.now() + 6 * DAY);
    expect((await f.t.mutation(internal.walkthroughs.sweepExpiredStaging, {})).released).toBe(0);
    vi.setSystemTime(Date.now() + 2 * DAY);
    const swept = await f.t.mutation(internal.walkthroughs.sweepExpiredStaging, {});
    expect(swept.released).toBe(3); // two frames + one sheet
    const after = await f.assets(walkthroughId);
    expect(after.find((asset) => asset._id === keptFrame._id)).toMatchObject({ status: "kept" });
    expect(after.filter((asset) => asset._id !== keptFrame._id).every((asset) => asset.status === "dismissed" && asset.dismissReason === "expired")).toBe(true);
    expect(await f.t.run((ctx) => ctx.db.get(photoId))).not.toBeNull();
    expect(await f.t.run((ctx) => ctx.db.get(walkthroughId))).toMatchObject({ state: "expired", transcript: [] });
  });

  it("account erasure releases staging and scrubs the transcript", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    const f = await walkFixture();
    const walkthroughId = await f.stage();
    await f.t.mutation(internal.walkthroughs.eraseForUser, { userId: f.userId });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await f.assets(walkthroughId)).every((asset) => asset.status === "dismissed" && asset.dismissReason === "erased")).toBe(true);
    expect(await f.t.run((ctx) => ctx.db.get(walkthroughId))).toMatchObject({ state: "expired", transcript: [], chapterLabels: [] });
  });

  it("a purged move takes its walkthrough rows with it", async () => {
    const f = await walkFixture();
    const walkthroughId = await f.stage();
    await f.t.mutation(internal.walkthroughs.eraseForMove, { moveId: f.moveId });
    expect(await f.t.run((ctx) => ctx.db.get(walkthroughId))).toBeNull();
    expect(await f.assets(walkthroughId)).toHaveLength(0);
  });
});

describe("audit R1 regressions", () => {
  async function uploading(f: Awaited<ReturnType<typeof walkFixture>>) {
    const { walkthroughId } = await f.person.mutation(api.walkthroughs.beginStaging, {
      ...f.scope, source: "import", durationSec: 10, measuredDurationSec: 10, chapterMarksSec: [], chapterLabels: [], voicePauseMarksSec: [],
      transcript: [], retainVideoClip: false, expectedFrames: 1, expectedSheets: 0,
    });
    return walkthroughId;
  }
  const exists = (f: Awaited<ReturnType<typeof walkFixture>>, id: Id<"_storage">) => f.t.run(async (ctx) => Boolean(await ctx.db.system.get(id)));

  it("stageAudio never deletes a blob that is already attached, and stays idempotent", async () => {
    const f = await walkFixture();
    const walkthroughId = await uploading(f);
    const frameBlob = await f.store(jpeg());
    await f.person.mutation(api.walkthroughs.stageFrame, {
      walkthroughId, frameNumber: 1, timestampSec: 1, sharpnessScore: 40, isManualSnap: false, chapterNumber: 1, width: 1600, height: 1200, storageId: frameBlob,
    });
    // Another walkthrough's staged frame, passed off as audio.
    const other = await f.stage();
    const otherStill = (await f.assets(other)).find((asset) => asset.kind === "frame")!.storageId;
    for (const storageId of [frameBlob, otherStill]) {
      await expect(f.person.action(api.walkthroughs.stageAudio, { walkthroughId, storageId })).rejects.toThrow(/already attached/);
      expect(await exists(f, storageId)).toBe(true);
    }
    expect((await f.assets(walkthroughId)).map((asset) => asset.kind)).toEqual(["frame"]);
    // A retry of the same audio returns the asset it already made.
    const audio = await f.store(new Blob([wav(10)], { type: "audio/wav" }));
    const first = await f.person.action(api.walkthroughs.stageAudio, { walkthroughId, storageId: audio });
    expect(await f.person.action(api.walkthroughs.stageAudio, { walkthroughId, storageId: audio })).toBe(first);
    expect(await exists(f, audio)).toBe(true);
  });

  it("stageAudio deletes an oversize WAV behind a forged short data chunk, and a truncated one", async () => {
    const f = await walkFixture();
    const walkthroughId = await uploading(f);
    // A two-second header in front of ~20 s of bytes: under the duration ceiling, over the size cap.
    const padded = new Uint8Array(700_000);
    padded.set(wav(2));
    const forged = await f.store(new Blob([padded], { type: "audio/wav" }));
    await expect(f.person.action(api.walkthroughs.stageAudio, { walkthroughId, storageId: forged })).rejects.toThrow(/longer than this walkthrough allows/);
    expect(await exists(f, forged)).toBe(false);
    // A header that claims more samples than the file holds.
    const truncated = await f.store(new Blob([wav(10).slice(0, 50_000)], { type: "audio/wav" }));
    await expect(f.person.action(api.walkthroughs.stageAudio, { walkthroughId, storageId: truncated })).rejects.toThrow(/not a PCM WAV/);
    expect(await exists(f, truncated)).toBe(false);
    // Wrong type from this walk's own upload slot is cleaned up too.
    const notAudio = await f.store(jpeg());
    await expect(f.person.action(api.walkthroughs.stageAudio, { walkthroughId, storageId: notAudio })).rejects.toThrow(/not a PCM WAV/);
    expect(await exists(f, notAudio)).toBe(false);
    expect(parseWavHeader(wav(2))).toMatchObject({ dataOffset: 44, dataBytes: 64_000 });
  });

  it("stageAudio leaves untyped blobs and blobs older than the walkthrough alone", async () => {
    const f = await walkFixture();
    const older = await f.store(new Blob([wav(30)], { type: "audio/wav" }));
    vi.setSystemTime(Date.now() + 60_000);
    const walkthroughId = await uploading(f);
    const untyped = await f.t.run((ctx) => ctx.storage.store(new Blob([wav(30)])));
    for (const storageId of [older, untyped]) {
      await expect(f.person.action(api.walkthroughs.stageAudio, { walkthroughId, storageId })).rejects.toThrow();
      expect(await exists(f, storageId)).toBe(true);
    }
  });

  it("keeping frames drains their staging copies, and the sweep drains anything left queued", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    const f = await walkFixture();
    const walkthroughId = await f.stage();
    const frames = await f.assets(walkthroughId);
    const kept = frames.find((asset) => asset.kind === "frame" && asset.number === 2)!;
    const waiting = frames.find((asset) => asset.kind === "frame" && asset.number === 1)!;
    const photoId = await f.t.run((ctx) => ctx.db.insert("itemPhotos", {
      householdId: f.householdId, moveId: f.moveId, documentationProfileTypes: [], originalStorageKey: "synthetic/key", originalBucket: "synthetic",
      derivativeRefs: {}, mimeType: "image/jpeg", sizeBytes: 10, photoType: "room", privacyLevel: "normal", visibilityScope: "moveCollaborators",
      source: "manualUpload", exifHandlingStatus: "stripped", confidence: "manual", verificationStatus: "unreviewed", aiProcessed: false,
      uploadedByUserId: f.userId, createdAt: Date.now(), updatedAt: Date.now(),
    }));
    await f.person.mutation(internal.walkthroughs.commitPersonKeep, {
      walkthroughId, keepers: [{ frameNumber: 2, recordId: f.moveId }], dismissRemaining: false, photos: [{ frameNumber: 2, photoIds: [photoId] }],
    });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await exists(f, kept.storageId)).toBe(false);
    expect(await exists(f, kept.cropStorageId!)).toBe(false);
    expect(await exists(f, waiting.storageId)).toBe(true);
    expect(await f.t.run((ctx) => ctx.db.query("walkthroughBlobDeletions").collect())).toHaveLength(0);
    expect(await f.t.run((ctx) => ctx.db.get(photoId))).not.toBeNull();

    // A release queued by an earlier writer that never drained is picked up by the daily sweep.
    const stray = await f.store(jpeg());
    await f.t.run((ctx) => ctx.db.insert("walkthroughBlobDeletions", { storageId: stray, attempts: 0, createdAt: Date.now() }));
    expect((await f.t.mutation(internal.walkthroughs.sweepExpiredStaging, {})).released).toBe(0);
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await exists(f, stray)).toBe(false);
    expect(await exists(f, waiting.storageId)).toBe(true);
  });

  it("account erasure walks past historical rows and past a hundred walkthroughs", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    const f = await walkFixture();
    const old = await f.stage({ frames: 1 });
    await f.person.mutation(api.walkthroughs.dismissFrames, { walkthroughId: old, frameNumbers: [1] });
    const template = (await f.assets(old)).find((asset) => asset.kind === "frame")!;
    const walkTemplate = (await f.t.run((ctx) => ctx.db.get(old)))!;
    const fresh = <T extends object>(doc: T) =>
      Object.fromEntries(Object.entries(doc).filter(([key]) => !key.startsWith("_"))) as Omit<T, "_id" | "_creationTime">;
    await f.t.run(async (ctx) => {
      const asset = fresh(template);
      for (let i = 0; i < 230; i += 1) await ctx.db.insert("walkthroughAssets", { ...asset, number: 100 + i, status: "dismissed" });
      const walk = fresh(walkTemplate);
      for (let i = 0; i < 105; i += 1) await ctx.db.insert("walkthroughs", { ...walk, state: "expired", transcript: [{ startSec: 0, endSec: 1, text: "private words" }] });
    });
    const live = await f.stage();
    await f.t.mutation(internal.walkthroughs.eraseForUser, { userId: f.userId });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await f.assets(live)).every((asset) => asset.status === "dismissed" && asset.dismissReason === "erased")).toBe(true);
    const walks = await f.t.run((ctx) => ctx.db.query("walkthroughs").withIndex("by_creator", (q) => q.eq("createdByUserId", f.userId)).collect());
    expect(walks.length).toBeGreaterThan(105);
    expect(walks.every((walk) => walk.state === "expired" && walk.transcript.length === 0)).toBe(true);
    expect(await f.t.run((ctx) => ctx.db.query("walkthroughBlobDeletions").collect())).toHaveLength(0);
  });
});

describe("canonical MCP tools", () => {
  it("are published with the scopes they need", () => {
    const names = ["walkthrough_get_triage", "walkthrough_get_frames", "walkthrough_promote_keepers", "walkthrough_dismiss_staging"] as const;
    for (const name of names) expect(STATELESS_MOVING_TOOL_NAMES).toContain(name);
    expect(names.map(scopeForTool)).toEqual(["moving.evidence.read", "moving.evidence.read", "moving.work.write", "moving.work.write"]);
  });

  it("triage and frames return first-party relay URLs only, for the walker's own connection", async () => {
    const f = await walkFixture();
    const walkthroughId = await f.stage({ frames: 4 });
    await f.connect();
    const principal = { issuer: ISSUER, subject: "awl-owner", clientId: "ai-one" };

    const brief = await f.t.query(internal.mcpPlanning.getMoveBrief, { principal, moveId: f.moveId });
    expect(brief.walkthroughs).toEqual([expect.objectContaining({ walkthroughId, stagedFrames: 4 })]);

    const triage = await f.t.query(internal.mcpWalkthroughs.triage, { principal, args: { walkthroughId, limit: 2 } });
    expect(triage.candidates.items.map((item) => item.frameNumber)).toEqual([1, 2]);
    expect(triage.candidates.totalCount).toBe(4);
    expect(triage.contactSheets[0].url).toMatch(/^https:\/\/movingmanifest\.com\/api\/walkthrough-stage\//);
    const page2 = await f.t.query(internal.mcpWalkthroughs.triage, { principal, args: { walkthroughId, limit: 2, cursor: triage.candidates.nextCursor! } });
    expect(page2.candidates.items.map((item) => item.frameNumber)).toEqual([3, 4]);
    expect(page2.candidates.nextCursor).toBeNull();

    const frames = await f.t.query(internal.mcpWalkthroughs.frames, { principal, args: { walkthroughId, frameNumbers: [2, 9] } });
    expect(frames.items[0]).toMatchObject({ frameNumber: 2, isManualSnap: true });
    expect(frames.items[0].detailCropUrl).toMatch(/^https:\/\/movingmanifest\.com\/api\/walkthrough-stage\//);
    expect(frames.unavailableFrameNumbers).toEqual([9]);
    expect(JSON.stringify([triage, frames])).not.toMatch(/X-Amz|amazonaws|backblaze|storageId|objectKey|versionId|bucket/i);

    // The relay re-checks the connection at fetch time.
    const token = frames.items[0].url.split("/").pop()!;
    expect(await f.t.query(internal.walkthroughRelay.resolveStageFetch, { token })).toMatchObject({ contentType: "image/jpeg" });
    await f.reduce({ opId: "pause-for-test", action: "pause" });
    expect(await f.t.query(internal.walkthroughRelay.resolveStageFetch, { token })).toBeNull();
    await expect(f.t.query(internal.mcpWalkthroughs.triage, { principal, args: { walkthroughId } })).rejects.toThrow();
  });

  it("cursors are bound to their walkthrough and arguments are validated by the shared kit", async () => {
    const f = await walkFixture();
    const first = await f.stage({ frames: 3 });
    await f.connect();
    const principal = { issuer: ISSUER, subject: "awl-owner", clientId: "ai-one" };
    const page = await f.t.query(internal.mcpWalkthroughs.triage, { principal, args: { walkthroughId: first, limit: 1 } });
    const frames = await f.t.query(internal.mcpWalkthroughs.frames, { principal, args: { walkthroughId: first, frameNumbers: [1, 2, 3], limit: 1 } });
    await expect(f.t.query(internal.mcpWalkthroughs.frames, { principal, args: { walkthroughId: first, frameNumbers: [1, 2], cursor: frames.nextCursor! } })).rejects.toThrow(/INVALID_CURSOR/);
    await expect(f.t.query(internal.mcpWalkthroughs.frames, { principal, args: { walkthroughId: first, frameNumbers: [1, 1] } })).rejects.toThrow(/INVALID_ARGUMENTS/);
    expect(page.candidates.nextCursor).toBeTruthy();
  });

  it("dismiss drops only the chosen staged frames", async () => {
    const f = await walkFixture();
    const walkthroughId = await f.stage({ frames: 3 });
    await f.connect();
    const principal = { issuer: ISSUER, subject: "awl-owner", clientId: "ai-one" };
    const result = await f.t.mutation(internal.mcpWalkthroughs.dismiss, { principal, args: { walkthroughId, frameNumbers: [1, 3] } });
    expect(result.dismissed).toEqual([1, 3]);
    const frames = (await f.assets(walkthroughId)).filter((asset) => asset.kind === "frame");
    expect(frames.find((asset) => asset.number === 2)?.status).toBe("staged");
    expect(frames.filter((asset) => asset.status === "dismissed").every((asset) => asset.dismissReason === "ai")).toBe(true);
  });

  it("never shows one person's walkthrough to another person's connection", async () => {
    const f = await walkFixture();
    const walkthroughId = await f.stage();
    await f.t.run(async (ctx) => {
      const other = await ctx.db.insert("users", { clerkUserId: "awl-editor", appRole: "member", status: "active", createdAt: 1, updatedAt: 1, lastSeenAt: 1 });
      await ctx.db.insert("householdMemberships", { householdId: f.householdId, userId: other, role: "editor", status: "active", apiAccessStatus: "enabled", createdAt: 1, updatedAt: 1 });
    });
    await f.t.mutation(internal.aiGrants.touchLegacyConnection, { subject: "awl-editor", clientId: "ai-two" });
    const principal = { issuer: ISSUER, subject: "awl-editor", clientId: "ai-two" };
    await expect(f.t.query(internal.mcpWalkthroughs.triage, { principal, args: { walkthroughId } })).rejects.toThrow();
  });
});

describe("source hygiene", () => {
  it("never builds a storage URL for staged media", () => {
    for (const path of ["convex/walkthroughs.ts", "convex/mcpWalkthroughs.ts", "convex/walkthroughRelay.ts"]) {
      expect(readFileSync(path, "utf8")).not.toMatch(/storage\.getUrl|getSignedUrl|presign/);
    }
  });
});
