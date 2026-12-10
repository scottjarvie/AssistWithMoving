import { usesServerEvidenceDimensions } from "./lib/mediaStorage";
import { audioResponse } from "./lib/audioResponse";
import { legacyUploadResponse } from "./lib/legacyUploadResponse";
import {
  bodyRecord,
  bytesToArrayBuffer,
  hasBearer,
  imageDimensions,
  parseDirectImageUploadRequest,
  sha256Hex,
  stringRecord,
  stringValue,
  type ParsedDirectImageUpload,
} from "./lib/directImageUpload";
import { internal as generatedInternal } from "./_generated/api";
import { movingToolListResponse, movingToolRequest, normalizeMovingToolCall } from "../shared/moving-mcp-tool-names.mjs";
import { movingConnectorInstructions, type ConnectorState } from "./lib/mcpConnector/instructions";
import { anyApi, httpRouter } from "convex/server";
import type { FunctionReference } from "convex/server";

import { httpAction, type ActionCtx } from "./_generated/server";
import {
  ClerkWebhookPayloadError,
  normalizeClerkOrganization,
  normalizeClerkOrganizationFromMembership,
  normalizeClerkOrganizationMembership,
  normalizeClerkPublicUserFromMembership,
  normalizeClerkUser,
  verifyClerkWebhookRequest,
} from "./lib/clerk";
import {
  parseRestApiBody,
  RestApiBodyParseError,
} from "./lib/restUploadBody";
import {
  McpGateway,
  type McpAuthorizerHandler,
  type McpIdentityResolver,
} from "convex-mcp-gateway";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { components } from "./_generated/api";
import { tools as mcpTools } from "./mcp";
import { registerMcpRoutes } from "./httpRoutes/mcp";
import {
  UNIDENTIFIED_LEGACY_CLIENT,
  decideLegacyGatewayAccess,
  type LegacyGrantBlock,
} from "./lib/mcpLegacyGrantGate";
import { oauthClientIdFromClaims, resolveClientIdentity } from "./lib/mcpClientIdentity";
import type { GrantDecisionInput } from "./lib/aiGrants";
import { roomGrantClaim } from "./lib/mcpGrantAccess";
type LegacyGrantDecisionRow = GrantDecisionInput & { grantId?: string };

const http = httpRouter();
for (const method of ["PUT", "POST"] as const) {
  http.route({ path: "/ai-upload", method, handler: httpAction(async (ctx, request) => {
    const { handleAiMediaRelay } = await import("./aiMediaRelay");
    return handleAiMediaRelay(ctx, request);
  }) });
}
http.route({ path: "/media/display", method: "GET", handler: httpAction(async (_ctx, request) => {
  const headers = new Headers({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
  try {
    const { readMediaCapability } = await import("./lib/aiMediaCapability");
    const token = new URL(request.url).searchParams.get("token") ?? "";
    const { source } = await readMediaCapability("display", token);
    if (typeof source !== "string") return new Response(null, { status: 404, headers });
    const response = await fetch(source, { redirect: "error", signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return new Response(null, { status: 404, headers });
    const type = response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
    if (type !== "image/webp" && type !== "image/jpeg" && type !== "image/png" && type !== "image/avif") {
      return new Response(null, { status: 415, headers });
    }
    headers.set("Content-Type", type);
    return new Response(response.body, { headers });
  } catch {
    return new Response(null, { status: 404, headers });
  }
}) });
http.route({ path: "/walkthrough-stage", method: "GET", handler: httpAction(async (ctx, request) => {
  const { handleWalkthroughStageFetch } = await import("./walkthroughRelay");
  return handleWalkthroughStageFetch(ctx, request);
}) });
http.route({ path: "/audio/playback", method: "GET", handler: httpAction(async (ctx, request) => {
  const token = new URL(request.url).searchParams.get("token");
  if (!token) return new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  try {
    const source = await ctx.runAction(generatedInternal.photos.audioStorageUrl, { token });
    return await audioResponse(request, source.length, source.mimeType, range => fetch(source.url, { headers: range ? { Range: range } : {}, cache: "no-store" }));
  } catch { return new Response(null, { status: 403, headers: { "Cache-Control": "private, no-store" } }); }
}) });

const internalMutations = anyApi as unknown as {
  audit: {
    record: FunctionReference<
      "mutation",
      "internal",
      {
        actorType: "system";
        category: "auth";
        action: string;
        objectTable?: string;
        objectId?: string;
        metadata?: Record<string, unknown>;
      },
      unknown
    >;
  };
  clerkUsers: {
    upsertFromWebhook: FunctionReference<
      "mutation",
      "internal",
      // Membership events carry no verification data, so they leave the verified-email ledger alone.
      Omit<ReturnType<typeof normalizeClerkUser>, "verifiedEmails"> & { verifiedEmails?: string[] }
    >;
    disableFromWebhook: FunctionReference<
      "mutation",
      "internal",
      { clerkUserId: string }
    >;
    upsertOrganizationFromWebhook: FunctionReference<
      "mutation",
      "internal",
      ReturnType<typeof normalizeClerkOrganization>
    >;
    disableOrganizationFromWebhook: FunctionReference<
      "mutation",
      "internal",
      { clerkOrganizationId: string }
    >;
    upsertOrganizationMembershipFromWebhook: FunctionReference<
      "mutation",
      "internal",
      ReturnType<typeof normalizeClerkOrganizationMembership>
    >;
    disableOrganizationMembershipFromWebhook: FunctionReference<
      "mutation",
      "internal",
      { clerkOrganizationMembershipId: string }
    >;
  };
  aiGrants: {
    touchLegacyConnection: FunctionReference<
      "mutation",
      "internal",
      { subject: string; clientId: string; clientName?: string },
      { grants: LegacyGrantDecisionRow[]; block?: LegacyGrantBlock }
    >;
    noteGrantUse: FunctionReference<
      "mutation",
      "internal",
      {
        subject: string;
        toolName: string;
        scope: string;
        clientId: string;
        clientName?: string;
      },
      unknown
    >;
    noteGrantRefusal: FunctionReference<
      "mutation",
      "internal",
      {
        subject: string;
        toolName: string;
        refusalCode: string;
        scope?: string;
        clientId: string;
        clientName?: string;
      },
      unknown
    >;
  };
};

const internalActions = anyApi as unknown as {
  restApiActions: {
    handle: FunctionReference<
      "action",
      "internal",
      {
        method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
        path: string;
        query: Record<string, string>;
        internalTransfer?: boolean;
        authorization?: string;
        idempotencyKey?: string;
        body?: unknown;
      },
      {
        status: number;
        body: unknown;
        headers?: Record<string, string>;
      }
    >;
  };
};

const directImageUploadHttpAction = httpAction(async (ctx, request) => {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/v1\/?/, "");
  const query = Object.fromEntries(url.searchParams.entries());
  const authorization = request.headers.get("authorization") ?? undefined;
  const idempotencyKey = request.headers.get("idempotency-key") ?? undefined;

  if (!hasBearer(authorization)) {
    return Response.json(
      {
        error: {
          code: "unauthorized",
          message: "Use a Bearer API key.",
        },
      },
      { status: 401 },
    );
  }

  let parsed: ParsedDirectImageUpload;
  try {
    parsed = await parseDirectImageUploadRequest(request, query);
  } catch (error) {
    return Response.json(
      {
        error: {
          code: "invalid_image_upload",
          message:
            error instanceof Error
              ? error.message
              : "Image upload request could not be read.",
        },
      },
      { status: 400 },
    );
  }

  if (parsed.kind === "jsonSourceUrl") {
    const response = await ctx.runAction(internalActions.restApiActions.handle, {
      method: "POST",
      path,
      query,
      authorization,
      idempotencyKey,
      body: parsed.body,
    });
    return responseFromRest(response);
  }

  const dimensions = imageDimensions(parsed.bytes, parsed.mimeType);
  if (!dimensions && !usesServerEvidenceDimensions(parsed.mimeType)) {
    return Response.json(
      {
        error: {
          code: "invalid_image_upload",
          message: "Could not read image dimensions.",
        },
      },
      { status: 400 },
    );
  }

  const originalHash =
    stringValue(parsed.body.originalHash) ?? (await sha256Hex(parsed.bytes));
  const initResponse = await ctx.runAction(internalActions.restApiActions.handle, {
    method: "POST",
    path: "uploads/init",
    internalTransfer: true,
    query: {},
    authorization,
    body: {
      moveId: parsed.body.moveId,
      itemId: parsed.body.itemId,
      boxId: parsed.body.boxId,
      spaceId: parsed.body.spaceId,
      transportResourceId: parsed.body.transportResourceId,
      transportZoneId: parsed.body.transportZoneId,
      room: parsed.body.room,
      mimeType: parsed.mimeType,
      sizeBytes: parsed.bytes.byteLength,
    },
  });
  if (initResponse.status < 200 || initResponse.status >= 300) {
    return responseFromRest(initResponse);
  }

  const initData = bodyRecord(bodyRecord(initResponse.body).data);
  const uploadUrl = stringValue(initData.uploadUrl);
  const uploadHeaders = bodyRecord(initData.headers);
  const uploadSessionId = stringValue(initData.uploadSessionId);
  if (!uploadUrl || !uploadSessionId) {
    return Response.json(
      {
        error: {
          code: "photo_upload_failed",
          message: "Upload session response was incomplete.",
        },
      },
      { status: 502 },
    );
  }

  const uploadResponse = await fetch(uploadUrl, {
    method: "PUT",
    headers: stringRecord(uploadHeaders),
    body: bytesToArrayBuffer(parsed.bytes),
  });
  if (!uploadResponse.ok) {
    return Response.json(
      {
        error: {
          code: "photo_upload_failed",
          message: `Photo storage rejected the upload with HTTP ${uploadResponse.status}.`,
        },
      },
      { status: 502 },
    );
  }

  const finalizeResponse = await ctx.runAction(
    internalActions.restApiActions.handle,
    {
      method: "POST",
      path: "photos/finalize",
      query: {},
      authorization,
      body: {
        ...parsed.body,
        uploadSessionId,
        mimeType: parsed.mimeType,
        fileName: parsed.fileName,
        width: dimensions?.width,
        height: dimensions?.height,
        originalHash,
        source: parsed.body.source ?? "api",
      },
    },
  );

  return responseFromRest(finalizeResponse);
});

http.route({
  path: "/clerk-webhook",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const signingSecret =
      process.env.CLERK_WEBHOOK_SIGNING_SECRET ??
      process.env.CLERK_WEBHOOK_SECRET;

    if (!signingSecret) {
      await ctx.runMutation(internalMutations.audit.record, {
        actorType: "system",
        category: "auth",
        action: "clerk_webhook.signing_secret_missing",
        metadata: { endpoint: "clerk-webhook" },
      });
      return new Response("Webhook signing secret is not configured.", {
        status: 500,
      });
    }

    let event;
    try {
      event = await verifyClerkWebhookRequest(request, signingSecret);
    } catch {
      await ctx.runMutation(internalMutations.audit.record, {
        actorType: "system",
        category: "auth",
        action: "clerk_webhook.verification_failed",
        metadata: { endpoint: "clerk-webhook" },
      });
      return new Response("Webhook verification failed.", { status: 400 });
    }

    if (event.type === "user.created" || event.type === "user.updated") {
      await ctx.runMutation(
        internalMutations.clerkUsers.upsertFromWebhook,
        normalizeClerkUser(event.data)
      );

      return Response.json({ ok: true, handled: event.type });
    }

    if (event.type === "user.deleted") {
      if (!event.data.id) {
        return new Response("Deleted user payload is missing an id.", {
          status: 400,
        });
      }

      await ctx.runMutation(internalMutations.clerkUsers.disableFromWebhook, {
        clerkUserId: event.data.id,
      });

      return Response.json({ ok: true, handled: event.type });
    }

    if (
      event.type === "organization.created" ||
      event.type === "organization.updated"
    ) {
      await ctx.runMutation(
        internalMutations.clerkUsers.upsertOrganizationFromWebhook,
        normalizeClerkOrganization(event.data)
      );

      return Response.json({ ok: true, handled: event.type });
    }

    if (event.type === "organization.deleted") {
      if (!event.data.id) {
        return new Response("Deleted organization payload is missing an id.", {
          status: 400,
        });
      }

      await ctx.runMutation(
        internalMutations.clerkUsers.disableOrganizationFromWebhook,
        {
          clerkOrganizationId: event.data.id,
        }
      );

      return Response.json({ ok: true, handled: event.type });
    }

    if (
      event.type === "organizationMembership.created" ||
      event.type === "organizationMembership.updated"
    ) {
      try {
        const organization = normalizeClerkOrganizationFromMembership(event.data);
        const publicUser = normalizeClerkPublicUserFromMembership(event.data);

        if (organization) {
          await ctx.runMutation(
            internalMutations.clerkUsers.upsertOrganizationFromWebhook,
            organization
          );
        }

        if (publicUser) {
          await ctx.runMutation(
            internalMutations.clerkUsers.upsertFromWebhook,
            publicUser
          );
        }

        await ctx.runMutation(
          internalMutations.clerkUsers.upsertOrganizationMembershipFromWebhook,
          normalizeClerkOrganizationMembership(event.data)
        );
      } catch (error) {
        if (error instanceof ClerkWebhookPayloadError) {
          return new Response(error.message, { status: 400 });
        }
        throw error;
      }

      return Response.json({ ok: true, handled: event.type });
    }

    if (event.type === "organizationMembership.deleted") {
      if (!event.data.id) {
        return new Response(
          "Deleted organization membership payload is missing an id.",
          {
            status: 400,
          }
        );
      }

      await ctx.runMutation(
        internalMutations.clerkUsers.disableOrganizationMembershipFromWebhook,
        {
          clerkOrganizationMembershipId: event.data.id,
        }
      );

      return Response.json({ ok: true, handled: event.type });
    }

    return Response.json({ ok: true, ignored: event.type });
  }),
});

for (const path of [
  "/api/v1/photos/upload",
  "/api/v1/photos/upload/",
  "/api/v1/images/upload",
  "/api/v1/images/upload/",
] as const) {
  http.route({
    path,
    method: "POST",
    handler: directImageUploadHttpAction,
  });
}

for (const method of ["GET", "POST", "PATCH", "PUT", "DELETE"] as const) {
  http.route({
    pathPrefix: "/api/v1/",
    method,
    handler: httpAction(async (ctx, request) => {
      const url = new URL(request.url);
      const path = url.pathname.replace(/^\/api\/v1\/?/, "");
      const query = Object.fromEntries(url.searchParams.entries());
      let body;
      try {
        body = await parseRestApiBody({
          request,
          method,
          path,
          query,
        });
      } catch (error) {
        if (error instanceof RestApiBodyParseError) {
          return Response.json(
            { error: { code: error.code, message: error.message } },
            { status: error.status },
          );
        }
        throw error;
      }
      const response = await ctx.runAction(internalActions.restApiActions.handle, {
        method,
        path,
        query,
        authorization: request.headers.get("authorization") ?? undefined,
        idempotencyKey: request.headers.get("idempotency-key") ?? undefined,
        body,
      });

      return responseFromRest(response);
    }),
  });
}

function responseFromRest(response: {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}) {
  const contentType = response.headers?.["Content-Type"];
  if (contentType && !contentType.includes("application/json")) {
    return new Response(String(response.body ?? ""), {
      status: response.status,
      headers: response.headers,
    });
  }

  return Response.json(response.body, {
    status: response.status,
    headers: response.headers,
  });
}

// --- Remote MCP gateway (OAuth 2.1; Clerk is the authorization server) ------
// The user's own AI agent connects here over Streamable HTTP. resolveMcpIdentity
// validates the Clerk OAuth access token and returns the user's subject, which
// drives both the authorize gate and the `caller` injected into each tool.
// See convex/mcp.ts + convex/mcpTools.ts.
//
// Convex's own ctx.auth can't validate this token: its audience is the MCP
// resource (https://movingmanifest.com/mcp/connect), not "convex". So we verify
// it ourselves. Two strategies, primary + fallback, because each fails on a
// different token shape:
//   1. JWKS verify (primary) — Clerk OAuth access tokens are RS256 JWTs. We
//      verify the signature against Clerk's JWKS + the issuer and read `sub`.
//      This is SCOPE-INDEPENDENT, which matters: Clerk's /oauth/userinfo 403s a
//      token that lacks the `openid` scope, and the OAuth flow does not always
//      request it (the resource's scopes_supported drives that). JWKS sidesteps
//      the scope problem entirely.
//   2. userinfo (fallback) — handles opaque (non-JWT) access tokens.
// We log every rejection so a future "authorized but won't connect" failure is
// diagnosable in `npx convex logs --prod` instead of silent. We intentionally
// do NOT pin `aud` (the OAuth audience is the resource, not "convex"); this
// matches the prior userinfo-only behavior's security posture. Tightening to a
// resource-pinned `aud` check is a tracked follow-up once logs confirm the
// exact audience Clerk stamps.
const mcpGatewayClient = new McpGateway(components.mcpGateway);

function clerkMcpIssuer(): string | null {
  const raw = (
    process.env.CLERK_JWT_ISSUER_DOMAIN ?? process.env.CLERK_FRONTEND_API_URL
  )?.trim();
  return raw ? raw.replace(/\/+$/, "") : null;
}

// createRemoteJWKSet memoizes its own key fetches; cache the instance per issuer
// so repeated requests reuse it across this module's lifetime.
let cachedClerkJwks: {
  issuer: string;
  jwks: ReturnType<typeof createRemoteJWKSet>;
} | null = null;
function clerkMcpJwks(issuer: string) {
  if (!cachedClerkJwks || cachedClerkJwks.issuer !== issuer) {
    cachedClerkJwks = {
      issuer,
      jwks: createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`)),
    };
  }
  return cachedClerkJwks.jwks;
}

const resolveMcpIdentity: McpIdentityResolver = async (token) => {
  const issuer = clerkMcpIssuer();
  if (!issuer) {
    console.error(
      "[mcp-auth] No Clerk issuer configured (CLERK_JWT_ISSUER_DOMAIN / CLERK_FRONTEND_API_URL).",
    );
    return null;
  }

  // 1) Primary: verify the bearer as a Clerk-signed JWT (scope-independent).
  try {
    const { payload } = await jwtVerify(token, clerkMcpJwks(issuer), {
      issuer,
    });
    const subject =
      (typeof payload.sub === "string" && payload.sub) ||
      (typeof payload.user_id === "string" && payload.user_id) ||
      null;
    if (subject) {
      // One-line, non-secret claim summary so we can tighten the aud check
      // later with real data (sub is the Clerk user id; aud/scope are public).
      console.log(
        `[mcp-auth] jwt verified sub=${subject} aud=${JSON.stringify(
          payload.aud ?? null,
        )} scope=${JSON.stringify(
          (payload as Record<string, unknown>).scope ?? null,
        )}`,
      );
      return { subject, claims: payload as Record<string, unknown> };
    }
    console.warn("[mcp-auth] jwt verified but carried no sub/user_id claim.");
  } catch (error) {
    console.warn(
      `[mcp-auth] jwt verify failed (${
        error instanceof Error ? error.message : "unknown"
      }); falling back to userinfo.`,
    );
  }

  // 2) Fallback: Clerk userinfo (opaque / non-JWT access tokens).
  try {
    const response = await fetch(`${issuer}/oauth/userinfo`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      console.warn(
        `[mcp-auth] userinfo rejected the token: HTTP ${response.status}.`,
      );
      return null;
    }
    const info = (await response.json()) as {
      sub?: string;
      user_id?: string;
    } & Record<string, unknown>;
    const subject = info.sub ?? info.user_id;
    if (!subject) {
      console.warn("[mcp-auth] userinfo returned no sub/user_id.");
      return null;
    }
    return { subject, claims: info };
  } catch (error) {
    console.error(
      `[mcp-auth] userinfo call threw: ${
        error instanceof Error ? error.message : "unknown"
      }.`,
    );
    return null;
  }
};

/**
 * Which OAuth client is calling.
 *
 * A grant binds to one client so revoking it cannot disturb another. Clerk
 * stamps the client on the access token as `client_id` or `azp`; a token
 * carrying neither still gets a stable identifier rather than an unbound
 * grant, because an unbound grant is claimable by whatever connects next.
 */
function legacyClientIdFrom(claims: Record<string, unknown> | undefined): string {
  const candidate = oauthClientIdFromClaims(claims);
  // The sentinel is the single value `touchLegacyConnection` refuses to
  // auto-grant, so every unidentified client is turned away rather than sharing
  // one grant row.
  return candidate ? `legacy:${candidate}` : UNIDENTIFIED_LEGACY_CLIENT;
}

function legacyClientNameFrom(
  claims: Record<string, unknown> | undefined,
): string | undefined {
  const name = claims?.client_name;
  return typeof name === "string" && name.trim() ? name.trim().slice(0, 80) : undefined;
}

/**
 * The grant gate for the legacy gateway.
 *
 * Before this, the authorizer returned `{ allowed: true }` for any caller whose
 * Clerk token resolved to a subject. That meant the door people are actually
 * connected through handed out all twenty-nine tools with no grant row, no
 * scope check, nothing to revoke, and nothing on the person's activity list —
 * while the canonical stateless door next to it re-read a grant on every call.
 *
 * The gateway calls this per tool for `tools/call` and again per tool while
 * filtering `tools/list`, so the grant is resolved once per request and reused:
 * an AI is never shown a capability it would only be refused for, and the
 * refusal still exists underneath if it calls one anyway.
 */
export function createLegacyGrantGate(
  ctx: Pick<ActionCtx, "runMutation" | "runAction">,
): McpAuthorizerHandler {
  let resolved:
    | Promise<{ grants: LegacyGrantDecisionRow[]; block?: LegacyGrantBlock }>
    | null = null;

  return async (_gatewayCtx, args) => {
    const subject = args.identity?.subject;
    if (!subject) {
      return decideLegacyGatewayAccess({
        toolName: args.toolName,
        grants: [],
        mode: args.mode,
        block: "noIdentity",
      });
    }
    const claims = args.identity?.claims;
    let clientId: string;
    try {
      clientId = legacyClientIdFrom(claims);
    } catch {
      return decideLegacyGatewayAccess({ toolName: args.toolName, grants: [], mode: args.mode, block: "unidentifiedClient" });
    }
    const clientName = legacyClientNameFrom(claims);

    if (!resolved) {
      resolved = (async () => {
        // The compatibility door cannot bypass CIMD validation by binding the
        // same credential under its historical legacy: alias.
        if (clientId !== UNIDENTIFIED_LEGACY_CLIENT) {
          const identity = await resolveClientIdentity(clientId.slice("legacy:".length), {
            declaredClientName: clientName,
            fetchMetadata: id => ctx.runAction(anyApi.mcpClientMetadata.fetchDocument, { clientId: id }),
          });
          return ctx.runMutation(internalMutations.aiGrants.touchLegacyConnection, {
            subject, clientId: identity.clientId, clientName: identity.clientName ?? clientName,
          });
        }
        return ctx.runMutation(internalMutations.aiGrants.touchLegacyConnection, {
          subject, clientId, clientName,
        });
      })()
        .then(
          (result: {
            grants?: LegacyGrantDecisionRow[];
            block?: LegacyGrantBlock;
          }) => ({
            grants: result?.grants ?? [],
            block: result?.block,
          }),
        )
        // A grant lookup that threw could not run, so it is neither a bad token
        // nor a missing account. Fail closed — allowing the call is the only
        // unrecoverable outcome — but say so honestly: "couldn't check just now,
        // try again", not "your account does not exist".
        .catch((error: unknown) => {
          console.error("[mcp-auth] legacy grant lookup failed", error);
          return {
            grants: [] as LegacyGrantDecisionRow[],
            block: "lookupFailed" as const,
          };
        });
    }
    const grant = await resolved;

    // The move a per-move grant is checked against. Present on nearly every
    // tool; absent on get_agent_context, list_moves and setup_move, which name
    // no existing move and so are permitted only by an all-moves grant.
    const moveId =
      typeof (args.args as Record<string, unknown> | undefined)?.moveId ===
      "string"
        ? ((args.args as Record<string, unknown>).moveId as string)
        : undefined;

    const decision = decideLegacyGatewayAccess({
      toolName: args.toolName,
      grants: grant.grants,
      moveId,
      mode: args.mode,
      block: grant.block,
    });

    if (args.mode === "call" && args.toolName === "upsert_spaces" && decision.allowed) {
      // The gateway dispatches this same verified identity after authorization,
      // and strips any caller argument that tries to supply an identity.
      const grantId = grant.grants.length === 1 ? grant.grants[0].grantId : undefined;
      if (!args.identity || !grantId) return { allowed: false, reason: "The room-write grant could not be pinned. Retry the call." };
      args.identity.claims = { ...claims, [roomGrantClaim]: grantId };
    }

    // Write a receipt for real calls only. Filtering `tools/list` would
    // otherwise stamp the activity list with a row per tool per connection.
    // Own reductions append their activity and durable audit atomically in the
    // reduction mutation; a domain-use receipt here would falsely record refusal.
    if (args.mode === "call" && args.toolName !== "reduce_connection" && args.toolName !== "describe_connection") {
      const record =
        decision.allowed && decision.scope
        ? ctx.runMutation(internalMutations.aiGrants.noteGrantUse, {
            subject,
            toolName: args.toolName,
            scope: decision.scope,
            clientId,
            clientName,
          })
        : ctx.runMutation(internalMutations.aiGrants.noteGrantRefusal, {
            subject,
            toolName: args.toolName,
            refusalCode: decision.refusalCode ?? "GRANT_SCOPE_MISSING",
            scope: decision.scope,
            clientId,
            clientName,
          });
      // A receipt that fails to write must not change the decision.
      await record.catch((error: unknown) => {
        console.error("[mcp-auth] could not record legacy grant activity", error);
      });
    }

    return decision;
  };
}

const mcpHttpAction = httpAction(async (ctx, request) => {
  const input = request.method === "POST" ? await request.clone().json().catch(() => null) : null;
  const normalized = normalizeMovingToolCall(input);
  const response = await mcpGatewayClient.handleMcpRequest(ctx, movingToolRequest(request, input, normalized), {
    authorize: createLegacyGrantGate(ctx), resolveIdentity: resolveMcpIdentity,
    tools: mcpTools, requireAuth: true, cors: true,
    serverInfo: { name: "assistwithmoving", version: "0.2.0" },
  });
  if (normalized?.method === "tools/call" && normalized?.params?.name === "add_images") return legacyUploadResponse(response);
  if (input?.method === "tools/list") return movingToolListResponse(response, input);
  if (input?.method !== "initialize" || !response.ok) return response;
  const bearer = request.headers.get("authorization")?.replace(/^Bearer /i, "");
  const identity = bearer ? await resolveMcpIdentity(bearer) : null;
  let state: ConnectorState | undefined;
  if (identity) {
    const clientId = legacyClientIdFrom(identity.claims);
    // Initialize can succeed before a tool authorization callback. It must
    // validate CIMD too, before it creates or binds any product connection.
    let resolved;
    try {
      resolved = await resolveClientIdentity(clientId.slice("legacy:".length), {
        declaredClientName: legacyClientNameFrom(identity.claims) ?? (typeof input?.params?.clientInfo?.name === "string" ? input.params.clientInfo.name : undefined),
        fetchMetadata: id => ctx.runAction(anyApi.mcpClientMetadata.fetchDocument, { clientId: id }),
      });
    } catch {
      return new Response(JSON.stringify({ error: "invalid_client", message: "OAuth client metadata could not be validated." }), { status: 401, headers: { "content-type": "application/json" } });
    }
    await ctx.runMutation(internalMutations.aiGrants.touchLegacyConnection, { subject: identity.subject, clientId: resolved.clientId, clientName: resolved.clientName });
    state = await ctx.runQuery(generatedInternal.aiGrants.describeConnection, { subject: identity.subject, clientId });
  }
  const instructions = movingConnectorInstructions("legacy", state);
  const decorate = (json: string) => {
    const envelope = JSON.parse(json);
    if (envelope.result) envelope.result.instructions = instructions;
    return JSON.stringify(envelope);
  };
  const text = await response.text();
  const body = response.headers.get("content-type")?.includes("text/event-stream") ? text.replace(/^data: (.+)$/gm, (_, data) => `data: ${decorate(data)}`) : decorate(text);
  return new Response(body, { status: response.status, headers: response.headers });
});

// Keep the persisted gateway at a compatibility-only path. The canonical
// /mcp resource is the stateless workflow surface registered below.
for (const path of ["/mcp/legacy", "/mcp/legacy/"]) {
  for (const method of ["POST", "GET", "DELETE"] as const) {
    http.route({ path, method, handler: mcpHttpAction });
  }
}

registerMcpRoutes(http);

export default http;
