import { beforeEach, afterEach, expect, vi } from "vitest";
import { convexTest } from "convex-test";
import sharp from "sharp";
import { api, internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";
import { hashApiKey, generateApiKeySecret, apiKeyPrefix } from "../../convex/lib/apiKeys";
import { withAdminProof } from "../helpers/admin-proof";
import { nativeWebsiteIdentity } from "../helpers/website-session";

const storage = vi.hoisted(() => ({ objects: new Map<string, { bytes: Uint8Array; mime: string; version: string }>(), deletes: [] as string[], puts: [] as string[], failDelete: false, failPut: false, failHead: new Set<string>(), revealOlder: false, onHead: null as null | ((key: string) => Promise<void>), onSourceRead: null as null | ((url: string) => Promise<void>), sourceReads: [] as string[] }));
vi.mock("@aws-sdk/client-s3", async importOriginal => {
  const real = await importOriginal<typeof import("@aws-sdk/client-s3")>();
  return { ...real, S3Client: class {
    async send(command: { constructor: { name: string }; input: { Key: string; Body?: Uint8Array; ContentType?: string; VersionId?: string; Range?: string } }) {
      const key = command.input.Key, object = storage.objects.get(key);
      if (command.constructor.name === "HeadObjectCommand") await storage.onHead?.(key);
      if (command.constructor.name === "HeadObjectCommand" && storage.failHead.has(key)) throw Object.assign(new Error("Synthetic metadata outage"), { name: "ServiceUnavailable" });
      if (command.constructor.name === "PutObjectCommand") { if (storage.failPut) throw new Error("Synthetic PUT failure"); const bytes = new Uint8Array(command.input.Body!); storage.objects.set(key, { bytes, mime: command.input.ContentType ?? "image/webp", version: `version-${storage.puts.length}` }); storage.puts.push(key); return {}; }
      if (command.constructor.name === "DeleteObjectCommand") { if (storage.failDelete) throw new Error("Synthetic delete failure"); expect(command.input.VersionId).toBeTruthy(); storage.deletes.push(key); storage.objects.delete(key); if (storage.revealOlder) storage.objects.set(key, { bytes: new Uint8Array(1), mime: "image/png", version: "unknown-older-version" }); return {}; }
      if (!object || (command.input.VersionId && object.version !== command.input.VersionId)) throw Object.assign(new Error("Synthetic missing object"), { name: "NotFound" });
      if (command.constructor.name === "HeadObjectCommand") return { ContentLength: object.bytes.byteLength, ContentType: object.mime, VersionId: object.version };
      if (command.constructor.name === "GetObjectCommand") {
        if (!command.input.Range) return { Body: object.bytes };
        const match = /bytes=(\d+)-(\d+)/.exec(command.input.Range)!;
        const bytes = object.bytes.subarray(Number(match[1]), Number(match[2]) + 1);
        return { ContentLength: bytes.length, Body: { transformToByteArray: async () => bytes } };
      }
      throw new Error(`Unmocked storage command ${command.constructor.name}`);
    }
  } };
});
vi.mock("@aws-sdk/s3-request-presigner", () => ({ getSignedUrl: async (_client: unknown, command: { input: { Key: string } }) => `https://synthetic-put.invalid/${encodeURIComponent(command.input.Key)}` }));
vi.mock("../../mcp-server/media-ingress.mjs", async importOriginal => {
  const actual = await importOriginal<typeof import("../../mcp-server/media-ingress.mjs")>();
  return { ...actual, downloadPublicHttpsMedia: (url: string, options: Parameters<typeof actual.downloadPublicHttpsMedia>[1]) => actual.downloadPublicHttpsMedia(url, { ...options, lookupFn: async () => [{ address: "93.184.216.34", family: 4 }], requestFn: async () => { storage.sourceReads.push(url); await storage.onSourceRead?.(url); return ({ status: 200, headers: new Headers({ "content-length": String(png.byteLength), "content-type": "image/png" }), body: [Buffer.from(png)], destroy: () => {} }); } }) };
});
const modules = import.meta.glob("../../convex/**/*.ts");
export let png: Uint8Array;
beforeEach(async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-01-15T12:00:00.000Z")); storage.objects.clear(); storage.puts.length = 0; storage.deletes.length = 0; storage.failDelete = false; storage.failPut = false; storage.failHead.clear(); storage.revealOlder = false; storage.onHead = null; storage.onSourceRead = null; storage.sourceReads.length = 0;
  for (const [name, value] of Object.entries({ B2_ENDPOINT: "https://synthetic-storage.invalid", B2_BUCKET_NAME: "synthetic", B2_APPLICATION_KEY_ID: "synthetic-test-only", B2_APPLICATION_KEY: "synthetic-test-only" })) vi.stubEnv(name, value);
  png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).png().toBuffer();
  vi.stubGlobal("fetch", async (url: string, options?: RequestInit) => {
    if (!url.startsWith("https://synthetic-put.invalid/")) throw new Error("No network allowed in storage tests");
    const bytes = new Uint8Array(await new Response(options?.body).arrayBuffer());
    const key = decodeURIComponent(new URL(url).pathname.slice(1));
    storage.objects.set(key, { bytes, mime: String((options?.headers as Record<string, string>)?.["Content-Type"] ?? "image/png"), version: "synthetic-put-version" });
    storage.puts.push(key); return new Response("", { status: 200 });
  });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
export async function fixture({ cap = 10000, backfilled = true, mode = "on" as "on" | "off" | "warn", transactionLimits = false } = {}) {
  const t = convexTest({ schema, modules, transactionLimits });
  const ids = await t.run(async ctx => {
    const now = Date.now();
    const owner = await ctx.db.insert("users", { clerkUserId: "synthetic-owner", appRole: "member", status: "active", createdAt: now, updatedAt: now, lastSeenAt: now });
    const householdId = await ctx.db.insert("households", { name: "Synthetic", ownerUserId: owner, createdByUserId: owner, createdAt: now, updatedAt: now });
    await ctx.db.insert("householdMemberships", { householdId, userId: owner, role: "owner", status: "active", apiAccessStatus: "enabled", createdAt: now, updatedAt: now });
    const moveId = await ctx.db.insert("moves", { householdId, title: "Synthetic", type: "local", status: "planning", unitSystem: "imperial", createdByUserId: owner, createdAt: now, updatedAt: now });
    const settings = await ctx.db.insert("usageLimitSettings", { key: "site", enforcement: mode, planStoredBytes: { free: cap, pro: cap * 10 }, maxFileBytes: { image: 1000000, audio: 1000000, video: 1000000 }, mcpBatchMaxBytes: 1000000, backfillCompletedAt: backfilled ? now : undefined, updatedAt: now, updatedBy: "synthetic-admin" });
    const adminId = await ctx.db.insert("users", { clerkUserId: "synthetic-admin", appRole: "admin", status: "active", createdAt: now, updatedAt: now, lastSeenAt: now });
    return { owner, householdId, moveId, settings, adminId };
  });
  const person = t.withIdentity(nativeWebsiteIdentity("synthetic-owner"));
  const admin = withAdminProof(t, "synthetic-admin");
  const beginArgs = (operationId: string, sizeBytes = png.byteLength) => ({ householdId: ids.householdId, moveId: ids.moveId, operationId, mimeType: "image/png", sizeBytes });
  const sessionArgs = (operationId: string, bytes = png.byteLength) => ({ householdId: ids.householdId, moveId: ids.moveId, operationId, originalBucket: "synthetic", originalStorageKey: `${operationId}-original`, expectedMimeType: "image/png", expectedSizeBytes: bytes, expiresAt: Date.now() + 900000 });
  const actor = { apiKeyId: "synthetic-internal-actor", createdByUserId: ids.owner };
  const summary = () => person.query(api.usageLimits.forHousehold, { householdId: ids.householdId });
  async function upload(operationId = "image") {
    const begin = await person.action(api.photos.initUpload, beginArgs(operationId));
    const key = decodeURIComponent(new URL(begin.uploadUrl).pathname.slice(1));
    storage.objects.set(key, { bytes: png, mime: "image/png", version: "original-version" });
    const done = await person.action(api.photos.finalizeUpload, { householdId: ids.householdId, moveId: ids.moveId, uploadSessionId: begin.uploadSessionId as typeof ids.moveId extends never ? never : import("../../convex/_generated/dataModel").Id<"photoUploadSessions">, width: 2, height: 2 });
    // Completed fixture uploads have no remaining PUT lease; live leases have
    // their own explicit survival test below.
    await t.run(ctx => ctx.db.patch(begin.uploadSessionId as import("../../convex/_generated/dataModel").Id<"photoUploadSessions">, { expiresAt: 0 }));
    return { begin, done, key };
  }
  async function key() {
    const raw = generateApiKeySecret();
    const id = await t.run(async ctx => ctx.db.insert("apiKeys", { householdId: ids.householdId, name: "Synthetic", prefix: apiKeyPrefix(raw), tokenPreview: "synthetic", secretHash: await hashApiKey(raw), scopes: ["moves/read", "inventory/read", "inventory/write", "photos/write"], scopeChoice: "chosen", status: "active", createdByUserId: ids.owner, createdAt: Date.now(), updatedAt: Date.now() }));
    await t.mutation(internal.apiKeys.connectCallingKey, { apiKeyId: id });
    while (!(await t.run(ctx => ctx.db.query("aiAccessOwners").withIndex("by_owner", q => q.eq("ownerUserId", ids.owner)).unique()))?.bootstrapped) await t.mutation(internal.aiGrants.continueBootstrap, { ownerUserId: ids.owner });
    return { raw, id };
  }
  return { t, person, admin, ...ids, beginArgs, sessionArgs, actor, summary, upload, key };
}

export async function drainPurge(f: Awaited<ReturnType<typeof fixture>>) {
  const run = await f.t.run(ctx => ctx.db.query("movePurges").first());
  if (!run) return;
  let next: { runId: typeof run._id } | null = { runId: run._id };
  while (next) next = await f.t.mutation(internal.moves.purgePage, next);
}

export async function deletePhotoAndSettle(f: Awaited<ReturnType<typeof fixture>>, args: { photoId: import("../../convex/_generated/dataModel").Id<"itemPhotos">; dryRun?: boolean }) {
  if (args.dryRun === false) await approveBucket(f);
  const result = await f.t.action(internal.storageDeletion.deletePhoto, args);
  if (result.deleted) await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  return result;
}
export async function approveBucket(f: Awaited<ReturnType<typeof fixture>>) {
  await f.t.mutation(internal.usageLimits.operatorSetDeletionModes, { bucket: true, reason: "Synthetic operator approval" });
}

export async function deleteSessionApproved(f: Awaited<ReturnType<typeof fixture>>, args: { sessionId: import("../../convex/_generated/dataModel").Id<"photoUploadSessions">; dryRun?: boolean }) {
  if (args.dryRun === false) await approveBucket(f);
  return f.t.action(internal.storageDeletion.deleteSession, args);
}

export async function physicalInventory(f: Awaited<ReturnType<typeof fixture>>) {
  let cursor: string | null = null, bytes = 0, objects = 0;
  for (;;) { const page: { bytes: number; objects: number; cursor: string; isDone: boolean } = await f.t.action(internal.usageLimitsStorage.dryRunPage, { ownerId: f.owner, cursor }); bytes += page.bytes; objects += page.objects; if (page.isDone) return { bytes, objects }; cursor = page.cursor; }
}

export async function purgeAuthorizationState(f: Awaited<ReturnType<typeof fixture>>) {
  return f.t.run(async ctx => ({
    move: await ctx.db.get(f.moveId),
    jobs: await ctx.db.query("movePurges").collect(),
    audit: await ctx.db.query("auditLogs").collect(),
    scheduled: await ctx.db.system.query("_scheduled_functions").collect(),
  }));
}

export { storage };
