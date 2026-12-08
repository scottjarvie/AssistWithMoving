import { storage, png, fixture, deleteSessionApproved } from "./storage-allowance-fixture";
import { expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { toolErrorResult } from "../../mcp-server/assistwithmoving-api.mjs";

it("the REST direct-upload pipeline commits every generated copy and never stores an over-cap batch", async () => {
  const f = await fixture(); const credential = await f.key();
  const call = (path: string, body: unknown, operation: string) => f.t.action(internal.restApiActions.handle, { method: "POST", path, query: {}, authorization: `Bearer ${credential.raw}`, idempotencyKey: operation, body });
  const uploaded = await call("photos/upload", { moveId: f.moveId, fileBase64: Buffer.from(png).toString("base64"), mimeType: "image/png" }, "rest-one");
  expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(201);
  expect((await f.t.run(ctx => ctx.db.get(f.settings)))?.storageRevision).toBe(9);
  const used = [...storage.objects.values()].reduce((sum, object) => sum + object.bytes.byteLength, 0);
  expect(storage.objects.size).toBe(5); expect((await f.summary()).usedBytes).toBe(used);
  await f.t.run(ctx => ctx.db.patch(f.settings, { planStoredBytes: { free: used + png.byteLength, pro: used + png.byteLength } }));
  const count = storage.objects.size;
  const blocked = await call("uploads/batch", { moveId: f.moveId, images: [1, 2].map(() => ({ fileBase64: Buffer.from(png).toString("base64"), mimeType: "image/png" })) }, "rest-batch");
  expect(blocked.status).toBe(413); expect(blocked.body).toMatchObject({ error: { code: "USAGE_LIMIT_REACHED", requested: png.byteLength * 2, remaining: png.byteLength } });
  expect(storage.objects.size).toBe(count);
  const replay = await call("photos/upload", { moveId: f.moveId, fileBase64: Buffer.from(png).toString("base64"), mimeType: "image/png" }, "rest-one");
  expect(replay.body).toMatchObject({ data: { photoId: (uploaded.body as { data: { photoId: string } }).data.photoId, storage: { capBytes: used + png.byteLength } } }); expect(replay.status).toBe(uploaded.status); expect(storage.objects.size).toBe(count);
});

it("only refusal results bypass idempotency; a normal record with the same code remains cached", async () => {
  const f = await fixture(); const key = await f.key();
  const base = { householdId: f.householdId, apiKeyId: key.id, requestHash: "synthetic-request", status: 201 };
  await f.t.mutation(internal.restApi.storeIdempotency, { ...base, idempotencyKey: "normal", response: { data: { code: "FILE_TOO_LARGE" } } });
  await f.t.mutation(internal.restApi.storeIdempotency, { ...base, idempotencyKey: "refusal", response: { data: { results: [{ ok: false, code: "FILE_TOO_LARGE", error: "Synthetic file refusal" }] } } });
  expect((await f.t.run(ctx => ctx.db.query("apiIdempotencyKeys").collect())).map(row => row.idempotencyKey)).toEqual(["normal"]);
});

it("old batch calls remain supported off, and enforcement requires a caller operation id before bytes move", async () => {
  const f = await fixture({ mode: "off" }); const key = await f.key(); const body = { moveId: f.moveId, images: [{ fileBase64: Buffer.from(png).toString("base64"), mimeType: "image/png" }] };
  const call = () => f.t.action(internal.restApiActions.handle, { method: "POST", path: "uploads/batch", authorization: `Bearer ${key.raw}`, query: {}, body });
  expect(await call()).toMatchObject({ status: 200, body: { data: { uploadedCount: 1 } } });
  const count = storage.puts.length;
  await f.admin.mutation(api.usageLimits.adminSetLimits, { limits: {}, enforcement: "on", reason: "Synthetic enabled" });
  expect(await call()).toMatchObject({ status: 400, body: { error: { code: "OPERATION_ID_REQUIRED" } } }); expect(storage.puts).toHaveLength(count);
});

it("a completed operation replays through REST before changed file caps or a remote fetch", async () => {
  const f = await fixture(); const key = await f.key(); const args = { method: "POST" as const, path: "photos/upload", authorization: `Bearer ${key.raw}`, query: {}, body: { moveId: f.moveId, operationId: "operation-only", fileBase64: Buffer.from(png).toString("base64"), mimeType: "image/png" } };
  const first = await f.t.action(internal.restApiActions.handle, args); expect(first.status).toBe(201); const count = storage.puts.length;
  await f.t.run(ctx => ctx.db.patch(f.settings, { maxFileBytes: { image: 1 }, planStoredBytes: { free: 0, pro: 0 } }));
  const replay = await f.t.action(internal.restApiActions.handle, { ...args, body: { moveId: f.moveId, operationId: "operation-only", sourceUrl: "https://synthetic.invalid/must-not-fetch" } });
  expect(replay).toMatchObject({ status: 201, body: { data: { photoId: (first.body as { data: { photoId: string } }).data.photoId } } }); expect(storage.puts).toHaveLength(count);
});

it("a source-URL refusal survives the real REST mapper and records one activity receipt", async () => {
  const f = await fixture({ cap: 1 }); const key = await f.key();
  const result = await f.t.action(internal.restApiActions.handle, { method: "POST", path: "photos/upload", authorization: `Bearer ${key.raw}`, idempotencyKey: "source-refused", query: {}, body: { moveId: f.moveId, sourceUrl: "https://synthetic.invalid/source.png" } });
  expect(result).toMatchObject({ status: 413, body: { error: { code: "USAGE_LIMIT_REACHED", requested: png.byteLength, remaining: 1 } } }); expect(storage.puts).toEqual([]);
  const activity = await f.person.query(api.audit.listForHousehold, { householdId: f.householdId }); expect(activity.filter(row => row.action === "upload.refused")).toHaveLength(1);
  expect((await f.admin.query(api.usageLimits.adminOverview, {})).events.filter(row => row.source === "fetch")).toHaveLength(1);
});

it("an early URL batch count refusal reports uploads rather than byte counts", async () => {
  const f = await fixture(); const key = await f.key(); await f.t.run(ctx => ctx.db.patch(f.settings, { uploadsPerHour: 1 }));
  const result = await f.t.action(internal.restApiActions.handle, { method: "POST", path: "uploads/batch", authorization: `Bearer ${key.raw}`, idempotencyKey: "url-count", query: {}, body: { moveId: f.moveId, images: [{ sourceUrl: "https://synthetic.invalid/a.png" }, { sourceUrl: "https://synthetic.invalid/b.png" }] } });
  expect(result).toMatchObject({ status: 413, body: { error: { code: "USAGE_LIMIT_REACHED", limit: "uploadsPerHour", unit: "uploads", used: 0, requested: 2, cap: 1, remaining: 1 } } }); expect(storage.puts).toEqual([]);
});

it("a failed original transfer reports failure, frees its slot and retries the same operation instead of caching the error", async () => {
  const f = await fixture(); const key = await f.key();
  const args = { method: "POST" as const, path: "photos/upload", authorization: `Bearer ${key.raw}`, idempotencyKey: "transfer-retry", query: {}, body: { moveId: f.moveId, fileBase64: Buffer.from(png).toString("base64"), mimeType: "image/png" } };
  storage.failPut = true; const failed = await f.t.action(internal.restApiActions.handle, args); expect(failed).toMatchObject({ status: 400, body: { error: { code: "photo_upload_failed" } } });
  expect(await f.t.run(ctx => ctx.db.query("photoUploadSessions").first())).toMatchObject({ status: "failed", failureCode: "UPLOAD_TRANSFER_FAILED" });
  expect(await f.t.run(ctx => ctx.db.query("usageCounters").first())).toMatchObject({ inFlight: 0, reservedBytes: 0 });
  storage.failPut = false; expect((await f.t.action(internal.restApiActions.handle, args)).status).toBe(201);
});

it("R3 early URL batch refusal explicitly reports unknown total rather than a sized prefix", async () => {
  const f = await fixture({ cap: png.byteLength + 1 }); const key = await f.key();
  const result = await f.t.action(internal.restApiActions.handle, { method: "POST", path: "uploads/batch", authorization: `Bearer ${key.raw}`, idempotencyKey: "unknown-total", query: {}, body: { moveId: f.moveId, images: [1, 2, 3].map(i => ({ sourceUrl: `https://synthetic.invalid/${i}.png` })) } });
  expect(result).toMatchObject({ status: 413, body: { error: { code: "USAGE_LIMIT_REACHED", requested: png.byteLength * 2, batchTotalUnknown: true, remaining: png.byteLength + 1, message: expect.stringContaining("full batch total is unknown") } } });
  expect(toolErrorResult({ payload: result.body }).content[0].text).toContain("full batch total is unknown");
  expect(storage.puts).toEqual([]); expect(await f.t.run(ctx => ctx.db.query("usageCounters").first())).toMatchObject({ reservedBytes: 0, inFlight: 0 });
});

it.each([false, true])("R3 real batch validation respects continueOnError=%s", async continueOnError => {
  const f = await fixture(); const key = await f.key();
  const response = await f.t.action(internal.restApiActions.handle, { method: "POST", path: "uploads/batch", authorization: `Bearer ${key.raw}`, idempotencyKey: `stop-${continueOnError}`, query: {}, body: { moveId: f.moveId, continueOnError, images: [{ fileBase64: "YmFk", mimeType: "image/png" }, { fileBase64: Buffer.from(png).toString("base64"), mimeType: "image/png" }] } });
  if (continueOnError) expect(response).toMatchObject({ status: 200, body: { data: { uploadedCount: 1, failedCount: 1 } } });
  else { expect(response).toMatchObject({ status: 400, body: { partialResults: [{ index: 0, ok: false }] } }); expect(storage.puts).toEqual([]); }
  expect(await f.t.run(ctx => ctx.db.query("usageCounters").first())).not.toMatchObject({ inFlight: 1 });
});

it("R3 application failure stops later writes and releases unused batch slots", async () => {
  const f = await fixture(); const key = await f.key(); storage.failPut = true;
  const response = await f.t.action(internal.restApiActions.handle, { method: "POST", path: "uploads/batch", authorization: `Bearer ${key.raw}`, idempotencyKey: "stop-put", query: {}, body: { moveId: f.moveId, continueOnError: false, images: [1, 2].map(() => ({ fileBase64: Buffer.from(png).toString("base64"), mimeType: "image/png" })) } });
  expect(response).toMatchObject({ status: 400, body: { partialResults: [{ index: 0, ok: false }] } });
  expect(await f.t.run(ctx => ctx.db.query("usageCounters").first())).toMatchObject({ inFlight: 0, reservedBytes: 0 }); expect(storage.puts).toEqual([]);
});

it("R3 the REST batch door exposes a cleaned target conflict per item and keeps only receipted reservations", async () => {
  const f = await fixture(); const key = await f.key();
  const id = await f.t.mutation(internal.photos.createUploadSession, { ...f.sessionArgs("rest-cleaned"), room: "A", apiActor: { apiKeyId: String(key.id), createdByUserId: f.owner } });
  await f.t.mutation(internal.photos.markUploadSessionFailed, { householdId: f.householdId, moveId: f.moveId, uploadSessionId: id, apiActor: { apiKeyId: String(key.id), createdByUserId: f.owner } });
  vi.setSystemTime(Date.now() + 25 * 3600000); await deleteSessionApproved(f, { sessionId: id, dryRun: false });
  const response = await f.t.action(internal.restApiActions.handle, { method: "POST", path: "uploads/batch", authorization: `Bearer ${key.raw}`, idempotencyKey: "mixed-cleaned-rest", query: {}, body: { moveId: f.moveId, continueOnError: true, images: [{ fileBase64: Buffer.from(png).toString("base64"), mimeType: "image/png", room: "A", idempotencyKey: "rest-fresh" }, { fileBase64: Buffer.from(png).toString("base64"), mimeType: "image/png", room: "B", idempotencyKey: "rest-cleaned" }] } });
  expect(response).toMatchObject({ status: 200, body: { data: { uploadedCount: 1, failedCount: 1, results: [{ index: 0, ok: true }, { index: 1, ok: false, code: "OPERATION_CONFLICT" }] } } });
  expect(await f.t.run(ctx => ctx.db.query("usageCounters").first())).toMatchObject({ inFlight: 0, reservedBytes: 0 });
});

it.each([false, true])("R4 URL target refusal releases unused fetch holds, continueOnError=%s", async continueOnError => {
  const f = await fixture(); const key = await f.key(); const missingItem = await f.person.mutation(api.items.create, { householdId: f.householdId, moveId: f.moveId, name: "Synthetic gone" }); storage.onSourceRead = async url => { if (url.endsWith("second.png")) await f.t.run(ctx => ctx.db.delete(missingItem)); };
  const response = await f.t.action(internal.restApiActions.handle, { method: "POST", path: "uploads/batch", authorization: `Bearer ${key.raw}`, idempotencyKey: `url-target-${continueOnError}`, query: {}, body: { moveId: f.moveId, continueOnError, images: [{ sourceUrl: "https://synthetic.invalid/first.png", itemId: missingItem }, { sourceUrl: "https://synthetic.invalid/second.png" }] } });
  if (continueOnError) expect(response).toMatchObject({ status: 200, body: { data: { uploadedCount: 1, failedCount: 1 } } });
  else { expect(response).toMatchObject({ status: 400, body: { partialResults: [{ index: 0, ok: false }] } }); expect(storage.puts).toEqual([]); }
  expect(await f.t.run(ctx => ctx.db.query("usageCounters").first())).toMatchObject({ inFlight: 0, reservedBytes: 0 });
  expect(await f.t.run(ctx => ctx.db.query("uploadReservations").withIndex("by_owner_status", q => q.eq("ownerId", f.owner).eq("status", "reserved")).collect())).toEqual([]);
});

it("R4 a refused URL retry does not release an earlier call's still-live fetch hold", async () => {
  const f = await fixture(); const key = await f.key(); const itemId = await f.person.mutation(api.items.create, { householdId: f.householdId, moveId: f.moveId, name: "Synthetic gone" }); await f.t.run(ctx => ctx.db.delete(itemId));
  const held = await f.t.mutation(internal.usageLimits.reserveFetch, { householdId: f.householdId, key: `${f.moveId}:${f.owner}:prior-held-upload`, bytes: png.byteLength, unknownLength: false });
  expect(held.created).toBe(true);
  const response = await f.t.action(internal.restApiActions.handle, { method: "POST", path: "uploads/batch", authorization: `Bearer ${key.raw}`, idempotencyKey: "prior-held-batch", query: {}, body: { moveId: f.moveId, continueOnError: false, images: [{ sourceUrl: "https://synthetic.invalid/held.png", itemId, idempotencyKey: "prior-held-upload" }] } });
  expect(response).toMatchObject({ status: 400 });
  expect(await f.t.run(ctx => ctx.db.get(held.reservationId!))).toMatchObject({ status: "reserved", bytes: png.byteLength });
  expect(await f.t.run(ctx => ctx.db.query("usageCounters").first())).toMatchObject({ inFlight: 1, reservedBytes: png.byteLength }); expect(storage.puts).toEqual([]);
});

it("R4 stop-on-error does not read a later URL after the first target refusal", async () => {
  const f = await fixture(); const key = await f.key(); const itemId = await f.person.mutation(api.items.create, { householdId: f.householdId, moveId: f.moveId, name: "Synthetic gone" }); await f.t.run(ctx => ctx.db.delete(itemId));
  const response = await f.t.action(internal.restApiActions.handle, { method: "POST", path: "uploads/batch", authorization: `Bearer ${key.raw}`, idempotencyKey: "stop-before-next-source", query: {}, body: { moveId: f.moveId, continueOnError: false, images: [{ sourceUrl: "https://synthetic.invalid/first.png", itemId }, { sourceUrl: "https://synthetic.invalid/second.png" }] } });
  expect(response).toMatchObject({ status: 400, body: { partialResults: [{ index: 0, ok: false }] } });
  expect(storage.sourceReads).toEqual(["https://synthetic.invalid/first.png"]); expect(storage.puts).toEqual([]);
  expect(await f.t.run(ctx => ctx.db.query("usageCounters").first())).toMatchObject({ reservedBytes: 0, inFlight: 0 });
});
