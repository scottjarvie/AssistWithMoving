// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { convexTest } from "convex-test";
import schema from "../../convex/schema";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { nativeWebsiteIdentity } from "../helpers/website-session";

const store = vi.hoisted(() => ({
  multipart: new Map<string, { mime: string; sha256?: string; parts: Uint8Array[] }>(),
  partSizes: [] as number[],
  objects: new Map<string, { bytes: Uint8Array; mime: string; sha256?: string; size?: number; read?: (a: number, n: number) => Uint8Array }>(), versions: new Map<string, string[]>(), puts: 0, putMode: "normal" as "normal" | "reject" | "before_error" | "after_error", putHook: undefined as undefined | (() => Promise<void>), failDelete: false, onHead: undefined as undefined | (() => Promise<void>), reads: [] as number[], versionReads: [] as string[] }));
vi.mock("@aws-sdk/client-s3", async load => {
  const actual = await load<typeof import("@aws-sdk/client-s3")>();
  return { ...actual, S3Client: class { async send(command: { constructor: { name: string }; input: { Key: string; Range?: string; VersionId?: string; Body?: Uint8Array; ContentType?: string; Metadata?: { sha256?: string }; PartNumber?: number } }) {
    if (command.constructor.name === "CreateMultipartUploadCommand") {
      store.multipart.set(command.input.Key, { mime: command.input.ContentType!, sha256: command.input.Metadata?.sha256, parts: [] });
      return { UploadId: "synthetic-upload" };
    }
    if (command.constructor.name === "UploadPartCommand") {
      const part = new Uint8Array(command.input.Body!);
      store.partSizes.push(part.length);
      store.multipart.get(command.input.Key)!.parts[command.input.PartNumber! - 1] = part;
      return { ETag: "synthetic-part" };
    }
    if (command.constructor.name === "CompleteMultipartUploadCommand") {
      const upload = store.multipart.get(command.input.Key)!;
      store.objects.set(command.input.Key, { bytes: Buffer.concat(upload.parts), mime: upload.mime, sha256: upload.sha256 });
      store.multipart.delete(command.input.Key);
      return {};
    }
    if (command.constructor.name === "AbortMultipartUploadCommand") {
      store.multipart.delete(command.input.Key);
      return {};
    }
    if (command.constructor.name === "DeleteObjectCommand") { if (store.failDelete) { store.failDelete = false; throw new Error("Synthetic provider unavailable"); } store.objects.delete(command.input.Key); store.versions.delete(command.input.Key); return {}; }
    if (command.constructor.name === "PutObjectCommand") {
      store.puts++;
      await store.putHook?.();
      if (store.putMode === "reject") throw Object.assign(new Error("Synthetic refusal"), { $metadata: { httpStatusCode: 403 } });
      if (store.putMode === "before_error") throw new Error("Synthetic transfer failure");
      const versions = store.versions.get(command.input.Key) ?? [];
      const version = `synthetic-version-${versions.length + 1}`;
      versions.push(version);
      store.versions.set(command.input.Key, versions);
      store.objects.set(command.input.Key, {
        bytes: command.input.Body!, mime: command.input.ContentType!, sha256: command.input.Metadata?.sha256,
      });
      if (store.putMode === "after_error") throw new Error("Synthetic response failure");
      return { VersionId: version, ETag: "synthetic-etag" };
    }
    const object = store.objects.get(command.input.Key);
    if (!object) throw Object.assign(new Error("Missing synthetic object"), { name: "NotFound" });
    if (command.constructor.name === "HeadObjectCommand" && store.onHead) { const hook = store.onHead; store.onHead = undefined; await hook(); }
    if (command.constructor.name === "HeadObjectCommand") return { ContentLength: object.size ?? object.bytes.length, ContentType: object.mime, Metadata: { sha256: object.sha256 }, VersionId: store.versions.get(command.input.Key)?.at(-1) ?? "synthetic-version", ETag: "synthetic-etag" };
    if (command.constructor.name === "GetObjectCommand") {
      const match = /bytes=(\d+)-(\d+)/.exec(command.input.Range ?? "");
      if (!match) return { ContentLength: object.bytes.length, Body: { transformToByteArray: async () => object.bytes, transformToWebStream: () => Readable.toWeb(Readable.from([object.bytes])) } };
      const start = Number(match[1]), n = Number(match[2]) - start + 1;
      store.reads.push(n); store.versionReads.push(command.input.VersionId ?? "");
      const bytes = object.read ? object.read(start, n) : object.bytes.subarray(start, start + n);
      return { ContentLength: bytes.length, Body: { transformToByteArray: async () => bytes } };
    }
    throw new Error("Unexpected storage operation");
  } } };
});
vi.mock("@aws-sdk/s3-request-presigner", () => ({ getSignedUrl: async (_: unknown, command: { input: { Key: string } }) => `https://storage.invalid/${encodeURIComponent(command.input.Key)}` }));
const pullDownload = vi.hoisted(() => vi.fn());
vi.mock("../../mcp-server/media-ingress.mjs", async load => ({
  ...await load<typeof import("../../mcp-server/media-ingress.mjs")>(),
  downloadPublicHttpsMedia: pullDownload,
}));
const modules = import.meta.glob("../../convex/**/*.ts");
beforeEach(() => {
  vi.useFakeTimers(); pullDownload.mockReset(); store.multipart.clear(); store.partSizes.length = 0; store.versions.clear(); store.puts = 0; store.putMode = "normal"; store.putHook = undefined; store.failDelete = false; store.onHead = undefined; store.objects.clear(); store.reads.length = 0; store.versionReads.length = 0;
  for (const name of ["B2_ENDPOINT", "B2_BUCKET_NAME", "B2_APPLICATION_KEY_ID", "B2_APPLICATION_KEY"]) vi.stubEnv(name, "synthetic-placeholder");
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://synthetic.clerk.accounts.dev");
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs(); });
async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const user = (clerkUserId: string) => ctx.db.insert("users", { clerkUserId, appRole: "member", status: "active", createdAt: 1, updatedAt: 1, lastSeenAt: 1 });
    const owner = await user("synthetic-owner"), member = await user("synthetic-member");
    const householdId = await ctx.db.insert("households", { name: "Example household", ownerUserId: owner, createdByUserId: owner, createdAt: 1, updatedAt: 1 });
    for (const [userId, role] of [[owner, "owner"], [member, "editor"]] as const) await ctx.db.insert("householdMemberships", { householdId, userId, role, status: "active", apiAccessStatus: "enabled", createdAt: 1, updatedAt: 1 });
    const moveId = await ctx.db.insert("moves", { householdId, title: "Example move", type: "local", status: "planning", unitSystem: "imperial", createdByUserId: owner, createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("householdBillingProfiles", { householdId, tier: "free", provider: "none", status: "none", createdAt: 1, updatedAt: 1 });
    const settings = await ctx.db.insert("usageLimitSettings", { key: "site", backfillCompletedAt: 1, enforcement: "on", updatedAt: 1, updatedBy: "synthetic" });
    return { owner, member, householdId, moveId, settings };
  });
  const person = t.withIdentity(nativeWebsiteIdentity("synthetic-member"));
  async function begin(bytes: Uint8Array, mime: string, audioKind?: "voicenote", declaredSize = bytes.length) {
    const result = await person.action(api.photos.initUpload, { ...scope, operationId: crypto.randomUUID(), sizeBytes: declaredSize, mimeType: mime, audioKind });
    const key = decodeURIComponent(new URL(result.uploadUrl).pathname.slice(1));
    const object = { bytes, mime };
    store.objects.set(key, object);
    return { session: result.uploadSessionId as Id<"photoUploadSessions">, key, object };
  }
  const scope = { householdId: ids.householdId, moveId: ids.moveId };
  const finish = (session: Id<"photoUploadSessions">) => person.action(api.photos.finalizeUpload, { ...scope, uploadSessionId: session });
  return { t, person, ...ids, scope, begin, finish };
}

import { transportLimits } from "../../shared/media-limits.mjs";
import { assertNoProviderAddress, RELAY_CHUNK_BYTES } from "../../convex/lib/media/uploadContract";
import { canonicalRequestBytes, normalizeUploadBound, relayCap, filesCap } from "../../convex/lib/aiUploadCaps";
async function aiFixture() {
  const f = await fixture();
  const principal = { subject: "synthetic-member", issuer: "https://synthetic.clerk.accounts.dev", clientId: "synthetic-client" };
  const grantId = await f.t.run(ctx => ctx.db.insert("aiGrants", { ownerUserId: f.member, householdId: f.householdId, label: "Example connection", clientId: principal.clientId, scopes: ["moving.work.write", "moving.evidence.read", "moving.context.read"], moveScope: "allMoves", status: "active", consentBoundaryVersion: "synthetic", consentSnapshot: [], approvedAt: 1, useCount: 0, version: 1, createdAt: 1, updatedAt: 1 }));
  for (let i = 0; i < 2; i++) await f.t.mutation(internal.aiGrants.continueBootstrap, { ownerUserId: f.member });
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname !== "storage.invalid" || init?.method !== "PUT") throw new Error("Unexpected external request");
    store.puts++;
    await store.putHook?.();
    if (store.putMode === "reject") return new Response(null, { status: 503 });
    if (store.putMode === "before_error") throw new Error("Synthetic transport failure");
    const key = decodeURIComponent(url.pathname.slice(1)), versions = store.versions.get(key) ?? [];
    versions.push(`synthetic-version-${versions.length + 1}`); store.versions.set(key, versions);
    store.objects.set(key, { bytes: init.body as Uint8Array, mime: (init.headers as Record<string, string>)["Content-Type"] });
    if (store.putMode === "after_error") throw new Error("Synthetic response failure");
    return new Response(null, { status: 200 });
  });
  const bytes = new Uint8Array(readFileSync("tests/fixtures/audio/tone.wav"));
  const input = { operationId: "example-upload", mimeType: "audio/wav", sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), audioKind: "voicenote" as "voicenote" | "audio" | undefined, width: undefined as number | undefined, height: undefined as number | undefined };
  const begin = (files: import("convex/server").FunctionArgs<typeof internal.aiUploads.begin>["files"] = [input]) => f.t.action(internal.aiUploads.begin, { principal, moveId: f.moveId, files, single: false });
  const put = (receipt: { uploadUrl?: string }, body = bytes) => f.t.fetch(`/ai-upload${new URL(receipt.uploadUrl!).search}`, { method: "PUT", headers: { "Content-Length": String(body.length) }, body });
  const finish = (uploadSessionId: Id<"photoUploadSessions">) => f.t.action(internal.aiUploads.finish, { principal, uploadSessionId });
  return { ...f, principal, grantId, bytes, input, begin, put, finish };
}
afterEach(() => vi.unstubAllGlobals());
it("uploads, validates audio, counts once and replays exact operations through registered handlers", async () => {
  const f = await aiFixture(), result = await f.begin(), receipt = result.receipts[0];
  expect(receipt.ok).toBe(true);
  expect((await f.put(receipt)).status).toBe(200);
  const done = await f.finish(receipt.uploadSessionId!) as { photoId: string };
  expect(await f.finish(receipt.uploadSessionId!)).toMatchObject({ photoId: done.photoId });
  expect((await f.begin()).receipts[0].uploadSessionId).toBe(receipt.uploadSessionId);
  expect(await f.t.run(ctx => ctx.db.query("itemPhotos").collect())).toHaveLength(1);
  expect((await f.t.run(ctx => ctx.db.query("usageCounters").collect()))[0]).toMatchObject({ storedBytes: f.bytes.length, reservedBytes: 0 });
  expect((await f.begin([{ ...f.input, sha256: "a".repeat(64) }])).receipts[0]).toMatchObject({ ok: false, error: { code: "OPERATION_CONFLICT" } });
});
it("keeps successful files when a batch includes invalid media and lets every receipt finish independently", async () => {
  const f = await aiFixture();
  const result = await f.begin([f.input, { ...f.input, operationId: "bad-type", mimeType: "unknown/example" }, { ...f.input, operationId: "second-good" }]);
  expect(result.receipts.map(r => r.ok)).toEqual([true, false, true]);
  for (const receipt of result.receipts.filter(r => r.ok)) { expect((await f.put(receipt)).status).toBe(200); await f.finish(receipt.uploadSessionId!); }
  expect(await f.t.run(ctx => ctx.db.query("itemPhotos").collect())).toHaveLength(2);
});
it.each(["off", "warn", "on"] as const)("count overflow refuses the call without changing rows in %s", async enforcement => {
 const f = await aiFixture(); await f.t.run(ctx => ctx.db.patch(f.settings, { enforcement })); const before = await rowSnapshot(f);
 await expect(f.begin(Array.from({ length: 26 }, (_, i) => ({ ...f.input, operationId: String(i) })))).rejects.toMatchObject({ data: { code: "REQUEST_TOO_LARGE" } });
 expect(await rowSnapshot(f)).toEqual(before);
});
it.each(["off", "warn", "on"] as const)("file failures keep independent sibling receipts in %s", async enforcement => {
 const f = await aiFixture(); await f.t.run(ctx => ctx.db.patch(f.settings, { enforcement, maxFileBytes: { voicenote: 1 } }));
 const good = { ...f.input, audioKind: "audio" as const };
 const result = await f.begin([good, { ...good, operationId: "over-transport", sizeBytes: transportLimits.audio + 1 }, { ...f.input, operationId: "over-setting" }, { ...good, operationId: "wrong-type", mimeType: "invalid/example" }, { ...good, operationId: "second-good" }]);
 expect(result.receipts.map(r => r.ok)).toEqual([true, false, false, false, true]);
 expect(result.receipts[1].error).toMatchObject({ code: "FILE_TOO_LARGE", max: transportLimits.audio });
 expect(result.receipts[2].error).toMatchObject({ code: "FILE_TOO_LARGE", max: 1 });
 expect(result.receipts[3].error).toMatchObject({ code: "INVALID_UPLOAD" });
 expect(await f.t.run(ctx => ctx.db.query("photoUploadSessions").collect())).toHaveLength(2);
 expect(await f.t.run(ctx => ctx.db.query("uploadReservations").collect())).toHaveLength(2);
 for (const receipt of result.receipts.filter(r => r.ok)) { expect((await f.put(receipt)).status).toBe(200); await f.finish(receipt.uploadSessionId!); }
 expect((await f.t.run(ctx => ctx.db.query("usageCounters").collect()))[0]).toMatchObject({ storedBytes: f.bytes.length * 2, reservedBytes: 0, inFlight: 0 });
});

it("refuses a changed PUT digest before storing and never creates ready media", async () => {
  const f = await aiFixture(), receipt = (await f.begin()).receipts[0];
  const bad = f.bytes.slice(); bad[bad.length - 1] ^= 1;
  expect((await f.put(receipt, bad)).status).toBe(422);
  expect(store.objects.size).toBe(0);
  await expect(f.finish(receipt.uploadSessionId!)).rejects.toMatchObject({ data: { code: "INVALID_UPLOAD" } });
});
it("uses core validation on inline audio, repeats exactly and rejects changed content", async () => {
  const f = await aiFixture();
  const args = { principal: f.principal, moveId: f.moveId, input: f.input, base64: Buffer.from(f.bytes).toString("base64") };
  const result = await f.t.action(internal.aiUploads.inline, args) as { photoId: string };
  expect(await f.t.action(internal.aiUploads.inline, args)).toMatchObject({ photoId: result.photoId });
  const bad = f.bytes.slice(); bad[0] ^= 1;
  await expect(f.t.action(internal.aiUploads.inline, { ...args, base64: Buffer.from(bad).toString("base64") })).rejects.toThrow();
  expect((await f.t.run(ctx => ctx.db.query("usageCounters").collect()))[0]).toMatchObject({ storedBytes: f.bytes.length, reservedBytes: 0 });
});
it.each([false, true])("ordinary cleanup owns abandoned uploads with deletion enabled=%s", async enabled => {
  const f = await aiFixture(), receipt = (await f.begin()).receipts[0];
  await f.put(receipt);
  await f.t.run(ctx => ctx.db.patch(receipt.uploadSessionId!, { expiresAt: 0 }));
  await f.t.mutation(internal.usageLimits.operatorSetDeletionModes, { bucket: enabled, reason: "Synthetic test" });
  await f.t.action(internal.storageDeletion.runSessionDeletion, { sessionId: receipt.uploadSessionId! });
  expect(store.objects.size).toBe(enabled ? 0 : 1);
});
it("revoking the write grant refuses begin, PUT and finish", async () => {
  const f = await aiFixture(), receipt = (await f.begin()).receipts[0];
  await f.person.mutation(api.aiGrants.revoke, { grantId: f.grantId, expectedVersion: 1 });
  await expect(f.begin()).rejects.toThrow();
  expect((await f.put(receipt)).status).toBe(404);
  await expect(f.finish(receipt.uploadSessionId!)).rejects.toThrow();
});
it.each([NaN, Infinity, -1, 0, 1.5, canonicalRequestBytes + 1, null, "2"])("normalizes invalid route setting %s in the one caps reader", value => {
  expect(normalizeUploadBound(value, canonicalRequestBytes)).toBe(canonicalRequestBytes);
  expect(relayCap("audio", { maxFileBytes: { audio: value as number } }, null)).toBe(value === canonicalRequestBytes + 1 ? value : transportLimits.audio);
});
it("caps readers use the one normalizer and do not read settings directly in the route", () => {
  const route = readFileSync("convex/aiUploads.ts", "utf8");
  expect(route).not.toContain("maxFileBytes");
  expect(readFileSync("convex/lib/aiUploadCaps.ts", "utf8")).toContain("normalizeUploadBound(cap,");
  for (const value of [1, 3, 1000, canonicalRequestBytes]) expect(relayCap("audio", { maxFileBytes: { audio: value } }, null)).toBe(value);
});
it.each(["opus.webm", "opus.ogg", "aac.m4a", "tone.mp3", "tone.wav", "tone.flac", "tone.aac"])("validates %s on both new byte transports", async name => {
  const mime = ({ "opus.webm": "audio/webm", "opus.ogg": "audio/ogg", "aac.m4a": "audio/mp4", "tone.mp3": "audio/mpeg", "tone.wav": "audio/wav", "tone.flac": "audio/flac", "tone.aac": "audio/aac" } as Record<string, string>)[name];
  for (const inline of [false, true]) {
    const f = await aiFixture(), bytes = new Uint8Array(readFileSync(`tests/fixtures/audio/${name}`));
    const input = { ...f.input, mimeType: mime, sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
    if (inline) await f.t.action(internal.aiUploads.inline, { principal: f.principal, moveId: f.moveId, input, base64: Buffer.from(bytes).toString("base64") });
    else { const r = (await f.begin([input])).receipts[0]; expect((await f.put(r, bytes)).status).toBe(200); await f.finish(r.uploadSessionId!); }
    expect((await f.t.run(ctx => ctx.db.query("itemPhotos").collect()))[0]).toMatchObject({ audioValidated: true, usageOwnerId: f.owner });
  }
});
it("a bad stored audio file fails independently, releases its hold and remains ordinary cleanup work", async () => {
  const f = await aiFixture(), bad = f.bytes.subarray(0, 12), input = { ...f.input, operationId: "short-audio", sizeBytes: bad.length, sha256: createHash("sha256").update(bad).digest("hex") };
  const result = await f.begin([f.input, input]);
  await f.put(result.receipts[0]); await f.finish(result.receipts[0].uploadSessionId!);
  await f.put(result.receipts[1], bad);
  await expect(f.finish(result.receipts[1].uploadSessionId!)).rejects.toMatchObject({ data: { code: "INVALID_AUDIO_CONTAINER" } });
  expect(await f.t.run(ctx => ctx.db.query("itemPhotos").collect())).toHaveLength(1);
  expect((await f.t.run(ctx => ctx.db.query("usageCounters").collect()))[0]).toMatchObject({ reservedBytes: 0, storedBytes: f.bytes.length + bad.length });
});
it.each(["off", "warn", "on"] as const)("checks configured file caps before bytes move on inline and PUT in %s", async enforcement => {
  const f = await aiFixture(); await f.t.run(ctx => ctx.db.patch(f.settings, { enforcement, maxFileBytes: { voicenote: 1 } }));
  expect((await f.begin()).receipts[0]).toMatchObject({ ok: false, error: { code: "FILE_TOO_LARGE", max: 1 } });
  await expect(f.t.action(internal.aiUploads.inline, { principal: f.principal, moveId: f.moveId, input: f.input, base64: Buffer.from(f.bytes).toString("base64") })).rejects.toMatchObject({ data: { code: "FILE_TOO_LARGE", max: 1 } });
  expect(store.objects.size).toBe(0);
  expect(await f.t.run(ctx => ctx.db.query("uploadReservations").collect())).toHaveLength(0);
});
it("holds one bounded byte buffer near the relay ceiling and keeps the website proxy streaming", async () => {
  const f = await aiFixture(), bytes = new Uint8Array(canonicalRequestBytes);
  const input = { ...f.input, sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  const receipt = (await f.begin([input])).receipts[0];
  expect((await f.put(receipt, bytes)).status).toBe(200);
  const relay = readFileSync("convex/lib/aiRelayResponse.ts", "utf8"), proxy = readFileSync("src/app/api/ai-upload/route.ts", "utf8");
  expect(relay.match(/new Uint8Array\(maximum\)/g)).toHaveLength(1);
  expect(relay).not.toContain("arrayBuffer()"); expect(relay).not.toContain("new Blob");
  expect(proxy).toContain("body: request.body"); expect(proxy).not.toContain("arrayBuffer");
});
it("rejects another connection or household session at the real finish handler", async () => {
  const f = await aiFixture(), receipt = (await f.begin()).receipts[0];
  await expect(f.t.action(internal.aiUploads.finish, { principal: { ...f.principal, clientId: "another-client" }, uploadSessionId: receipt.uploadSessionId! })).rejects.toThrow();
});

it.each([NaN, Infinity, -1, 0, 1.5, 26])("normalizes invalid batch bound %s before the real handler", async value => {
 const f = await aiFixture(); await f.t.run(ctx => ctx.db.patch(f.settings, { mcpBatchMaxItems: value }));
 expect((await f.begin()).receipts[0].ok).toBe(true);
 expect(filesCap({ mcpBatchMaxItems: value }, null)).toBe(25);
});
it("uses configured batch bounds in every allowance mode with no session or hold", async () => {
 for (const enforcement of ["off", "warn", "on"] as const) {
  const f = await aiFixture(); await f.t.run(ctx => ctx.db.patch(f.settings, { enforcement, mcpBatchMaxItems: 1 }));
  await expect(f.begin([f.input, { ...f.input, operationId: "second" }])).rejects.toMatchObject({ data: { code: "REQUEST_TOO_LARGE" } });
  expect(await f.t.run(ctx => ctx.db.query("uploadReservations").collect())).toHaveLength(0);
 }
});

it.each([NaN, Infinity, -1, 0, 1.5])("invalid stored file bound %s defaults through the real lifecycle", async value => {
 const f = await aiFixture(); await f.t.run(ctx => ctx.db.patch(f.settings, { maxFileBytes: { voicenote: value } }));
 const r = (await f.begin()).receipts[0]; expect(r.ok).toBe(true); expect((await f.put(r)).status).toBe(200); await f.finish(r.uploadSessionId!);
});

const acceptedOriginals = [
  ["jpeg", "image/jpeg"], ["png", "image/png"], ["webp", "image/webp"],
  ["opus.webm", "audio/webm"], ["opus.ogg", "audio/ogg"], ["aac.m4a", "audio/mp4"],
  ["fragmented.mp4", "audio/mp4"], ["tone.mp3", "audio/mpeg"], ["tone.wav", "audio/wav"], ["tone.flac", "audio/flac"], ["tone.aac", "audio/aac"],
] as const;
it.each(acceptedOriginals)("accepted original %s is ready, attached and counted through PUT and inline", async (name, mimeType) => {
 for (const inline of [false, true]) {
  store.objects.clear(); const f = await aiFixture();
  const image = mimeType.startsWith("image/");
  const sharp = (await import("sharp")).default;
  const bytes = image ? new Uint8Array(await sharp({ create: { width: 2, height: 2, channels: 3, background: "white" } }).toFormat(name as "jpeg" | "png" | "webp").toBuffer()) : new Uint8Array(readFileSync(`tests/fixtures/audio/${name}`));
  const input = { ...f.input, mimeType, sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), audioKind: image ? undefined : "audio" as const, width: image ? 2 : undefined, height: image ? 2 : undefined };
  let result: { photoId: Id<"itemPhotos"> };
  if (inline) result = await f.t.action(internal.aiUploads.inline, { principal: f.principal, moveId: f.moveId, input, base64: Buffer.from(bytes).toString("base64") }) as typeof result;
  else { const receipt = (await f.begin([input])).receipts[0]; expect(receipt.ok).toBe(true); expect((await f.put(receipt, bytes)).status).toBe(200); result = await f.finish(receipt.uploadSessionId!) as typeof result; }
  const photo = await f.t.run(ctx => ctx.db.get(result.photoId));
  expect(photo).toMatchObject({ moveId: f.moveId, householdId: f.householdId, usageOwnerId: f.owner, ...(image ? { derivativeStatus: "ready", width: 2, height: 2 } : { audioValidated: true }) });
  const session = (await f.t.run(ctx => ctx.db.query("photoUploadSessions").collect()))[0];
  expect(session).toMatchObject({ status: "completed", completedPhotoId: result.photoId });
  const physical = [...store.objects.values()].reduce((sum, object) => sum + object.bytes.length, 0);
  expect((await f.t.run(ctx => ctx.db.query("usageCounters").collect()))[0]).toMatchObject({ storedBytes: physical, reservedBytes: 0, inFlight: 0 });
 }
});

it.each([false, true])("cleanup retry stores the current ordinary attempt with deletion=%s", async enabled => {
 const f = await aiFixture(), first = (await f.begin()).receipts[0]; await f.put(first);
 const oldKey = (await f.t.run(ctx => ctx.db.get(first.uploadSessionId!)))!.originalStorageKey;
 await f.t.run(ctx => ctx.db.patch(first.uploadSessionId!, { expiresAt: 0 }));
 await f.t.mutation(internal.usageLimits.operatorSetDeletionModes, { bucket: enabled, reason: "Synthetic test" });
 await f.t.action(internal.storageDeletion.runSessionDeletion, { sessionId: first.uploadSessionId! });
 expect(store.objects.size).toBe(enabled ? 0 : 1);
 const retry = (await f.begin()).receipts[0]; expect(retry.ok).toBe(true);
 const current = (await f.t.run(ctx => ctx.db.get(retry.uploadSessionId!)))!;
 expect(current.originalStorageKey === oldKey).toBe(!enabled);
 if (!retry.alreadyUploaded) expect((await f.put(retry)).status).toBe(200);
 else await expectDeadCapability(f, retry);
 expect(store.objects.has(current.originalStorageKey)).toBe(true);
 await f.finish(retry.uploadSessionId!);
 expect((await f.t.run(ctx => ctx.db.query("usageCounters").collect()))[0]).toMatchObject({ storedBytes: f.bytes.length, reservedBytes: 0, inFlight: 0 });
 if (enabled) expect((await f.put(first)).status).toBe(410);
});

async function rowSnapshot(f: Awaited<ReturnType<typeof aiFixture>>) {
 return f.t.run(async ctx => Object.fromEntries(await Promise.all([
  ...Object.keys(schema.tables).map(async name => [name, await ctx.db.query(name as "users").collect()]),
  Promise.resolve(["_scheduled_functions", await ctx.db.system.query("_scheduled_functions").collect()]),
  Promise.resolve(["_storage", await ctx.db.system.query("_storage").collect()]),
 ])));
}
it("a PUT capability is the credential; missing, wrong, expired and cross-session capabilities change no rows", async () => {
 const f = await aiFixture(), receipt = (await f.begin()).receipts[0];
 const url = new URL(receipt.uploadUrl!);
 const other = (await f.begin([{ ...f.input, operationId: "other-slot" }])).receipts[0];
 for (const token of [undefined, "incorrect-capability", new URL(other.uploadUrl!).searchParams.get("token")!]) {
  const candidate = new URL(url); if (token) candidate.searchParams.set("token", token); else candidate.searchParams.delete("token");
  const before = await rowSnapshot(f);
  const response = await f.t.fetch(`/ai-upload${candidate.search}`, { method: "PUT", headers: { "Content-Length": String(f.bytes.length) }, body: f.bytes });
  expect(response.status).toBe(404); expect(await rowSnapshot(f)).toEqual(before); expect(store.objects.size).toBe(0);
 }
 expect((await f.put(receipt)).status).toBe(200);
 const session = (await f.t.run(ctx => ctx.db.get(receipt.uploadSessionId!)))!;
 vi.setSystemTime(session.aiUpload!.expiresAt! + 1);
 const before = await rowSnapshot(f); expect((await f.put(receipt)).status).toBe(410); expect(await rowSnapshot(f)).toEqual(before);
});
it("a person or another connection cannot present a capability as its own identity", async () => {
 const f = await aiFixture(), receipt = (await f.begin()).receipts[0];
 for (const identity of [nativeWebsiteIdentity("synthetic-member"), { subject: "synthetic-member", issuer: f.principal.issuer, client_id: "other-client" }, { subject: "other-household-member", issuer: f.principal.issuer, client_id: f.principal.clientId }]) {
  const before = await rowSnapshot(f);
  const response = await f.t.withIdentity(identity).fetch(`/ai-upload${new URL(receipt.uploadUrl!).search}`, { method: "PUT", headers: { "Content-Length": String(f.bytes.length) }, body: f.bytes });
  expect(response.status).toBe(404); expect(await rowSnapshot(f)).toEqual(before); expect(store.objects.size).toBe(0);
 }
});
it("another active connection is refused before the commit handler writes anything", async () => {
 const f = await aiFixture(), receipt = (await f.begin()).receipts[0];
 await f.t.mutation(internal.aiGrants.touchLegacyConnection, { subject: f.principal.subject, clientId: "other-client" });
 const session = (await f.t.run(ctx => ctx.db.get(receipt.uploadSessionId!)))!;
 const { uploadActor } = await import("../../convex/lib/aiUploadSession"); const actor = uploadActor(session);
 actor.uploadAuthorization.principal = { ...f.principal, clientId: "other-client" };
 const before = await rowSnapshot(f);
 await expect(f.t.mutation(internal.photos.tryCompleteUploadSession, { ...f.scope, uploadSessionId: session._id, apiActor: actor })).rejects.toThrow();
 expect(await rowSnapshot(f)).toEqual(before);
});
it.each(["audio", "image"])("revocation during %s validation refuses finish with no writes after revocation", async kind => {
 const f = await aiFixture();
 const bytes = kind === "image" ? new Uint8Array(await (await import("sharp")).default({ create: { width: 2, height: 2, channels: 3, background: "white" } }).png().toBuffer()) : f.bytes;
 const input = { ...f.input, mimeType: kind === "image" ? "image/png" : "audio/wav", sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), width: kind === "image" ? 2 : undefined, height: kind === "image" ? 2 : undefined, audioKind: kind === "image" ? undefined : f.input.audioKind };
 const receipt = (await f.begin([input])).receipts[0]; await f.put(receipt, bytes);
 let cut: Awaited<ReturnType<typeof rowSnapshot>> | undefined;
 store.onHead = async () => { await f.person.mutation(api.aiGrants.revoke, { grantId: f.grantId, expectedVersion: 1 }); cut = await rowSnapshot(f); };
 await expect(f.finish(receipt.uploadSessionId!)).rejects.toThrow();
 expect(cut).toBeDefined(); expect(await rowSnapshot(f)).toEqual(cut);
 expect(await f.t.run(ctx => ctx.db.query("itemPhotos").collect())).toHaveLength(0);
 expect((await f.t.run(ctx => ctx.db.query("usageCounters").collect()))[0]).toMatchObject({ storedBytes: 0, reservedBytes: bytes.length, inFlight: 1 });
 const abandoned = (await f.t.run(ctx => ctx.db.get(receipt.uploadSessionId!)))!;
 const { defaultPhotoUploadCleanupGraceMs } = await import("../../convex/lib/photoCleanup");
 vi.setSystemTime(Math.max(abandoned.expiresAt, abandoned.processingUntil ?? 0) + defaultPhotoUploadCleanupGraceMs + 1);
 for (const enabled of [false, true]) {
  await f.t.mutation(internal.usageLimits.operatorSetDeletionModes, { bucket: enabled, reason: "Synthetic test" });
  await f.t.action(internal.storageDeletion.runSessionDeletion, { sessionId: receipt.uploadSessionId! });
  expect(store.objects.size).toBe(enabled ? 0 : 1);
 }
 expect((await f.t.run(ctx => ctx.db.query("usageCounters").collect()))[0]).toMatchObject({ storedBytes: 0, reservedBytes: 0, inFlight: 0 });
});
it.each(["paused", "expired", "revoked", "power"])("%s blocks every connection write transition with all rows unchanged", async state => {
 const f = await aiFixture(), receipt = (await f.begin()).receipts[0]; await f.put(receipt);
 await f.t.run(async ctx => { const connection = (await ctx.db.query("aiAccessConnections").collect()).find(c => c.grantId === f.grantId)!; await ctx.db.patch(connection._id, { policy: { ...connection.policy!, ...(state === "paused" ? { pausedAt: 1 } : state === "expired" ? { endsAt: 1 } : state === "revoked" ? { revoked: true } : { withheldScopes: ["moving.work.write"] }) } }); });
 const session = (await f.t.run(ctx => ctx.db.get(receipt.uploadSessionId!)))!;
 const { uploadActor } = await import("../../convex/lib/aiUploadSession"); const actor = uploadActor(session);
 const before = await rowSnapshot(f);
 await expect(f.begin()).rejects.toThrow(); expect((await f.put(receipt)).status).toBe(404); await expect(f.finish(receipt.uploadSessionId!)).rejects.toThrow();
 await expect(f.t.mutation(internal.photos.startFinalize, { ...f.scope, uploadSessionId: session._id, apiActor: actor })).rejects.toThrow();
 await expect(f.t.mutation(internal.photos.markAudioValidated, { uploadSessionId: session._id, uploadAuthorization: actor.uploadAuthorization })).rejects.toThrow();
 await expect(f.t.mutation(internal.photos.tryCompleteUploadSession, { ...f.scope, uploadSessionId: session._id, apiActor: actor })).rejects.toThrow();
 expect(await rowSnapshot(f)).toEqual(before);
});

async function lifecycle(route: "person" | "connection", state: "begun" | "stored" | "failed" | "retried" | "completed", enabled: boolean, deletionRetry = false) {
 store.objects.clear(); store.failDelete = false; const f = await aiFixture();
 const bytes = state === "failed" ? f.bytes.subarray(0, 12) : f.bytes;
 const input = { ...f.input, sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
 async function begin() {
  if (route === "connection") return (await f.begin([input])).receipts[0];
  const receipt = await f.person.action(api.photos.initUpload, { ...f.scope, operationId: input.operationId, sizeBytes: bytes.length, mimeType: input.mimeType, audioKind: input.audioKind });
  return { uploadSessionId: receipt.uploadSessionId as Id<"photoUploadSessions">, uploadUrl: receipt.uploadUrl, alreadyUploaded: receipt.alreadyUploaded };
 }
 async function put(receipt: Awaited<ReturnType<typeof begin>>) {
  if (receipt.alreadyUploaded) return;
  if (route === "connection") expect((await f.put(receipt, bytes)).status).toBe(200);
  else await fetch(receipt.uploadUrl!, { method: "PUT", headers: { "Content-Type": input.mimeType }, body: bytes });
 }
 async function finish(receipt: Awaited<ReturnType<typeof begin>>) { return route === "connection" ? f.finish(receipt.uploadSessionId!) : f.person.action(api.photos.finalizeUpload, { ...f.scope, uploadSessionId: receipt.uploadSessionId! }); }
 async function cleanup(receipt: Awaited<ReturnType<typeof begin>>) {
  await f.t.run(ctx => ctx.db.patch(receipt.uploadSessionId!, { expiresAt: 0 }));
  await f.t.action(internal.storageDeletion.runSessionDeletion, { sessionId: receipt.uploadSessionId! });
 }
 await f.t.mutation(internal.usageLimits.operatorSetDeletionModes, { bucket: enabled, reason: "Synthetic test" });
 let receipt = await begin();
 if (state !== "begun") await put(receipt);
 if (state === "failed") await expect(finish(receipt)).rejects.toThrow();
 if (state === "completed") await finish(receipt);
 if (state === "retried") { await cleanup(receipt); receipt = await begin(); await put(receipt); }
 store.failDelete = deletionRetry;
 if (deletionRetry && enabled) await expect(cleanup(receipt)).rejects.toThrow("Synthetic provider unavailable"); else await cleanup(receipt);
 if (deletionRetry) { store.failDelete = false; await cleanup(receipt); }
 const session = (await f.t.run(ctx => ctx.db.get(receipt.uploadSessionId!)))!;
 const reservation = await f.t.run(ctx => ctx.db.get(session.usageReservationId!));
 const counter = (await f.t.run(ctx => ctx.db.query("usageCounters").collect()))[0];
 return { objects: store.objects.size, bytes: [...store.objects.values()].reduce((n, object) => n + object.bytes.length, 0), status: session.status, cleaned: !!session.cleanupCompletedAt, reservation: reservation?.status, stored: counter.storedBytes, reserved: counter.reservedBytes, inFlight: counter.inFlight, photos: (await f.t.run(ctx => ctx.db.query("itemPhotos").collect())).length };
}
it.each([false, true])("existing cleanup has lifecycle parity with deletion=%s", async enabled => {
 for (const state of ["begun", "stored", "failed", "retried", "completed"] as const) {
  const expected = await lifecycle("person", state, enabled);
  expect(await lifecycle("connection", state, enabled)).toEqual(expected);
  if (!enabled && state === "stored") expect(expected.objects).toBe(1);
  if (enabled && state !== "completed") expect(expected).toMatchObject({ objects: 0, stored: 0, reserved: 0, inFlight: 0 });
 }
});
it.each([false, true])("provider deletion retry remains ordinary lifecycle behavior, enabled=%s", async enabled => {
 const actual = await lifecycle("connection", "stored", enabled, true);
 expect(actual).toEqual(await lifecycle("person", "stored", enabled, true));
 if (enabled) expect(actual).toMatchObject({ objects: 0, stored: 0, reserved: 0, inFlight: 0 });
});

it.each(["off", "warn", "on"] as const)("a refused file changes no rows before reservation in %s", async enforcement => {
 const f = await aiFixture(); await f.t.run(ctx => ctx.db.patch(f.settings, { enforcement }));
 for (const input of [{ ...f.input, sizeBytes: transportLimits.audio + 1 }, { ...f.input, mimeType: "invalid/example" }, { ...f.input, mimeType: "image/png", audioKind: undefined }, { ...f.input, sha256: "invalid" }]) {
  const before = await rowSnapshot(f); expect((await f.begin([input])).receipts[0].ok).toBe(false); expect(await rowSnapshot(f)).toEqual(before);
 }
 expect((await f.begin()).receipts[0].ok).toBe(true);
});
it.each(["finish", "cancel"])("person %s keeps ordinary authority after the initiating connection is revoked", async operation => {
 const f = await aiFixture(), receipt = (await f.begin()).receipts[0]; await f.put(receipt);
 await f.person.mutation(api.aiGrants.revoke, { grantId: f.grantId, expectedVersion: 1 });
 const args = { ...f.scope, uploadSessionId: receipt.uploadSessionId! };
 if (operation === "finish") {
  const result = await f.person.action(api.photos.finalizeUpload, args);
  expect(await f.t.run(ctx => ctx.db.get(result.photoId as Id<"itemPhotos">))).toMatchObject({ audioValidated: true, usageOwnerId: f.owner });
 } else {
  await f.person.mutation(api.photos.cancelUploadSession, args);
  expect(await f.t.run(ctx => ctx.db.get(receipt.uploadSessionId!))).toMatchObject({ status: "cancelled" });
 }
 expect((await f.t.run(ctx => ctx.db.query("usageCounters").collect()))[0]).toMatchObject({ reservedBytes: 0, inFlight: 0 });
});

it("older upload bridges cannot bypass a bound session using an unbound actor", async () => {
 const f = await aiFixture(), receipt = (await f.begin()).receipts[0]; await f.put(receipt);
 const apiActor = { apiKeyId: "mcp-oauth", createdByUserId: f.member, oauthCaller: { subject: f.principal.subject, claims: { client_id: "other-client" } } };
 const args = { ...f.scope, uploadSessionId: receipt.uploadSessionId!, apiActor };
 const before = await rowSnapshot(f);
 await expect(f.t.action(internal.photos.finalizeUploadForActor, args)).rejects.toThrow();
 await expect(f.t.mutation(internal.photos.tryCompleteUploadSession, args)).rejects.toThrow();
 await expect(f.t.mutation(internal.photos.markUploadSessionFailed, args)).rejects.toThrow();
 const session = (await f.t.run(ctx => ctx.db.get(receipt.uploadSessionId!)))!;
 await expect(f.t.mutation(internal.photos.tryCreateUploadBatch, { requestBytes: 0, files: [{ ...f.scope, operationId: session.operationId!.slice(`${f.moveId}:${f.member}:`.length), originalStorageKey: session.originalStorageKey, originalBucket: session.originalBucket!, expectedMimeType: session.expectedMimeType, expectedSizeBytes: session.expectedSizeBytes, audioKind: session.audioKind, mediaKind: session.mediaKind, expiresAt: session.expiresAt, apiActor }] })).rejects.toThrow();
 expect(await rowSnapshot(f)).toEqual(before);
});

it("operation ids stay opaque and a capability cannot initialize another operation", async () => {
 const f = await aiFixture(); const input = { ...f.input, operationId: `opaque:${f.moveId}:${f.member}:suffix` };
 const receipt = (await f.begin([input])).receipts[0]; expect((await f.put(receipt)).status).toBe(200); await f.finish(receipt.uploadSessionId!);
 expect(await f.t.run(ctx => ctx.db.query("photoUploadSessions").collect())).toHaveLength(1);
 expect(await f.t.run(ctx => ctx.db.query("uploadReservations").collect())).toHaveLength(1);
 const session = (await f.t.run(ctx => ctx.db.get(receipt.uploadSessionId!)))!;
 const { uploadActor } = await import("../../convex/lib/aiUploadSession"); const before = await rowSnapshot(f);
 await expect(f.t.action(internal.photos.initUploadForActor, { ...f.scope, operationId: "different-operation", mimeType: input.mimeType, sizeBytes: input.sizeBytes, audioKind: input.audioKind, apiActor: uploadActor(session) })).rejects.toThrow();
 expect(await rowSnapshot(f)).toEqual(before);
});

function gate() { let open!: () => void; const promise = new Promise<void>(resolve => { open = resolve; }); return { promise, open }; }
async function expectDeadCapability(f: Awaited<ReturnType<typeof aiFixture>>, receipt: { uploadUrl?: string }) {
 const before = await rowSnapshot(f), writes = store.puts, versions = structuredClone(store.versions);
 expect((await f.put(receipt)).status).toBe(410);
 expect(await rowSnapshot(f)).toEqual(before); expect(store.puts).toBe(writes); expect(store.versions).toEqual(versions);
}
it("single-attempt capability refuses overlapping PUT and all successful replays without writes", async () => {
 const f = await aiFixture(), receipt = (await f.begin()).receipts[0];
 const entered = gate(), release = gate(), duplicate = gate();
 store.putHook = async () => { if (store.puts > 1) duplicate.open(); entered.open(); await release.promise; };
 let firstFinished = false;
 const first = f.put(receipt).then(response => { firstFinished = true; return response; });
 await entered.promise;
 const before = await rowSnapshot(f);
 const second = f.put(receipt);
 const outcome = await Promise.race([second.then(response => response.status), duplicate.promise.then(() => "duplicate-write")]);
 expect(firstFinished).toBe(false);
 // Release the synthetic provider even if the old implementation reaches it twice.
 if (outcome !== 410) { release.open(); await Promise.all([first, second]); }
 expect(outcome).toBe(410); expect(await rowSnapshot(f)).toEqual(before);
 expect((await f.begin()).receipts[0].ok).toBe(false);
 expect(await rowSnapshot(f)).toEqual(before);
 release.open(); expect((await first).status).toBe(200);
 expect(store.puts).toBe(1); expect([...store.versions.values()].map(v => v.length)).toEqual([1]);
 await expectDeadCapability(f, receipt);
 const result = await f.finish(receipt.uploadSessionId!) as { photoId: Id<"itemPhotos"> };
 await expectDeadCapability(f, receipt);
 expect((await f.t.run(ctx => ctx.db.get(result.photoId)))!.audioVersionId).toBe([...store.versions.values()][0][0]);
 expect(store.versionReads.length).toBeGreaterThan(0); expect(new Set(store.versionReads)).toEqual(new Set([[...store.versions.values()][0][0]]));
 expect((await f.t.run(ctx => ctx.db.query("usageCounters").collect()))[0]).toMatchObject({ storedBytes: f.bytes.length, reservedBytes: 0, inFlight: 0 });
});
it.each(["reject", "after_error"] as const)("single-attempt %s failure requires a fresh capability and preserves one version", async failure => {
 const f = await aiFixture(), first = (await f.begin()).receipts[0];
 store.putMode = failure;
 expect((await f.put(first)).status).toBe(503); store.putMode = "normal";
 await expectDeadCapability(f, first);
 const retry = (await f.begin()).receipts[0];
 expect(retry.uploadSessionId).toBe(first.uploadSessionId); expect(retry.uploadUrl).not.toBe(first.uploadUrl);
 await expectDeadCapability(f, first);
 expect((await f.put(retry)).status).toBe(200); await expectDeadCapability(f, retry);
 await f.finish(retry.uploadSessionId!);
 expect([...store.versions.values()].map(v => v.length)).toEqual([1]); expect(store.objects.size).toBe(1);
 expect((await f.t.run(ctx => ctx.db.query("usageCounters").collect()))[0]).toMatchObject({ storedBytes: f.bytes.length, reservedBytes: 0, inFlight: 0 });
});

it.each(["late-object", "cleanup"] as const)("an uncertain storage response recovers via %s without a second write to the original", async recovery => {
 const f = await aiFixture(), first = (await f.begin()).receipts[0];
 const original = (await f.t.run(ctx => ctx.db.get(first.uploadSessionId!)))!;
 store.putMode = "before_error"; expect((await f.put(first)).status).toBe(503); store.putMode = "normal";
 await expectDeadCapability(f, first);
 const retry = (await f.begin()).receipts[0]; expect(retry.uploadUrl).not.toBe(first.uploadUrl);
 expect((await f.put(retry)).status).toBe(503); expect(store.puts).toBe(1); expect(store.versions.size).toBe(0);
 await expectDeadCapability(f, retry);
 if (recovery === "late-object") {
  store.objects.set(original.originalStorageKey, { bytes: f.bytes, mime: f.input.mimeType });
  store.versions.set(original.originalStorageKey, ["late-provider-version"]);
 } else {
  const row = (await f.t.run(ctx => ctx.db.get(first.uploadSessionId!)))!;
  const { defaultPhotoUploadCleanupGraceMs } = await import("../../convex/lib/photoCleanup");
  vi.setSystemTime(row.expiresAt + defaultPhotoUploadCleanupGraceMs + 1);
  await f.t.mutation(internal.usageLimits.operatorSetDeletionModes, { bucket: true, reason: "Synthetic test" });
  await f.t.action(internal.storageDeletion.runSessionDeletion, { sessionId: row._id });
 }
 const final = (await f.begin()).receipts[0]; expect(final.uploadSessionId).toBe(first.uploadSessionId);
 await expectDeadCapability(f, retry); expect((await f.put(final)).status).toBe(200);
 const result = await f.finish(final.uploadSessionId!) as { photoId: Id<"itemPhotos"> };
 expect(store.objects.size).toBe(1); expect([...store.versions.values()].map(v => v.length)).toEqual([1]);
 expect(store.puts).toBe(recovery === "late-object" ? 1 : 2);
 expect((await f.t.run(ctx => ctx.db.get(result.photoId)))!.audioVersionId).toBe([...store.versions.values()][0][0]);
 expect(store.versionReads.length).toBeGreaterThan(0); expect(new Set(store.versionReads)).toEqual(new Set([[...store.versions.values()][0][0]]));
 expect((await f.t.run(ctx => ctx.db.query("usageCounters").collect()))[0]).toMatchObject({ storedBytes: f.bytes.length, reservedBytes: 0, inFlight: 0 });
});

it("assembles an original through 4 MiB requests and B2 multipart without exposing storage addresses", async () => {
  const f = await aiFixture();
  const bytes = Buffer.alloc(RELAY_CHUNK_BYTES * 2 + 123, 7);
  const input = { ...f.input, sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  const { receipts: [receipt] } = await f.begin([input]);
  expect(receipt.ok).toBe(true);
  expect(() => assertNoProviderAddress(JSON.stringify(receipt), ["storage.invalid"])).not.toThrow();
  expect(receipt.relay!.chunks.map(chunk => chunk.sizeBytes)).toEqual([RELAY_CHUNK_BYTES, RELAY_CHUNK_BYTES, 123]);
  const url = new URL(receipt.uploadUrl!);
  const unchunked = await f.t.fetch(`/ai-upload${url.search}`, {
    method: "PUT", headers: { "Content-Length": String(bytes.length) },
  });
  expect(unchunked.status).toBe(400);
  expect(await unchunked.json()).toMatchObject({
    error: { code: "invalid_parts" },
  });
  const chunkReceipts = [];
  for (const chunk of receipt.relay!.chunks) {
    url.searchParams.set("chunk", String(chunk.index));
    const response = await f.t.fetch(`/ai-upload${url.search}`, { method: "PUT", body: bytes.subarray(chunk.start, chunk.end) });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(() => assertNoProviderAddress(JSON.stringify(body))).not.toThrow();
    chunkReceipts.push(body.receipt);
  }
  expect(store.objects.size).toBe(0);
  expect(await f.t.mutation(internal.aiUploads.lifecycle, {
    principal: f.principal, mode: "status", uploadSessionId: receipt.uploadSessionId,
  })).toMatchObject({ status: "receiving", bytesReceived: bytes.length, transferred: false });
  url.searchParams.delete("chunk");
  const commit = (receipts: string[]) => f.t.fetch(`/ai-upload${url.search}`, {
    method: "POST", body: JSON.stringify({ receipts }),
  });
  expect((await commit(chunkReceipts.toReversed())).status).toBe(400);
  expect(store.partSizes).toEqual([]);
  expect((await commit(chunkReceipts)).status).toBe(200);
  expect((await commit(chunkReceipts)).status).toBe(200);
  expect(await f.t.mutation(internal.aiUploads.lifecycle, {
    principal: f.principal, mode: "status", uploadSessionId: receipt.uploadSessionId,
  })).toMatchObject({ status: "put_received_awaiting_finish", bytesReceived: bytes.length, transferred: true });
  expect(store.partSizes).toEqual([RELAY_CHUNK_BYTES * 2, 123]);
  expect(store.objects.size).toBe(1);
  expect(Buffer.compare([...store.objects.values()][0].bytes, bytes)).toBe(0);
});

const pngBytes = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAADZrBkAAAAADUlEQVR42mP8z8BQDwAFgwJ/lpQqNwAAAABJRU5ErkJggg==", "base64"));
const pngHash = createHash("sha256").update(pngBytes).digest("hex");
const pngInput = { mimeType: "image/png", width: 2, height: 3, sizeBytes: pngBytes.length, sha256: pngHash };

it.each([undefined, "application/octet-stream", "application/x-www-form-urlencoded; charset=UTF-8", "image/png; charset=binary"])(
  "keeps original photo bytes for relay Content-Type %s",
  async contentType => {
    const f = await aiFixture();
    const receipt = (await f.begin([{ ...pngInput, operationId: "relay-image" }])).receipts[0];
    const headers = contentType ? { "Content-Type": contentType } : undefined;
    const response = await f.t.fetch(`/ai-upload${new URL(receipt.uploadUrl!).search}`, { method: "PUT", headers, body: pngBytes });
    expect(response.status).toBe(200);
    expect(Uint8Array.from([...store.objects.values()][0].bytes)).toEqual(pngBytes);
    expect(await f.finish(receipt.uploadSessionId!)).toMatchObject({ readBack: { verified: true, sha256: pngHash } });
    expect(await f.t.run(ctx => ctx.db.query("itemPhotos").first())).toMatchObject({
      uploadTransport: "relay_put", uploadClient: "synthetic-client", originalHash: pngHash,
    });
  },
);

it("diagnoses authorized payloads without consuming the slot or reflecting request details", async () => {
  const f = await aiFixture();
  const receipt = (await f.begin([{ ...pngInput, operationId: "diagnostic-photo" }])).receipts[0];
  const path = `/ai-upload${new URL(receipt.uploadUrl!).search}`;
  const first = pngBytes.slice(); first[0] = 0;
  const last = pngBytes.slice(); last[last.length - 1] ^= 1;
  for (const [body, contentType, status, code] of [
    [pngBytes, "image/jpeg; secret=untrusted-header-value", 415, "wrong_type"],
    [pngBytes.subarray(1), "application/octet-stream", 400, "size_mismatch"],
    [first, "application/octet-stream", 415, "wrong_type"],
    [last, "application/octet-stream", 422, "bad_hash"],
  ] as const) {
    const reply = await f.t.fetch(path, { method: "PUT", body, headers: { "Content-Type": contentType } });
    expect(reply.status).toBe(status);
    const json = await reply.json();
    expect(json).toMatchObject({ error: { code } });
    expect(JSON.stringify(json)).not.toMatch(/untrusted-header-value|storage\.invalid|[?&]token=/);
  }
  expect(store.puts).toBe(0);
  expect(await f.t.mutation(internal.aiUploads.lifecycle, {
    principal: f.principal, mode: "status", uploadSessionId: receipt.uploadSessionId,
  })).toMatchObject({ status: "awaiting_put", bytesReceived: 0 });
  expect((await f.put(receipt, pngBytes)).status).toBe(200);
});

it("reclaims the oldest never-PUT slot and keeps attempt limits and prior batch refs honest", async () => {
  const f = await aiFixture();
  await f.t.run(ctx => ctx.db.patch(f.settings, { maxUploadsInFlight: 2, uploadsPerHour: 3 }));
  const old = await f.begin([
    { ...pngInput, operationId: "abandoned-photo" },
    { ...pngInput, operationId: "transferred-photo" },
  ]);
  expect((await f.put(old.receipts[1], pngBytes)).status).toBe(200);
  const replacement = await f.begin([{ ...pngInput, operationId: "replacement-photo" }]);
  expect(replacement.receipts[0].ok).toBe(true);
  expect((await f.put(old.receipts[0], pngBytes)).status).toBe(410);
  const closed = await f.t.mutation(internal.aiUploads.lifecycle, {
    principal: f.principal, mode: "close", batchId: old.batchId,
  });
  expect(closed).toMatchObject({ complete: false, closed: false, pending: 1, receipts: [
    { status: "superseded", bytesReceived: 0 },
    { status: "put_received_awaiting_finish", bytesReceived: pngBytes.length, readBack: null },
  ] });
  expect((await f.begin([{ ...pngInput, operationId: "rate-limited-photo" }])).receipts[0]).toMatchObject({ ok: false });
  expect(await f.t.run(ctx => ctx.db.query("usageCounters").first())).toMatchObject({
    inFlight: 2, hourUploads: 3, dayUploads: 3, dayUploadBytes: pngBytes.length * 3,
  });
  const retry = await f.begin([{ ...pngInput, operationId: "abandoned-photo" }]);
  expect(retry.receipts[0]).toMatchObject({ ok: true, uploadSessionId: old.receipts[0].uploadSessionId });
  await f.t.mutation(internal.aiUploads.lifecycle, { principal: f.principal, mode: "cancel", batchId: old.batchId });
  expect(await f.t.mutation(internal.aiUploads.lifecycle, {
    principal: f.principal, mode: "status", batchId: retry.batchId,
  })).toMatchObject({ receipts: [{ status: "awaiting_put" }] });
  expect(await f.t.run(ctx => ctx.db.query("usageCounters").first())).toMatchObject({ hourUploads: 3, dayUploads: 3 });
});

it("protects partially received and uncertain reservations from reclamation", async () => {
  const f = await aiFixture();
  await f.t.run(ctx => ctx.db.patch(f.settings, { maxUploadsInFlight: 2 }));
  const bytes = new Uint8Array(RELAY_CHUNK_BYTES + 1);
  bytes.set(pngBytes);
  const staged = { ...pngInput, operationId: "partially-received", sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  const batch = await f.begin([staged, { ...pngInput, operationId: "uncertain-write" }]);
  const [part, uncertain] = batch.receipts;
  expect((await f.t.fetch(`/ai-upload${new URL(part.uploadUrl!).search}&chunk=0`, {
    method: "PUT", body: bytes.subarray(0, RELAY_CHUNK_BYTES),
  })).status).toBe(200);
  store.putMode = "before_error";
  expect((await f.put(uncertain, pngBytes)).status).toBe(503);
  expect((await f.begin([{ ...pngInput, operationId: "should-hit-cap" }])).receipts[0].ok).toBe(false);
  expect(await f.t.mutation(internal.aiUploads.lifecycle, { principal: f.principal, mode: "status", batchId: batch.batchId }))
    .toMatchObject({ receipts: [
      { status: "receiving", bytesReceived: RELAY_CHUNK_BYTES, transferred: false },
      { status: "transfer_failed", bytesReceived: pngBytes.length, transferred: false },
    ] });
});

async function photoTargets(f: Awaited<ReturnType<typeof aiFixture>>) {
  return f.t.run(async ctx => {
    const base = { ...f.scope, createdByUserId: f.member, createdAt: 1, updatedAt: 1 };
    const spaceId = await ctx.db.insert("moveSpaces", { ...base, kind: "originRoom", name: "Kitchen", aliases: [], status: "active", sortOrder: 1, capacity: {} });
    const boxId = await ctx.db.insert("boxes", { ...base, code: "B-001", status: "open" });
    const itemId = await ctx.db.insert("items", {
      ...base, name: "Mixer", normalizedName: "mixer", quantity: 1, disposition: "take", status: "active",
      condition: "unknown", weightConfidence: "none", volumeConfidence: "none", fragility: "medium",
      stackable: false, hazardousFlag: false, highValue: false, requiresPersonalTransport: false, needsReview: false,
      planningDefaultKeys: [], reviewFlags: [], aiTags: [], createdVia: "manual", updatedByUserId: f.member,
    });
    return { spaceId, boxId, itemId };
  });
}

it("infers a room target at finish, refuses a mismatch and rechecks a deleted target", async () => {
  const f = await aiFixture();
  const { spaceId, boxId } = await photoTargets(f);
  const { receipts: [room, box] } = await f.begin([
    { ...pngInput, operationId: "photo-for-room", attachTo: { spaceId } },
    { ...pngInput, operationId: "photo-for-box", attachTo: { boxId } },
  ]);
  expect((await f.put(room, pngBytes)).status).toBe(200);
  expect((await f.put(box, pngBytes)).status).toBe(200);
  await expect(f.t.action(internal.aiUploads.finish, {
    principal: f.principal, uploadSessionId: room.uploadSessionId!, attachTo: { boxId },
  })).rejects.toMatchObject({ data: { code: "TARGET_MISMATCH" } });
  expect(await f.finish(room.uploadSessionId!)).toMatchObject({ readBack: { verified: true, attachTo: { spaceId } } });
  await f.t.run(ctx => ctx.db.patch(boxId, { archivedAt: Date.now() }));
  await expect(f.finish(box.uploadSessionId!)).rejects.toMatchObject({ data: { code: "TARGET_NOT_FOUND" } });
  expect(await f.t.mutation(internal.aiUploads.lifecycle, { principal: f.principal, mode: "cancel", uploadSessionId: room.uploadSessionId }))
    .toMatchObject({ status: "attached", readBack: { verified: true } });
  expect(await f.t.mutation(internal.aiUploads.lifecycle, { principal: f.principal, mode: "close", uploadSessionId: box.uploadSessionId }))
    .toMatchObject({ closed: false, complete: false, pending: 1 });
  expect(await f.t.mutation(internal.aiUploads.lifecycle, { principal: f.principal, mode: "cancel", uploadSessionId: box.uploadSessionId }))
    .toMatchObject({ status: "cancelled", readBack: null });
});

const chatFile = (fileId: string, url: string) => ({ file_id: fileId, download_url: url });

it("returns a signed-in phone handoff for every chat handle without fetching or reserving", async () => {
  const f = await aiFixture();
  const { boxId } = await photoTargets(f);
  const input = { ...f.scope, principal: f.principal, operationId: "mobile-handoff", attachTo: { boxId } };
  const files = ["chat_upload", "/mnt/data/photo.png", "sandbox:/mnt/data/photo.png", "file-abc", "http://example.com/photo.png", ""]
    .map((url, index) => chatFile(`phone-${index}`, url));
  const result = await f.t.action(internal.aiPhotoPull.attach, { ...input, files });
  expect(result.attached).toBe(0);
  expect(result.results).toHaveLength(files.length);
  for (const resultLane of result.results) {
    expect(resultLane).toMatchObject({
      code: "CHAT_ATTACHMENT_BYTES_UNAVAILABLE", photoId: null, attachTo: { boxId },
      humanUploadUrl: `https://movingmanifest.com/app/moves/${f.moveId}/photos#add-photos`,
    });
    expect(resultLane.nextMove).toContain("Do not claim upload success");
  }
  expect(pullDownload).not.toHaveBeenCalled();
  expect(await f.t.run(ctx => ctx.db.query("uploadReservations").collect())).toHaveLength(0);
  const changed = await f.t.action(internal.aiPhotoPull.attach, { ...input, file: chatFile("another-file", "chat_upload") });
  expect(changed.results[0]).toMatchObject({ code: "OPERATION_CONFLICT" });
});

it("attaches chat and HTTPS pulls, verifies SHA, and reuses exact content only on the target", async () => {
  const f = await aiFixture();
  const { boxId, itemId, spaceId } = await photoTargets(f);
  pullDownload.mockImplementation(async (url: string) => {
    if (!/^https:\/\//.test(url)) throw new Error("Unexpected ref");
    return { bytes: pngBytes };
  });
  const args = { ...f.scope, principal: f.principal, attachTo: { boxId } };
  const first = await f.t.action(internal.aiPhotoPull.attach, {
    ...args, operationId: "chat-batch-photos",
    files: [chatFile("file-photo", "https://files.example/one"), chatFile("file-back", "https://files.example/two"), chatFile("file-local", "chat_upload")],
  });
  expect(first).toMatchObject({ attached: 2, results: [
    { ok: true, readBack: { attachTo: { boxId }, sha256: pngHash } },
    { ok: true, reused: true, photoId: first.results[0].photoId },
    { ok: false, code: "CHAT_ATTACHMENT_BYTES_UNAVAILABLE" },
  ] });
  const originals = [...store.objects.entries()].filter(([key]) => key.includes("/photos/"));
  expect(originals).toHaveLength(1);
  expect(Uint8Array.from(originals[0][1].bytes)).toEqual(pngBytes);
  const replay = await f.t.action(internal.aiPhotoPull.attach, {
    ...args, operationId: "chat-batch-photos", file: chatFile("file-photo", "https://files.example/renewed-url"),
  });
  expect(replay.results[0]).toMatchObject({ ok: true, reused: true, photoId: first.results[0].photoId });
  expect(pullDownload).toHaveBeenCalledTimes(2);
  const changedMode = await f.t.action(internal.aiPhotoPull.attach, {
    ...args, operationId: "chat-batch-photos", mode: "fetch_url", url: "https://files.example/one",
  });
  expect(changedMode.results[0]).toMatchObject({ code: "OPERATION_CONFLICT" });
  const mismatch = await f.t.action(internal.aiPhotoPull.attach, {
    ...args, operationId: "incorrect-expected-hash", mode: "fetch_url", url: "https://files.example/one", sha256: "a".repeat(64),
  });
  expect(mismatch.results[0]).toMatchObject({ code: "bad_hash" });
  for (const [target, operationId] of [[{ itemId }, "fetch-into-item"], [{ spaceId }, "fetch-into-room"]] as const) {
    const fetched = await f.t.action(internal.aiPhotoPull.attach, {
      ...args, operationId, attachTo: target, mode: "fetch_url", url: "https://files.example/one", sha256: pngHash,
    });
    expect(fetched.results[0]).toMatchObject({ ok: true, reused: false, readBack: { attachTo: target, sha256: pngHash } });
  }
  expect(await f.t.run(ctx => ctx.db.query("itemPhotos").collect())).toEqual([
    expect.objectContaining({ uploadTransport: "chat_attachment", uploadClient: f.principal.clientId, boxId }),
    expect.objectContaining({ uploadTransport: "fetch_url", itemId }),
    expect.objectContaining({ uploadTransport: "fetch_url", spaceId }),
  ]);
});

it("paginates photo receipts past 24 and lists only actual derivative thumbnails", async () => {
  const f = await aiFixture();
  const { boxId, spaceId, itemId } = await photoTargets(f);
  const caller = { subject: f.principal.subject, claims: { client_id: f.principal.clientId } };
  const ids = await f.t.run(async ctx => {
    const ids = [];
    for (let index = 0; index < 29; index++) {
      const key = `original-${index}`;
      ids.push(await ctx.db.insert("itemPhotos", {
        ...f.scope, boxId, spaceId, itemId,
        documentationProfileTypes: [], originalStorageKey: key, originalBucket: "synthetic",
        derivativeRefs: index === 28 ? { thumb: key } : index === 27 ? { thumb: "verified-thumb" } : {},
        mimeType: "image/png", sizeBytes: 1, photoType: "other", privacyLevel: "normal",
        visibilityScope: "household", source: "mcp", exifHandlingStatus: "notApplicable", confidence: "none",
        verificationStatus: "unreviewed", aiProcessed: false, uploadedByUserId: f.member,
        createdAt: index + 1, updatedAt: 1,
      }));
    }
    return ids;
  });
  const args = { ...f.scope, caller, filter: { boxId }, limit: 24, metadataOnly: true };
  const get = async (cursor?: string) => {
    const response = await f.t.action(internal.mcpToolsImages.getImages, { ...args, cursor });
    return JSON.parse(String(response.__mcpContent[0].text));
  };
  const first = await get();
  const next = await get(first.nextCursor);
  expect(first).toMatchObject({ totalCount: 29 });
  expect(first.photos).toHaveLength(24);
  expect(next).toMatchObject({ totalCount: 29, nextCursor: null });
  expect([...first.photos, ...next.photos].map(row => row.photoId)).toEqual(ids.toReversed());
  const thumbs = await f.t.query(internal.mcpToolsImages.resolveMainThumbs, {
    principal: f.principal, moveId: f.moveId,
    targets: [{ kind: "item", id: itemId }, { kind: "box", id: boxId }, { kind: "space", id: spaceId }],
  });
  expect(thumbs.ids).toEqual([ids[27], ids[27], ids[27]]);
  const list = await f.t.action(internal.mcpTools.listBoxesWithThumbs, { ...f.scope, caller });
  expect(list).toMatchObject({ boxes: [{ boxId, mainThumbUrl: expect.stringMatching(/^https:\/\/movingmanifest.com\/api\/media\/display\?token=/) }] });
  expect(JSON.stringify(list)).not.toMatch(/storage\.invalid|original-28/);
});

it("exposes ChatGPT file metadata alongside the canonical tool schema and legacy add_images", async () => {
  const f = await aiFixture();
  const { createMovingServer } = await import("../../convex/httpRoutes/mcp");
  const { createMcpHandler } = await import("@modelcontextprotocol/server");
  const { listMovingToolNames } = await import("../../shared/moving-mcp-tool-names.mjs");
  const actionCtx = {
    runQuery: f.t.query.bind(f.t), runMutation: f.t.mutation.bind(f.t), runAction: f.t.action.bind(f.t),
  } as unknown as import("../../convex/_generated/server").ActionCtx;
  const handler = createMcpHandler(() => createMovingServer(actionCtx, f.principal).server, { legacy: "stateless", responseMode: "json" });
  const response = await handler.fetch(new Request("https://movingmanifest.com/mcp", {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  }));
  const wire = await response.text();
  const catalog = JSON.parse(wire.startsWith("{") ? wire : wire.split("\n").find(line => line.startsWith("data: "))!.slice(6));
  expect(catalog.result.tools.find((tool: { name: string }) => tool.name === "attach_photos")).toMatchObject({
    _meta: { "openai/fileParams": ["file", "files"] },
    inputSchema: { properties: { file: expect.anything(), files: expect.anything() } },
  });
  expect(listMovingToolNames({ result: { tools: [{ name: "add_images" }] } })).toMatchObject({
    result: { tools: [{ name: "moving_add_images", _meta: { "openai/fileParams": ["file", "files"] } }] },
  });
});

it("uses the guarded pull and receipt path from legacy add_images", async () => {
  const f = await aiFixture();
  const { itemId } = await photoTargets(f);
  pullDownload.mockResolvedValue({ bytes: pngBytes });
  const caller = { subject: f.principal.subject, claims: { iss: f.principal.issuer, client_id: f.principal.clientId } };
  const results = await f.t.action(internal.mcpToolsImages.addImages, {
    ...f.scope, caller, operationId: "legacy-photo-url",
    images: [{ url: "https://images.example/photo.png", attachTo: { itemId } }],
  });
  expect(results.results[0]).toMatchObject({ ok: true, readBack: { verified: true, sha256: pngHash, attachTo: { itemId } } });
  expect(pullDownload).toHaveBeenCalledWith("https://images.example/photo.png", expect.objectContaining({ exactResponse: true }));
  expect(await f.t.action(internal.mcpToolsImages.addImages, {
    ...f.scope, caller, operationId: "legacy-chat-file", file: chatFile("legacy-file", "sandbox:/mnt/data/photo.png"),
  })).toMatchObject({ results: [{ ok: false, code: "CHAT_ATTACHMENT_BYTES_UNAVAILABLE" }] });
});

it("tests the Next proxy as a streaming hop with opaque transport failures", async () => {
  const { PUT } = await import("../../src/app/api/ai-upload/route");
  vi.stubEnv("CONVEX_HTTP_ACTIONS_URL", "https://synthetic-proxy.example");
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ error: { code: "size_mismatch" } }, { status: 400 }))
    .mockRejectedValueOnce(new Error("Provider internals or URL"));
  vi.stubGlobal("fetch", fetcher);
  const request = () => new Request("https://movingmanifest.com/api/ai-upload?session=X&token=private-test-capability", {
    method: "PUT", body: pngBytes, headers: { "Content-Type": "application/octet-stream; charset=binary" },
  });
  const firstRequest = request();
  const first = await PUT(firstRequest);
  expect(first.status).toBe(400);
  expect(await first.json()).toEqual({ error: { code: "size_mismatch" } });
  const [, forwarded] = fetcher.mock.calls[0];
  expect(forwarded.body).toBe(firstRequest.body);
  expect(forwarded.headers.get("Content-Type")).toBe("application/octet-stream; charset=binary");
  const unavailable = await PUT(request());
  expect(unavailable.status).toBe(503);
  expect(await unavailable.text()).not.toMatch(/private-test-capability|Provider internals|synthetic-proxy/);
});

it("retries a rejected multipart digest without treating it as an uncertain provider write", async () => {
  const f = await aiFixture();
  const bytes = new Uint8Array(RELAY_CHUNK_BYTES + 5);
  bytes.set(pngBytes);
  const changed = bytes.slice();
  changed[changed.length - 1] = 1;
  const input = { ...pngInput, operationId: "retry-multipart-photo", sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  const send = async (body: Uint8Array) => {
    const receipt = (await f.begin([input])).receipts[0];
    const url = new URL(receipt.uploadUrl!);
    const receipts = [];
    for (const chunk of receipt.relay!.chunks) {
      const response = await f.t.fetch(`/ai-upload${url.search}&chunk=${chunk.index}`, {
        method: "PUT", body: body.subarray(chunk.start, chunk.end) as Uint8Array<ArrayBuffer>,
      });
      expect(response.status).toBe(200);
      receipts.push((await response.json()).receipt);
    }
    return f.t.fetch(`/ai-upload${url.search}`, { method: "POST", body: JSON.stringify({ receipts }) });
  };
  const bad = await send(changed);
  expect(bad.status).toBe(422);
  expect(await bad.json()).toMatchObject({ error: { code: "bad_hash" } });
  expect(store.multipart.size).toBe(0);
  expect(store.objects.size).toBe(0);
  expect((await send(bytes)).status).toBe(200);
  expect(Buffer.compare([...store.objects.values()][0].bytes, bytes)).toBe(0);
});
