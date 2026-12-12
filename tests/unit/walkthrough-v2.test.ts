// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { matchesStagedMagic, resolveWalkthroughAllowance, parseWavHeader, sha256Hex, wavDurationCeiling } from "../../convex/lib/walkthroughPolicy";
import {
  MCP_STAGE_URL_TTL_MS, WEB_STAGE_URL_TTL_MS, readWalkthroughStageToken, signWalkthroughStageToken,
} from "../../convex/lib/walkthroughStageToken";
import { STATELESS_MOVING_TOOL_NAMES } from "../../convex/httpRoutes/mcp";
import { scopeForTool } from "../../convex/lib/aiGrants";
import { computeContactSheetPlan } from "../../lib/walkthroughV2/core";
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
  /** Stores a blob and returns what the client declares for it: exact size and SHA-256 hex. */
  const upload = async (blob: Blob) => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return { storageId: await store(blob), sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  };
  const cropUpload = async (blob: Blob) => {
    const { storageId, sizeBytes, sha256 } = await upload(blob);
    return { cropStorageId: storageId, cropSizeBytes: sizeBytes, cropSha256: sha256 };
  };
  async function stage(options: { frames?: number; durationSec?: number; retainVideoClip?: boolean; person?: typeof f.person; portrait?: boolean } = {}) {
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
        chapterNumber: frameNumber * 3 >= 6 ? 2 : 1, width: 1600, height: 1200, ...await upload(jpeg()),
        ...(frameNumber === 2 ? { ...await cropUpload(jpeg()), cropBox: { x: 10, y: 10, width: 800, height: 600 } } : {}),
      });
    }
    const sheet = options.portrait
      ? computeContactSheetPlan([
        { frameNumber: 1, timestampSec: 3, isManualSnap: false, chapterNumber: 1 },
        { frameNumber: 2, timestampSec: 6, isManualSnap: true, chapterNumber: 2 },
      ], { aspectRatio: 9 / 16 })[0]
      : { sheetNumber: 1, width: 1800, height: 1080, tiles: [{ frameNumber: 1, x: 0, y: 0, width: 300, height: 200, label: "#01" }] };
    await person.mutation(api.walkthroughs.stageSheet, { walkthroughId, ...sheet, ...await upload(jpeg()) });
    await person.mutation(api.walkthroughs.finishStaging, { walkthroughId });
    return walkthroughId;
  }
  const assets = (walkthroughId: Id<"walkthroughs">) => f.t.run((ctx) => ctx.db.query("walkthroughAssets").withIndex("by_walkthrough_kind_number", (q) => q.eq("walkthroughId", walkthroughId)).collect());
  return { ...f, scope, store, upload, cropUpload, stage, assets };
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

  it("caps a retained clip's audio at min(allowance, max(measured, declared) + tolerance), tolerance 0.5 s", () => {
    expect(wavDurationCeiling({ maxSecondsAtCapture: 15, declaredDurationSec: 10, measuredDurationSec: 11, retainVideoClip: true })).toBeCloseTo(11.5);
    expect(wavDurationCeiling({ maxSecondsAtCapture: 15, declaredDurationSec: 10, measuredDurationSec: 40, retainVideoClip: true })).toBeCloseTo(15.5);
    expect(wavDurationCeiling({ maxSecondsAtCapture: 15, declaredDurationSec: 10, retainVideoClip: false })).toBeCloseTo(15.5);
  });

  it("refuses audio longer than the walkthrough allows and never deletes the caller's blob", async () => {
    const f = await walkFixture();
    const { walkthroughId } = await f.person.mutation(api.walkthroughs.beginStaging, {
      ...f.scope, source: "import", durationSec: 10, measuredDurationSec: 10, chapterMarksSec: [], chapterLabels: [], voicePauseMarksSec: [],
      transcript: [], retainVideoClip: true, expectedFrames: 0, expectedSheets: 0,
    });
    const long = await f.upload(new Blob([wav(13)], { type: "audio/wav" }));
    await expect(f.person.action(api.walkthroughs.stageAudio, { walkthroughId, ...long })).rejects.toThrow(/longer than this walkthrough allows/);
    expect(await f.t.run((ctx) => ctx.db.system.get(long.storageId))).not.toBeNull();
    const fits = await f.upload(new Blob([wav(10.4)], { type: "audio/wav" }));
    await f.person.action(api.walkthroughs.stageAudio, { walkthroughId, ...fits });
    expect((await f.assets(walkthroughId)).filter((asset) => asset.kind === "audio")).toHaveLength(1);
  });

  it("only accepts the original clip when the person opted in", async () => {
    const f = await walkFixture();
    const { walkthroughId } = await f.person.mutation(api.walkthroughs.beginStaging, {
      ...f.scope, source: "import", durationSec: 10, chapterMarksSec: [], chapterLabels: [], voicePauseMarksSec: [],
      transcript: [], retainVideoClip: false, expectedFrames: 0, expectedSheets: 0,
    });
    const clip = await f.upload(new Blob([new Uint8Array(32)], { type: "video/mp4" }));
    await expect(f.person.mutation(api.walkthroughs.stageClip, { walkthroughId, ...clip })).rejects.toThrow(/does not keep its original clip/);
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

  it("live for at most ten minutes, and the page re-signs well inside that", () => {
    expect(MCP_STAGE_URL_TTL_MS).toBeLessThanOrEqual(10 * 60_000);
    expect(WEB_STAGE_URL_TTL_MS).toBeLessThanOrEqual(10 * 60_000);
    const epoch = /const URL_EPOCH_MS = (\d+) \* 60_000;/.exec(readFileSync("src/components/walkthrough/walkthrough-page.tsx", "utf8"));
    expect(epoch).not.toBeNull();
    expect(Number(epoch![1]) * 60_000).toBeLessThan(WEB_STAGE_URL_TTL_MS);
  });
});

describe("Rescue Gallery and relay", () => {
  it("preserves portrait sheet dimensions and numbered tile positions in the gallery", async () => {
    const f = await walkFixture();
    await f.stage({ portrait: true, frames: 2 });
    const gallery = await f.person.query(api.walkthroughs.gallery, f.scope);
    expect(gallery.walkthroughs[0].sheets[0]).toMatchObject({
      width: 1350, height: 1920,
      tiles: [
        { frameNumber: 1, x: 0, y: 0, width: 270, height: 480, label: "#01 · 0:03" },
        { frameNumber: 2, x: 270, y: 0, width: 270, height: 480, label: "#02 · 0:06  ★  CH2" },
      ],
      url: expect.stringMatching(/^\/api\/walkthrough-stage\//),
    });
  });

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
    // The walker's own account, but not through a website session (an OAuth or API token), gets nothing.
    const tokenOnly = f.t.withIdentity({ ...nativeWebsiteIdentity("awl-owner"), sid: undefined });
    expect(await tokenOnly.query(internal.walkthroughRelay.resolveStageFetch, { token })).toBeNull();
    await expect(tokenOnly.query(api.walkthroughs.gallery, f.scope)).rejects.toThrow();
    await expect(tokenOnly.query(api.walkthroughs.capturePolicy, f.scope)).rejects.toThrow();

    // A disabled account loses access at fetch time.
    await f.t.run((ctx) => ctx.db.patch(f.userId, { status: "disabled" }));
    expect(await f.person.query(internal.walkthroughRelay.resolveStageFetch, { token })).toBeNull();
    await f.t.run((ctx) => ctx.db.patch(f.userId, { status: "active" }));

    // Dropping the frame closes its URL immediately.
    await f.person.mutation(api.walkthroughs.dismissFrames, { walkthroughId, frameNumbers: [2] });
    expect(await f.person.query(internal.walkthroughRelay.resolveStageFetch, { token })).toBeNull();
  });

  it("serves only bytes that really are a JPEG or a WAV", async () => {
    expect(matchesStagedMagic("image/jpeg", new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(matchesStagedMagic("image/jpeg", new TextEncoder().encode("<svg onload"))).toBe(false);
    expect(matchesStagedMagic("audio/wav", wav(1).slice(0, 12))).toBe(true);
    expect(matchesStagedMagic("audio/wav", new TextEncoder().encode("RIFF\0\0\0\0AVI "))).toBe(false);
    const f = await walkFixture();
    const { walkthroughId } = await f.person.mutation(api.walkthroughs.beginStaging, {
      ...f.scope, source: "import", durationSec: 10, chapterMarksSec: [], chapterLabels: [], voicePauseMarksSec: [],
      transcript: [], retainVideoClip: false, expectedFrames: 2, expectedSheets: 0,
    });
    const frame = { walkthroughId, timestampSec: 1, sharpnessScore: 40, isManualSnap: false, chapterNumber: 1, width: 1600, height: 1200 };
    await f.person.mutation(api.walkthroughs.stageFrame, { ...frame, frameNumber: 1, ...await f.upload(jpeg()) });
    await f.person.mutation(api.walkthroughs.stageFrame, { ...frame, frameNumber: 2, ...await f.upload(new Blob(["<svg onload=alert(1)>"], { type: "image/jpeg" })) });
    await f.person.mutation(api.walkthroughs.finishStaging, { walkthroughId });
    const frames = (await f.person.query(api.walkthroughs.gallery, f.scope)).walkthroughs[0].frames;
    const fetchFrame = (frameNumber: number) => f.person.fetch(`/walkthrough-stage?token=${frames.find((entry) => entry.frameNumber === frameNumber)!.stillUrl!.split("/").pop()}`);
    const real = await fetchFrame(1);
    expect(real.status).toBe(200);
    expect(real.headers.get("content-type")).toBe("image/jpeg");
    expect((await fetchFrame(2)).status).toBe(404);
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

  it("account erasure deletes every walkthrough row and releases its blobs", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    const f = await walkFixture();
    const walkthroughId = await f.stage();
    await f.t.mutation(internal.walkthroughs.eraseForUser, { userId: f.userId });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await f.assets(walkthroughId)).toHaveLength(0);
    expect(await f.t.run((ctx) => ctx.db.get(walkthroughId))).toBeNull();
    expect(await f.t.run((ctx) => ctx.db.system.query("_storage").collect())).toHaveLength(0);
    expect(await f.t.run((ctx) => ctx.db.query("walkthroughBlobDeletions").collect())).toHaveLength(0);
  });

  it("a purged move takes its walkthrough rows with it", async () => {
    const f = await walkFixture();
    const walkthroughId = await f.stage();
    await f.t.mutation(internal.walkthroughs.eraseForMove, { moveId: f.moveId });
    expect(await f.t.run((ctx) => ctx.db.get(walkthroughId))).toBeNull();
    expect(await f.assets(walkthroughId)).toHaveLength(0);
  });
});

describe("upload integrity and cleanup", () => {
  async function uploading(f: Awaited<ReturnType<typeof walkFixture>>, expectedFrames = 1) {
    const { walkthroughId } = await f.person.mutation(api.walkthroughs.beginStaging, {
      ...f.scope, source: "import", durationSec: 10, measuredDurationSec: 10, chapterMarksSec: [], chapterLabels: [], voicePauseMarksSec: [],
      transcript: [], retainVideoClip: false, expectedFrames, expectedSheets: 1,
    });
    return walkthroughId;
  }
  const exists = (f: Awaited<ReturnType<typeof walkFixture>>, id: Id<"_storage">) => f.t.run(async (ctx) => Boolean(await ctx.db.system.get(id)));
  const frameArgs = (walkthroughId: Id<"walkthroughs">, frameNumber = 1) => ({
    walkthroughId, frameNumber, timestampSec: 1, sharpnessScore: 40, isManualSnap: false, chapterNumber: 1, width: 1600, height: 1200,
  });
  const wavBlob = (bytes: Uint8Array<ArrayBuffer>) => new Blob([bytes], { type: "audio/wav" });

  it("checksums are compared as hex, whichever encoding storage reports", () => {
    const hex = createHash("sha256").update("x").digest("hex");
    expect(sha256Hex(hex.toUpperCase())).toBe(hex);
    expect(sha256Hex(createHash("sha256").update("x").digest("base64"))).toBe(hex);
    expect(sha256Hex("not a digest")).toBeNull();
  });

  it("refuses a frame, crop, sheet or audio whose size or checksum does not match, and keeps the blob", async () => {
    const f = await walkFixture();
    const walkthroughId = await uploading(f);
    const still = await f.upload(jpeg());
    await expect(f.person.mutation(api.walkthroughs.stageFrame, { ...frameArgs(walkthroughId), ...still, sizeBytes: still.sizeBytes + 1 })).rejects.toThrow(/declared size/);
    await expect(f.person.mutation(api.walkthroughs.stageFrame, { ...frameArgs(walkthroughId), ...still, sha256: "0".repeat(64) })).rejects.toThrow(/checksum/);
    await expect(f.person.mutation(api.walkthroughs.stageFrame, { ...frameArgs(walkthroughId), ...still, sha256: "short" })).rejects.toThrow();
    const crop = await f.cropUpload(jpeg());
    const cropBox = { x: 0, y: 0, width: 10, height: 10 };
    await expect(f.person.mutation(api.walkthroughs.stageFrame, { ...frameArgs(walkthroughId), ...still, ...crop, cropSha256: "f".repeat(64), cropBox })).rejects.toThrow(/checksum/);
    await expect(f.person.mutation(api.walkthroughs.stageFrame, { ...frameArgs(walkthroughId), ...still, cropStorageId: crop.cropStorageId, cropBox })).rejects.toThrow(/size and checksum/);
    // A crop must be its own upload, not the still a second time.
    await expect(f.person.mutation(api.walkthroughs.stageFrame, {
      ...frameArgs(walkthroughId), ...still, cropStorageId: still.storageId, cropSizeBytes: still.sizeBytes, cropSha256: still.sha256, cropBox,
    })).rejects.toThrow(/its own upload/);
    const sheet = await f.upload(jpeg());
    await expect(f.person.mutation(api.walkthroughs.stageSheet, {
      walkthroughId, sheetNumber: 1, width: 1800, height: 1080, tiles: [], ...sheet, sizeBytes: 3,
    })).rejects.toThrow(/declared size/);
    const audio = await f.upload(wavBlob(wav(2)));
    await expect(f.person.action(api.walkthroughs.stageAudio, { walkthroughId, ...audio, sha256: "a".repeat(64) })).rejects.toThrow(/checksum/);
    for (const id of [still.storageId, crop.cropStorageId, sheet.storageId, audio.storageId]) expect(await exists(f, id)).toBe(true);
    expect(await f.assets(walkthroughId)).toHaveLength(0);
    // The honest declarations go through.
    await f.person.mutation(api.walkthroughs.stageFrame, { ...frameArgs(walkthroughId), ...still, ...crop, cropBox });
    await f.person.mutation(api.walkthroughs.stageSheet, { walkthroughId, sheetNumber: 1, width: 1800, height: 1080, tiles: [], ...sheet });
    await f.person.action(api.walkthroughs.stageAudio, { walkthroughId, ...audio });
    expect((await f.assets(walkthroughId)).map((asset) => asset.kind).sort()).toEqual(["audio", "frame", "sheet"]);
  });

  it("stageAudio never deletes a blob that is already attached, and stays idempotent", async () => {
    const f = await walkFixture();
    const walkthroughId = await uploading(f);
    const frameBlob = await f.upload(jpeg());
    await f.person.mutation(api.walkthroughs.stageFrame, { ...frameArgs(walkthroughId), ...frameBlob });
    // Another walkthrough's staged frame, passed off as audio.
    const other = await f.stage();
    const otherStill = (await f.assets(other)).find((asset) => asset.kind === "frame")!.storageId;
    for (const storageId of [frameBlob.storageId, otherStill]) {
      await expect(f.person.action(api.walkthroughs.stageAudio, { walkthroughId, storageId, sizeBytes: 10, sha256: frameBlob.sha256 })).rejects.toThrow(/already attached/);
      expect(await exists(f, storageId)).toBe(true);
    }
    expect((await f.assets(walkthroughId)).map((asset) => asset.kind)).toEqual(["frame"]);
    // A retry of the same audio returns the asset it already made.
    const audio = await f.upload(wavBlob(wav(10)));
    const first = await f.person.action(api.walkthroughs.stageAudio, { walkthroughId, ...audio });
    expect(await f.person.action(api.walkthroughs.stageAudio, { walkthroughId, ...audio })).toBe(first);
    expect(await exists(f, audio.storageId)).toBe(true);
  });

  it("stageAudio refuses forged, truncated and out-of-bounds WAVs without deleting them", async () => {
    const f = await walkFixture();
    const walkthroughId = await uploading(f);
    // A two-second header in front of ~20 s of bytes: under the duration ceiling, over the size cap.
    const padded = new Uint8Array(700_000);
    padded.set(wav(2));
    // A header that claims more samples than the file holds.
    const truncated = wav(10).slice(0, 50_000);
    // RIFF size larger than the file.
    const riffOverrun = wav(2);
    new DataView(riffOverrun.buffer).setUint32(4, 0xfff0_0000, true);
    // A data chunk that runs past the end of its RIFF container.
    const dataOverrun = wav(2);
    new DataView(dataOverrun.buffer).setUint32(4, 36 + 1_000, true);
    const refused: Id<"_storage">[] = [];
    for (const [bytes, reason] of [[padded, /too large|longer than/], [truncated, /not a PCM WAV/], [riffOverrun, /not a PCM WAV/], [dataOverrun, /not a PCM WAV/]] as const) {
      const blob = await f.upload(wavBlob(bytes));
      await expect(f.person.action(api.walkthroughs.stageAudio, { walkthroughId, ...blob })).rejects.toThrow(reason);
      refused.push(blob.storageId);
    }
    const notAudio = await f.upload(jpeg());
    await expect(f.person.action(api.walkthroughs.stageAudio, { walkthroughId, ...notAudio })).rejects.toThrow(/wrong file type/);
    for (const id of [...refused, notAudio.storageId]) expect(await exists(f, id)).toBe(true);
    expect(parseWavHeader(wav(2))).toMatchObject({ dataOffset: 44, dataBytes: 64_000, riffEnd: 64_044 });
  });

  it("refuses untyped blobs and blobs older than the walkthrough, and leaves them alone", async () => {
    const f = await walkFixture();
    const older = await f.upload(wavBlob(wav(3)));
    const olderStill = await f.upload(jpeg());
    vi.setSystemTime(Date.now() + 60_000);
    const walkthroughId = await uploading(f);
    await expect(f.person.action(api.walkthroughs.stageAudio, { walkthroughId, ...older })).rejects.toThrow(/older than this walkthrough/);
    await expect(f.person.mutation(api.walkthroughs.stageFrame, { ...frameArgs(walkthroughId), ...olderStill })).rejects.toThrow(/older than this walkthrough/);
    const untyped = await f.t.run((ctx) => ctx.storage.store(new Blob([wav(3)])));
    await expect(f.person.action(api.walkthroughs.stageAudio, { walkthroughId, storageId: untyped, sizeBytes: older.sizeBytes, sha256: older.sha256 })).rejects.toThrow(/wrong file type/);
    for (const id of [older.storageId, olderStill.storageId, untyped]) expect(await exists(f, id)).toBe(true);
  });

  it("the orphan sweep clears only day-old unattached walkthrough uploads", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    const f = await walkFixture();
    const orphan = await f.store(jpeg());
    const orphanWav = await f.store(wavBlob(wav(1)));
    const internalChunk = await f.t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array([1, 2, 3])])));
    const otherType = await f.store(new Blob(["%PDF-1.7"], { type: "application/pdf" }));
    const walkthroughId = await f.stage();
    const attached = (await f.assets(walkthroughId)).flatMap((asset) => [asset.storageId, ...(asset.cropStorageId ? [asset.cropStorageId] : [])]);
    vi.setSystemTime(Date.now() + 25 * 60 * 60_000);
    const recent = await f.store(jpeg());
    await f.t.mutation(internal.walkthroughs.sweepOrphanUploads, {});
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await exists(f, orphan)).toBe(false);
    expect(await exists(f, orphanWav)).toBe(false);
    for (const id of [internalChunk, otherType, recent, ...attached]) expect(await exists(f, id)).toBe(true);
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

  it("account erasure pages through hundreds of assets and dozens of walkthroughs, deleting them all", async () => {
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
      for (let i = 0; i < 60; i += 1) await ctx.db.insert("walkthroughs", { ...walk, state: "expired", transcript: [{ startSec: 0, endSec: 1, text: "private words" }] });
    });
    const live = await f.stage();
    await f.t.mutation(internal.walkthroughs.eraseForUser, { userId: f.userId });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await f.assets(live)).toHaveLength(0);
    expect(await f.t.run((ctx) => ctx.db.query("walkthroughs").withIndex("by_creator", (q) => q.eq("createdByUserId", f.userId)).collect())).toHaveLength(0);
    expect(await f.t.run((ctx) => ctx.db.query("walkthroughAssets").withIndex("by_creator", (q) => q.eq("createdByUserId", f.userId)).collect())).toHaveLength(0);
    expect(await f.t.run((ctx) => ctx.db.system.query("_storage").collect())).toHaveLength(0);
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

describe("R4 upload integrity and promotion sniffing", () => {
  it("requires SHA-256 on clips up to 64 MiB and re-verifies fingerprints on same-ID retries", async () => {
    const f = await walkFixture();
    const { walkthroughId } = await f.person.mutation(api.walkthroughs.beginStaging, {
      ...f.scope, source: "import", durationSec: 10, measuredDurationSec: 10, chapterMarksSec: [], chapterLabels: [], voicePauseMarksSec: [],
      transcript: [], retainVideoClip: true, expectedFrames: 1, expectedSheets: 1,
    });
    const frame = await f.upload(jpeg());
    const sheet = await f.upload(jpeg());
    const audio = await f.upload(new Blob([wav(2)], { type: "audio/wav" }));
    const clip = await f.upload(new Blob([new Uint8Array(64)], { type: "video/mp4" }));
    const wrongHash = "0".repeat(64);

    // Clip <= 64 MiB must include SHA-256.
    await expect(
      f.person.mutation(api.walkthroughs.stageClip, { walkthroughId, storageId: clip.storageId, sizeBytes: clip.sizeBytes }),
    ).rejects.toThrow(/checksum is required/);
    const clipId = await f.person.mutation(api.walkthroughs.stageClip, { walkthroughId, ...clip });
    expect(await f.person.mutation(api.walkthroughs.stageClip, { walkthroughId, ...clip })).toBe(clipId);
    await expect(
      f.person.mutation(api.walkthroughs.stageClip, { walkthroughId, ...clip, sha256: wrongHash }),
    ).rejects.toThrow(/does not match its checksum/);

    const frameArgs = {
      walkthroughId, frameNumber: 1, timestampSec: 1, sharpnessScore: 40, isManualSnap: false, chapterNumber: 1, width: 800, height: 600, ...frame,
    };
    const frameId = await f.person.mutation(api.walkthroughs.stageFrame, frameArgs);
    expect(await f.person.mutation(api.walkthroughs.stageFrame, frameArgs)).toBe(frameId);
    await expect(f.person.mutation(api.walkthroughs.stageFrame, { ...frameArgs, sha256: wrongHash })).rejects.toThrow(/does not match its checksum/);

    const sheetArgs = {
      walkthroughId, sheetNumber: 1, width: 1800, height: 1080, tiles: [{ frameNumber: 1, x: 0, y: 0, width: 300, height: 200, label: "#01" }], ...sheet,
    };
    const sheetId = await f.person.mutation(api.walkthroughs.stageSheet, sheetArgs);
    expect(await f.person.mutation(api.walkthroughs.stageSheet, sheetArgs)).toBe(sheetId);
    await expect(f.person.mutation(api.walkthroughs.stageSheet, { ...sheetArgs, sizeBytes: sheet.sizeBytes + 1 })).rejects.toThrow(/does not match its declared size/);

    const audioId = await f.person.action(api.walkthroughs.stageAudio, { walkthroughId, ...audio });
    expect(await f.person.action(api.walkthroughs.stageAudio, { walkthroughId, ...audio })).toBe(audioId);
    await expect(f.person.action(api.walkthroughs.stageAudio, { walkthroughId, ...audio, sha256: wrongHash })).rejects.toThrow(/does not match its checksum/);
  });

  it("refuses spoofed non-JPEG bytes on both web and MCP keeper promotion", async () => {
    const f = await walkFixture();
    const { walkthroughId } = await f.person.mutation(api.walkthroughs.beginStaging, {
      ...f.scope, source: "import", durationSec: 10, chapterMarksSec: [], chapterLabels: [], voicePauseMarksSec: [],
      transcript: [], retainVideoClip: false, expectedFrames: 1, expectedSheets: 1,
    });
    const fakeJpeg = await f.upload(new Blob([new TextEncoder().encode("<html>not a jpeg</html>")], { type: "image/jpeg" }));
    await f.person.mutation(api.walkthroughs.stageFrame, {
      walkthroughId, frameNumber: 1, timestampSec: 1, sharpnessScore: 40, isManualSnap: false, chapterNumber: 1, width: 800, height: 600, ...fakeJpeg,
    });
    await f.person.mutation(api.walkthroughs.stageSheet, {
      walkthroughId, sheetNumber: 1, width: 1800, height: 1080, tiles: [{ frameNumber: 1, x: 0, y: 0, width: 300, height: 200, label: "#01" }], ...await f.upload(jpeg()),
    });
    await f.person.mutation(api.walkthroughs.finishStaging, { walkthroughId });

    await expect(
      f.person.action(api.walkthroughs.keepFrames, {
        walkthroughId,
        keepers: [{ frameNumber: 1, recordId: f.moveId }],
      }),
    ).rejects.toThrow(/not a valid JPEG/);

    await f.connect();
    const principal = { issuer: ISSUER, subject: "awl-owner", clientId: "ai-one" };
    await expect(
      f.t.action(internal.mcpWalkthroughs.promote, {
        principal,
        args: { walkthroughId, keepers: [{ frameNumber: 1, recordId: f.moveId }] },
      }),
    ).rejects.toThrow(/not a valid JPEG/);
  });

  it("bounds eraseForMove to <=100 assets and <=10 walkthroughs per run and drains everything", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    const f = await walkFixture();
    const seedId = await f.stage({ frames: 1 });
    await f.t.run(async (ctx) => {
      const walkTemplate = (await ctx.db.get(seedId))!;
      const assetTemplate = (await ctx.db.query("walkthroughAssets").withIndex("by_walkthrough_kind_number", (q) => q.eq("walkthroughId", seedId)).first())!;
      const { _id: _wid, _creationTime: _wc, ...walkFields } = walkTemplate;
      const { _id: _aid, _creationTime: _ac, ...assetFields } = assetTemplate;
      for (let w = 0; w < 11; w += 1) {
        const wid = await ctx.db.insert("walkthroughs", walkFields);
        for (let a = 0; a < 15; a += 1) {
          await ctx.db.insert("walkthroughAssets", { ...assetFields, walkthroughId: wid, number: a + 1, status: "dismissed" });
        }
      }
    });
    const first = await f.t.mutation(internal.walkthroughs.eraseForMove, { moveId: f.moveId });
    expect(first.erasedAssets).toBeLessThanOrEqual(100);
    expect(first.erased).toBeLessThanOrEqual(10);
    expect(first.done).toBe(false);
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await f.t.run((ctx) => ctx.db.query("walkthroughs").withIndex("by_move_created", (q) => q.eq("moveId", f.moveId)).collect())).toHaveLength(0);
    expect(await f.t.run((ctx) => ctx.db.query("walkthroughAssets").collect())).toHaveLength(0);
    vi.useRealTimers();
  });
});
