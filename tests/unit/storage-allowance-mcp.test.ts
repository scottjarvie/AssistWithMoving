import { storage, png, fixture } from "./storage-allowance-fixture";
import { expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { mcpLimitText } from "../../convex/lib/usageLimits/core";
import { toolErrorResult } from "../../mcp-server/assistwithmoving-api.mjs";

it("the AI receives shared text first, structured refusal data, and keeps using the same credential", async () => {
  const refusal = { code: "USAGE_LIMIT_REACHED" as const, limit: "storedBytesPerUser" as const, unit: "bytes" as const, used: 100, cap: 100, requested: 1, remaining: 0, resetsAt: null, retryable: true as const, nothingSaved: true as const, message: "Person sentence" };
  const result = toolErrorResult(Object.assign(new Error("Person sentence"), { payload: { error: refusal } }));
  expect(result.isError).toBe(true); expect(result.structuredContent).toEqual(refusal); expect(result.content[0].text).toBe(mcpLimitText(refusal));
  const f = await fixture({ cap: 1 }); const key = await f.key();
  const request = (path: string, body?: unknown) => f.t.action(internal.restApiActions.handle, { method: "POST", path, authorization: `Bearer ${key.raw}`, query: {}, idempotencyKey: "same-operation", body });
  const rejected = await request("uploads/init", { moveId: f.moveId, mimeType: "image/png", sizeBytes: png.byteLength });
  expect(rejected.status, JSON.stringify(rejected.body)).toBe(413);
  expect(rejected.body).toMatchObject({ error: { code: "USAGE_LIMIT_REACHED" } });
  expect(await f.t.run(ctx => ctx.db.query("apiIdempotencyKeys").collect())).toEqual([]);
  await f.t.run(ctx => ctx.db.patch(f.settings, { planStoredBytes: { free: 10000, pro: 10000 } }));
  expect((await request("uploads/init", { moveId: f.moveId, mimeType: "image/png", sizeBytes: png.byteLength })).status).toBe(201);
  expect((await f.t.run(ctx => ctx.db.get(key.id)))?.status).toBe("active");
});

it("legacy OAuth returns the family error, then stores originals and all copies through the same connection", async () => {
  const f = await fixture({ cap: 1 });
  await f.t.mutation(internal.aiGrants.touchLegacyConnection, { subject: "synthetic-owner", clientId: "synthetic-ai" });
  while (!(await f.t.run(ctx => ctx.db.query("aiAccessOwners").withIndex("by_owner", q => q.eq("ownerUserId", f.owner)).unique()))?.bootstrapped) await f.t.mutation(internal.aiGrants.continueBootstrap, { ownerUserId: f.owner });
  const caller = { subject: "synthetic-owner", claims: { client_id: "synthetic-ai" } };
  const args = { caller, householdId: f.householdId, moveId: f.moveId, operationId: "legacy-image", images: [{ base64: Buffer.from(png).toString("base64"), mimeType: "image/png" }] };
  const blocked = await f.t.action(internal.mcpToolsImages.addImages, args);
  expect(blocked.isError).toBe(true); expect(blocked.structuredContent).toMatchObject({ code: "USAGE_LIMIT_REACHED" });
  expect(blocked.content?.[0].text).toBe(mcpLimitText(blocked.structuredContent as Parameters<typeof mcpLimitText>[0]));
  expect((await f.person.query(api.aiGrants.listActivity, {})).activity.some(row => row.type === "refused" && row.refusalCode === "USAGE_LIMIT_REACHED")).toBe(true);
  expect(storage.puts).toHaveLength(0);
  await f.t.run(ctx => ctx.db.patch(f.settings, { planStoredBytes: { free: 10000, pro: 10000 } }));
  const accepted = await f.t.action(internal.mcpToolsImages.addImages, args);
  expect(accepted.results[0], JSON.stringify(accepted)).toMatchObject({ ok: true });
  expect((await f.t.run(ctx => ctx.db.get(f.settings)))?.storageRevision).toBe(9);
  expect(storage.objects.size).toBe(5);
  expect(accepted.storage?.usedBytes).toBe([...storage.objects.values()].reduce((sum, object) => sum + object.bytes.byteLength, 0));
});

it.each(["key", "oauth"] as const)("refuses a private %s upload if its connection pauses before the photo commit", async kind => {
  const f = await fixture();
  const key = kind === "key" ? await f.key() : undefined;
  if (!key) await f.t.mutation(internal.aiGrants.touchLegacyConnection, { subject: "synthetic-owner", clientId: "synthetic-ai" });
  const reduceDuringStorageCheck = async () => {
    storage.onHead = null;
    const connection = await f.t.run(ctx => ctx.db.query("aiAccessConnections").first());
    const reduction = { opId: "pause-upload", expectedVersion: connection!.policy!.revision, action: "pause" };
    if (key) await f.t.mutation(internal.apiKeys.reduceCallingKey, { ...reduction, apiKeyId: key.id });
    else await f.t.mutation(internal.aiGrants.reduceLegacyConnection, { ...reduction, caller: { subject: "synthetic-owner", claims: { client_id: "synthetic-ai" } } });
  };
  while (!(await f.t.run(ctx => ctx.db.query("aiAccessOwners").first()))?.bootstrapped) await f.t.mutation(internal.aiGrants.continueBootstrap, { ownerUserId: f.owner });
  storage.onHead = reduceDuringStorageCheck;
  const operationId = "pause-before-commit";
  const base64 = Buffer.from(png).toString("base64");
  if (key) {
    const result = await f.t.action(internal.restApiActions.handle, { method: "POST", path: "photos/upload", query: {}, authorization: `Bearer ${key.raw}`, idempotencyKey: operationId, body: { moveId: f.moveId, fileBase64: base64, mimeType: "image/png" } });
    expect(result.status).toBeGreaterThanOrEqual(400);
  } else {
    const result = await f.t.action(internal.mcpToolsImages.addImages, { caller: { subject: "synthetic-owner", claims: { client_id: "synthetic-ai" } }, householdId: f.householdId, moveId: f.moveId, operationId, images: [{ base64, mimeType: "image/png" }] });
    expect(result.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("no longer available") });
  }
  expect((await f.t.run(ctx => ctx.db.query("aiAccessConnections").first()))?.policy?.pausedAt).toBeDefined();
  expect(await f.t.run(ctx => ctx.db.query("itemPhotos").collect())).toHaveLength(0);
});

it("a bad OAuth batch item stays per-item while another valid item succeeds", async () => {
  const f = await fixture();
  await f.t.mutation(internal.aiGrants.touchLegacyConnection, { subject: "synthetic-owner", clientId: "synthetic-ai" });
  while (!(await f.t.run(ctx => ctx.db.query("aiAccessOwners").withIndex("by_owner", q => q.eq("ownerUserId", f.owner)).unique()))?.bootstrapped) await f.t.mutation(internal.aiGrants.continueBootstrap, { ownerUserId: f.owner });
  const result = await f.t.action(internal.mcpToolsImages.addImages, { caller: { subject: "synthetic-owner", claims: { client_id: "synthetic-ai" } }, householdId: f.householdId, moveId: f.moveId, operationId: "mixed", images: [{ base64: "YmFk", mimeType: "image/png" }, { base64: Buffer.from(png).toString("base64"), mimeType: "image/png" }] });
  expect(result.results[0]).toMatchObject({ ok: false }); expect(result.results[1]).toMatchObject({ ok: true });
  expect(result.isError).not.toBe(true);
});

it("the real hosted MCP route preserves a refusal through the real REST mapper and keeps the same key usable", async () => {
  const f = await fixture({ cap: 1 }); const credential = await f.key();
  vi.stubEnv("CONVEX_HTTP_ACTIONS_URL", "https://synthetic-backend.invalid");
  const { POST } = await import("../../src/app/api/mcp/route");
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    expect(url.hostname).toBe("synthetic-backend.invalid");
    const headers = new Headers(init?.headers);
    const response = await f.t.action(internal.restApiActions.handle, { method: (init?.method ?? "GET") as "GET" | "POST", path: url.pathname.replace(/^\/api\/v1\//, ""), query: Object.fromEntries(url.searchParams), authorization: headers.get("authorization") ?? undefined, idempotencyKey: headers.get("idempotency-key") ?? undefined, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json(response.body, { status: response.status });
  });
  const call = async (name: string, args: unknown) => {
    const response = await POST(new Request("https://synthetic-web.invalid/api/mcp", { method: "POST", headers: { authorization: `Bearer ${credential.raw}`, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-11-25" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }));
    const text = await response.text(); return JSON.parse(text.startsWith("event:") || text.startsWith("data:") ? text.split("\n").filter(line => line.startsWith("data:")).at(-1)!.slice(5).trim() : text).result;
  };
  const refusal = await call("start_photo_upload", { moveId: f.moveId, mimeType: "image/png", sizeBytes: png.byteLength, operationId: "hosted-refusal" });
  expect(refusal.isError).toBe(true); expect(refusal.structuredContent).toMatchObject({ code: "USAGE_LIMIT_REACHED", requested: png.byteLength });
  expect(refusal.content[0].text).toBe(mcpLimitText(refusal.structuredContent));
  expect(JSON.stringify(refusal)).not.toMatch(/INTERNAL_ERROR|Server Error/);
  expect((await call("get_api_context", {})).isError).not.toBe(true);
  const activity = await f.person.query(api.audit.listForHousehold, { householdId: f.householdId });
  expect(activity.some(row => row.action === "upload.refused" && row.actorType === "agent")).toBe(true);
});

it.each(["application/json", "text/event-stream"])("the persisted gateway envelope preserves the OAuth native refusal as %s", async contentType => {
  const f = await fixture({ cap: 1 });
  await f.t.mutation(internal.aiGrants.touchLegacyConnection, { subject: "synthetic-owner", clientId: "synthetic-ai" });
  while (!(await f.t.run(ctx => ctx.db.query("aiAccessOwners").withIndex("by_owner", q => q.eq("ownerUserId", f.owner)).unique()))?.bootstrapped) await f.t.mutation(internal.aiGrants.continueBootstrap, { ownerUserId: f.owner });
  const { McpGateway } = await import("convex-mcp-gateway"), { components } = await import("../../convex/_generated/api"), { legacyUploadResponse } = await import("../../convex/lib/legacyUploadResponse");
  const gateway = new McpGateway(components.mcpGateway);
  const args = { householdId: f.householdId, moveId: f.moveId, operationId: "gateway-refusal", images: [{ base64: Buffer.from(png).toString("base64"), mimeType: "image/png" }] };
  const caller = { subject: "synthetic-owner", claims: { client_id: "synthetic-ai" } };
  // The external component's transport is stubbed. Its dispatch crosses our
  // own hop through the real action and real refusal mapper above.
  let componentQueries = 0;
  const ctx = { runQuery: async () => ++componentQueries === 1 ? { identitySubject: caller.subject, expiresAt: Date.now() + 100000 } : { name: "add_images", kind: "action", identityArg: "caller" }, runMutation: async () => undefined, runAction: async () => ({ ok: true, data: await f.t.action(internal.mcpToolsImages.addImages, { ...args, caller }) }) };
  const request = new Request("https://synthetic-web.invalid/mcp/legacy", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer synthetic-only", accept: "application/json, text/event-stream", "mcp-session-id": "synthetic-session", "mcp-protocol-version": "2025-06-18" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "add_images", arguments: args } }) });
  const raw = await gateway.handleMcpRequest(ctx as never, request, { requireAuth: true, authorize: async () => ({ allowed: true }), resolveIdentity: async () => caller });
  const envelope = await raw.json(); expect(envelope.result, JSON.stringify(envelope)).toBeDefined(); expect(envelope.result.isError).toBe(false); // Upstream package's exact successful-data envelope.
  const body = contentType === "text/event-stream" ? `event: message\ndata: ${JSON.stringify(envelope)}\n\n` : JSON.stringify(envelope);
  const response = await legacyUploadResponse(new Response(body, { headers: { "content-type": contentType } }));
  const text = await response.text(); const native = JSON.parse(contentType === "text/event-stream" ? text.split("\n").find(line => line.startsWith("data:"))!.slice(5) : text).result;
  expect(native.isError).toBe(true); expect(native.structuredContent.code).toBe("USAGE_LIMIT_REACHED"); expect(native.content[0].text).toBe(mcpLimitText(native.structuredContent));
});

it("AI file-cap transport text retains exact counts even when decimal formatting rounds both values alike", async () => {
  const { checkFileSize } = await import("../../convex/lib/usageLimits/core");
  const refusal = checkFileSize("image", 104857601, 104857600)!;
  const result = toolErrorResult({ payload: { error: refusal } });
  expect(result.structuredContent).toEqual(refusal); expect(result.content[0].text).toContain("104857601 bytes"); expect(result.content[0].text).toContain("104857600 bytes");
});

it("repeat attachment of the same stored photo changes no bytes", async () => {
  const f = await fixture(); const { done } = await f.upload(); const itemId = await f.person.mutation(api.items.create, { householdId: f.householdId, moveId: f.moveId, name: "Synthetic replay target" });
  await f.t.mutation(internal.aiGrants.touchLegacyConnection, { subject: "synthetic-owner", clientId: "synthetic-ai" }); while (!(await f.t.run(ctx => ctx.db.query("aiAccessOwners").withIndex("by_owner", q => q.eq("ownerUserId", f.owner)).unique()))?.bootstrapped) await f.t.mutation(internal.aiGrants.continueBootstrap, { ownerUserId: f.owner });
  const args = { householdId: f.householdId, moveId: f.moveId, caller: { subject: "synthetic-owner", claims: { client_id: "synthetic-ai" } }, photoIds: [done.photoId as import("../../convex/_generated/dataModel").Id<"itemPhotos">], attachTo: { itemId } };
  const before = (await f.summary()).usedBytes; await f.t.mutation(internal.mcpToolsImages.attachPhotos, args); await f.t.mutation(internal.mcpToolsImages.attachPhotos, args); expect((await f.summary()).usedBytes).toBe(before);
});

it("serves REST upload and display capabilities on the product origin", async () => {
  const { assertNoProviderAddress } = await import("../../convex/lib/media/upload-contract");
  const f = await fixture();
  const key = await f.key();
  const authorization = `Bearer ${key.raw}`;
  const path = `moves/${f.moveId}/photos/upload-init`;
  const request = (body: unknown) => f.t.action(internal.restApiActions.handle, {
    method: "POST", path, query: {}, authorization, idempotencyKey: "rest-relay", body,
  });
  const input = { mimeType: "image/png", sizeBytes: png.length, operationId: "rest-relay" };
  const init = await request(input);
  expect(init.status, JSON.stringify(init.body)).toBe(201);
  const data = (init.body as { data: { uploadUrl: string; uploadSessionId: string } }).data;
  expect(() => assertNoProviderAddress(JSON.stringify(init.body), ["synthetic-put.invalid"])).not.toThrow();
  // A response written before the relay rollout must never reach the caller.
  await f.t.run(async ctx => {
    const previous = await ctx.db.query("apiIdempotencyKeys").withIndex("by_api_key_key",
      q => q.eq("apiKeyId", key.id).eq("idempotencyKey", "rest-relay")).unique();
    await ctx.db.patch(previous!._id, {
      response: { data: { ...data, uploadUrl: "https://bucket.backblazeb2.com/object?X-Amz-Signature=old" } },
    });
  });
  const replay = await request(input);
  expect(replay.status, JSON.stringify(replay.body)).toBe(201);
  expect(replay.body).toMatchObject({ data: { uploadSessionId: data.uploadSessionId } });
  expect(() => assertNoProviderAddress(JSON.stringify(replay.body))).not.toThrow();
  const putUrl = new URL(data.uploadUrl);
  expect(putUrl.origin + putUrl.pathname).toBe("https://movingmanifest.com/api/ai-upload");
  const transferred = await f.t.fetch(`/ai-upload${putUrl.search}`, { method: "PUT", body: Buffer.from(png) });
  expect(transferred.status, await transferred.text()).toBe(200);

  const finished = await f.t.action(internal.restApiActions.handle, {
    method: "POST", path: "photos/finalize", query: {}, authorization,
    body: { moveId: f.moveId, uploadSessionId: data.uploadSessionId, width: 2, height: 2, operationId: "rest-relay" },
  });
  expect(finished.status, JSON.stringify(finished.body)).toBe(201);
  const { photoId } = (finished.body as { data: { photoId: string } }).data;
  const display = await f.t.action(internal.restApiActions.handle, {
    method: "GET", path: `moves/${f.moveId}/photos/${photoId}/display-url`,
    query: { variant: "thumb" }, authorization,
  });
  expect(display.status, JSON.stringify(display.body)).toBe(200);
  expect(() => assertNoProviderAddress(JSON.stringify(display.body), ["synthetic-put.invalid"])).not.toThrow();
  const displayData = (display.body as { data: { url: string; expiresAt: number } }).data;
  const displayUrl = new URL(displayData.url);
  expect(displayUrl.origin + displayUrl.pathname).toBe("https://movingmanifest.com/api/media/display");

  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    expect(new URL(url).hostname).toBe("synthetic-put.invalid");
    expect(options.redirect).toBe("error");
    const object = storage.objects.get(decodeURIComponent(new URL(url).pathname.slice(1)))!;
    return new Response(Buffer.from(object.bytes), { headers: { "Content-Type": object.mime } });
  });
  const preview = await f.t.fetch(`/media/display${displayUrl.search}`);
  expect(preview.status).toBe(200);
  expect(preview.headers.get("Location")).toBeNull();
  expect(preview.headers.get("Content-Type")).toBe("image/webp");
  expect((await preview.arrayBuffer()).byteLength).toBeGreaterThan(0);

  vi.setSystemTime(displayData.expiresAt + 1000);
  expect((await f.t.fetch(`/media/display${displayUrl.search}`)).status).toBe(404);
});
