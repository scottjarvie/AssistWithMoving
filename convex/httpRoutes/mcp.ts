import { mainThumbUrls } from "../mcpToolsImages";
import { chatFilesMetadata } from "../lib/aiPhotoInput";
import siteBrief from "../../shared/moving-site-brief.json";
import { ConvexError } from "convex/values";
import { canonicalRequestBytes } from "../lib/aiUploadCaps";
import { refusalOf, aiRefusal } from "../lib/usageLimits/refusal";
import { movingToolListResponse, normalizeMovingToolCall } from "../../shared/moving-mcp-tool-names.mjs";
import { movingConnectorInstructions } from "../lib/mcpConnector/instructions";
import { connectionOwnerUnavailable } from "../lib/mcpIdentity";
import { readReportedModel, REPORTED_MODEL_HEADERS } from "../lib/reportedModel";
/**
 * Stateless dual-era remote MCP endpoint and Moving-native workflow tools.
 *
 * The canonical /mcp resource uses the MCP 2026-07-28 request model with the
 * SDK's stateless 2025 compatibility mode. The older persisted gateway remains
 * mounted separately at /mcp/legacy for existing /mcp/connect clients.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- Convex's generated API cannot include this new module until deployment codegen; casts stay at the transport boundary. */
import {
  McpServer,
  createMcpHandler,
  isJsonContentType,
  type AuthInfo,
} from "@modelcontextprotocol/server";
import { errors as joseErrors, createRemoteJWKSet, jwtVerify } from "jose";
import type { HttpRouter } from "convex/server";
import { z } from "zod";

import { internal } from "../_generated/api";
import { httpAction, type ActionCtx } from "../_generated/server";
import {
  GRANT_BOUNDARY_VERSION,
  NEVER_PERMITTED,
  movingScopes,
  scopeForTool,
  type MovingScope,
} from "../lib/aiGrants";
import {
  ClientIdentityError,
  oauthClientHistoryKey,
  oauthClientIdFromClaims,
  resolveClientIdentity,
  type ResolvedClientIdentity,
} from "../lib/mcpClientIdentity";
import { sendFeedbackTool } from "../lib/feedbackKit/feedbackMcp";
import { QUEUE2_PULSE_CACHE_CONTROL, QUEUE2_PULSE_TOOL, assertQueuePulseByteCeiling } from "../lib/queue2Kit/contract";
import type { QueuePulseReply } from "../queuePulse";

/**
 * The canonical catalog. A tool appears to a connected AI only when the
 * person's current grant includes its scope, so `tools/list` never advertises
 * a capability nobody approved.
 */
export const STATELESS_MOVING_TOOL_NAMES = [
  "describe_connection",
  "reduce_connection",
  "get_move_brief",
  "search_move_records",
  "get_move_records",
  "check_cpsc_recalls",
  "get_evidence_media",
  "walkthrough_get_triage",
  "walkthrough_get_frames",
  "begin_media_upload",
  "begin_media_upload_batch",
  "finish_media_upload",
  "attach_photos",
  "upload_status",
  "cancel_upload",
  "cancel_batch",
  "close_batch",
  "upload_media_inline",
  "walkthrough_promote_keepers",
  "walkthrough_dismiss_staging",
  "save_move_context",
  "save_inventory",
  "save_planning_record",
  "save_complete_result",
  "send_feedback",
  "add_queue_item",
  "list_queue_suggestions",
  "withdraw_queue_suggestion",
  "list_queue_work",
  "claim_queue_work",
  "release_queue_work",
  "ask_queue_question",
  "complete_queue_work",
  "queue_pulse",
  "archive_move_records",
] as const;

/** Tools whose contract is owned by a shared Assist With kit, not by Moving. */
const SHARED_KIT_TOOLS: ReadonlySet<string> = new Set([sendFeedbackTool.name, QUEUE2_PULSE_TOOL.name]);

const SERVER_NAME = "assistwithmoving";
const SERVER_VERSION = "0.4.0";
const MAX_MCP_REQUEST_BYTES = canonicalRequestBytes;
// Bound key/array traversal before schema errors can expand a compact request.
// Complete results combine inventory and planning/reference arrays; the
// 512 KiB byte limit admits supported batches larger than 32K entries.
const MAX_MCP_TOOL_INPUT_ELEMENTS = 65_536;
const mcpQueries = (internal as any).mcpPlanning;
const mcpMutations = (internal as any).mcpPlanning;

type VerifiedPrincipal = {
  issuer: string;
  subject: string;
  clientId: string;
  clientName?: string;
  /** How this client proved its identity. A fact we record, never a claim. */
  registrationMethod?: ResolvedClientIdentity["registrationMethod"];
  metadataDigest?: string;
  roomGrantId?: string;
};

/**
 * The subset of the principal the Convex layer validates. Registration facts
 * stay at the transport, because authority never depends on them — a metadata
 * document does not buy a client more access than a dynamically registered one.
 */
function convexPrincipal(principal: VerifiedPrincipal) {
  return {
    issuer: principal.issuer,
    subject: principal.subject,
    clientId: principal.clientId,
    clientName: principal.clientName,
  };
}

function requiredUrl(name: string) {
  const raw =
    process.env[name]?.trim() ||
    (name === "MCP_RESOURCE_URL"
      ? "https://movingmanifest.com/mcp"
      : undefined);
  if (!raw) throw new Error(`Missing ${name}.`);
  const url = new URL(raw);
  if (url.protocol !== "https:" && url.hostname !== "localhost") {
    throw new Error(`${name} must be HTTPS.`);
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(`${name} must not contain credentials, query, or fragment.`);
  }
  if (name === "MCP_RESOURCE_URL" && url.pathname !== "/mcp") {
    throw new Error("MCP_RESOURCE_URL must identify the canonical /mcp resource.");
  }
  if (name === "CLERK_JWT_ISSUER_DOMAIN" && url.pathname !== "/") {
    throw new Error("CLERK_JWT_ISSUER_DOMAIN must be an issuer origin.");
  }
  return url;
}

function resourceMetadataUrl(resource: URL) {
  return new URL(
    `/.well-known/oauth-protected-resource${resource.pathname}`,
    resource.origin,
  ).toString();
}

function challenge(
  resource: URL,
  code = "invalid_token",
  description = "A valid Assist With Moving OAuth token is required.",
) {
  const metadata = resourceMetadataUrl(resource);
  return new Response(
    JSON.stringify({ error: code, error_description: description }),
    {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "WWW-Authenticate": `Bearer realm="assistwithmoving", error="${code}", error_description="${description}", resource_metadata="${metadata}"`,
      },
    },
  );
}

/**
 * The authorization server could not be asked, so we do not know whether the
 * token is good.
 *
 * This is the difference between "your token is bad" and "we cannot check right
 * now", and it has to be visible from outside. A client told 401 discards a
 * perfectly good token and starts a fresh authorization it does not need; if
 * Clerk is briefly unreachable, every connected AI does that at once and none
 * of them can succeed, because the same outage breaks the authorization too. A
 * client told 503 waits and retries, which is the only thing that can work.
 */
function serviceUnavailable(
  description = "The authorization server could not be reached. Try again shortly.",
) {
  return new Response(
    JSON.stringify({ error: "temporarily_unavailable", error_description: description }),
    {
      status: 503,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Retry-After": "30",
      },
    },
  );
}

/**
 * A fault in the token itself, as opposed to a fault in our ability to check
 * it. Thrown for the claim checks `verifyOAuth` makes by hand so they are
 * classified with jose's own token errors rather than mistaken for an outage.
 */
class TokenFault extends Error {}

/**
 * Is this error the token's fault?
 *
 * Enumerated in the positive direction on purpose. An unrecognised error is
 * treated as an outage rather than as a bad token, because the cost of being
 * wrong runs one way: telling a broken client to retry is recoverable, and
 * telling a working client its credentials are invalid sends it into a loop it
 * cannot leave.
 */
function isTokenFault(error: unknown): boolean {
  return (
    error instanceof TokenFault ||
    error instanceof ClientIdentityError ||
    error instanceof joseErrors.JWTExpired ||
    error instanceof joseErrors.JWTClaimValidationFailed ||
    error instanceof joseErrors.JWTInvalid ||
    error instanceof joseErrors.JWSInvalid ||
    error instanceof joseErrors.JWSSignatureVerificationFailed ||
    error instanceof joseErrors.JWKSNoMatchingKey ||
    error instanceof joseErrors.JWKSMultipleMatchingKeys
  );
}

function protectedResourceMetadata(resource: URL, issuer: URL) {
  return new Response(
    JSON.stringify({
      resource: resource.toString(),
      resource_name: "Assist With Moving",
      authorization_servers: [issuer.toString().replace(/\/$/, "")],
      // Identity and refresh scopes ONLY. `scopes_supported` is what a client
      // may request of the authorization server, and Clerk issues these four.
      // The moving.* scopes are product permission, which lives in the
      // person's grant record and never in the token, so listing them here
      // would both misdescribe the authority model and invite a client to
      // request a scope Clerk will reject. They appear as a vendor hint below.
      scopes_supported: ["openid", "profile", "email", "offline_access"],
      bearer_methods_supported: ["header"],
      resource_documentation: new URL("/ai", resource.origin).toString(),
      // Client ID Metadata Documents are preferred here; dynamic registration
      // is accepted as a labelled compatibility fallback. Advertised so a
      // client can choose the better path rather than defaulting to DCR.
      client_id_metadata_document_supported: true,
      dynamic_client_registration_fallback_supported: true,
      "x-assistwithmoving": {
        grantBoundaryVersion: GRANT_BOUNDARY_VERSION,
        productGrantRequired: true,
        grantManager: new URL("/settings/ai", resource.origin).toString(),
        // The product ceiling, surfaced as a vendor hint rather than in
        // `scopes_supported`: these are approved at the grant manager, not
        // requested from Clerk.
        productScopes: [...movingScopes],
        // Four doors, honestly named. Only this one is the canonical OAuth
        // resource; the others exist and are not equivalent to it.
        doors: {
          canonical: new URL("/mcp", resource.origin).toString(),
          legacyCompatibility: new URL("/mcp/connect", resource.origin).toString(),
          apiKeyOnly: new URL("/api/mcp", resource.origin).toString(),
          localStdio: "assistwithmoving-mcp (npm, mmk_ key)",
        },
      },
    }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=300",
        "Access-Control-Allow-Origin": "*",
      },
    },
  );
}

let jwksCache: {
  issuer: string;
  value: ReturnType<typeof createRemoteJWKSet>;
} | null = null;

function jwksFor(issuer: URL) {
  const normalized = issuer.toString().replace(/\/$/, "");
  if (!jwksCache || jwksCache.issuer !== normalized) {
    jwksCache = {
      issuer: normalized,
      value: createRemoteJWKSet(new URL("/.well-known/jwks.json", `${normalized}/`)),
    };
  }
  return jwksCache.value;
}

async function verifyOAuth(
  request: Request,
  resource: URL,
  issuer: URL,
): Promise<AuthInfo | Response> {
  const header = request.headers.get("authorization");
  const match = header?.match(/^Bearer\s+(.+)$/i);
  if (!match) return challenge(resource);
  try {
    const result = await jwtVerify(match[1], jwksFor(issuer), {
      issuer: issuer.toString().replace(/\/$/, ""),
    });
    if (
      result.protectedHeader.typ !== "at+jwt" &&
      result.protectedHeader.typ !== "application/at+jwt"
    ) {
      throw new TokenFault("Bearer is not an OAuth access token.");
    }
    const subject = result.payload.sub;
    if (!subject || !result.payload.exp) {
      throw new TokenFault("Missing OAuth subject or expiry.");
    }
    const clientId = oauthClientIdFromClaims(result.payload);
    if (!clientId) throw new TokenFault("Missing OAuth client identifier.");
    if (clientId.length > 160) throw new TokenFault("OAuth client identifier is too long.");
    // Clerk's production dynamic-registration access tokens currently omit
    // `aud`, even when the authorization request carries the RFC 8707
    // `resource` parameter. Keep the exact issuer, signature, expiry, token
    // type, subject, and client checks as the trust boundary. If Clerk does
    // provide an audience, fail closed unless it names this MCP resource or
    // the issuing OAuth client (Clerk's documented OAuth audience shape).
    const audiences = Array.isArray(result.payload.aud)
      ? result.payload.aud
      : typeof result.payload.aud === "string"
        ? [result.payload.aud]
        : [];
    if (
      audiences.length > 0 &&
      !audiences.includes(resource.toString()) &&
      !audiences.includes(clientId)
    ) {
      throw new TokenFault("OAuth audience does not match this resource or client.");
    }
    const scopeValue = result.payload.scope ?? result.payload.scp;
    const scopes = Array.isArray(scopeValue)
      ? scopeValue.filter((item): item is string => typeof item === "string")
      : typeof scopeValue === "string"
        ? scopeValue.split(/\s+/).filter(Boolean)
        : [];
    return {
      token: match[1],
      clientId,
      scopes,
      expiresAt: result.payload.exp,
      resource,
      extra: {
        issuer: issuer.toString().replace(/\/$/, ""),
        subject,
        clientName: typeof result.payload.client_name === "string" ? result.payload.client_name : undefined,
      },
    };
  } catch (error) {
    // Three outcomes, not two. Only a fault in the token is the token's
    // problem; anything else means we could not reach or read the
    // authorization server's keys, and saying 401 to that is what turns a
    // brief Clerk outage into every connected client re-authorizing forever.
    if (!isTokenFault(error)) {
      console.error(
        `[MCP] Could not verify against the authorization server: ${
          error instanceof Error ? error.message : "unknown"
        }`,
      );
      return serviceUnavailable();
    }
    const description =
      error instanceof joseErrors.JWTExpired
        ? "The Assist With Moving OAuth token expired."
        : "The Assist With Moving OAuth token is invalid for this resource.";
    return challenge(resource, "invalid_token", description);
  }
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

async function sha256(value: unknown) {
  const bytes = new TextEncoder().encode(canonicalJson(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function recordToolTelemetry(
  ctx: ActionCtx, principal: Pick<VerifiedPrincipal, "registrationMethod">,
  tool: (typeof STATELESS_MOVING_TOOL_NAMES)[number], started: number,
  outcome: "ok" | "error" | "refused", reportedModel?: string,
) {
  const now = Date.now();
  try {
    await ctx.scheduler.runAfter(0, internal.adminDaily.recordMcpCall, {
      day: new Date(now).toISOString().slice(0, 10),
      hour: Math.floor(now / 3_600_000),
      shard: Math.floor(Math.random() * 32),
      tool,
      client: principal.registrationMethod === "clientIdMetadataDocument" ? "registered"
        : principal.registrationMethod === "dynamicClientRegistration" ? "dynamic" : "unknown",
      outcome,
      durationMs: now - started,
      ...(reportedModel ? { reportedModel } : {}),
    });
  } catch {
    // Monitoring is secondary to serving the tool response.
  }
}

const GRANT_USE_DEBOUNCE_MS = 60_000;

function toolError(error: unknown) {
  if (error instanceof ConvexError && typeof error.data === "object" && ["INVALID_UPLOAD", "TARGET_MISMATCH", "TARGET_NOT_FOUND", "OPERATION_CONFLICT"].includes(error.data?.code ?? "")) return { isError: true, structuredContent: error.data, content: [{ type: "text" as const, text: JSON.stringify(error.data) }] };
  const refusal = refusalOf(error);
  if (refusal) return aiRefusal(refusal);
  const raw = error instanceof Error ? error.message : String(error);
  let payload: Record<string, unknown> = {
    code: "INTERNAL_ERROR",
    message: "Assist With Moving could not complete the MCP operation.",
    recovery: "Retry once with the same operationId, then report the receipt.",
  };
  const marker = "MCP_MOVING_ERROR:";
  const index = raw.indexOf(marker);
  if (index >= 0) {
    try {
      payload = JSON.parse(raw.slice(index + marker.length));
    } catch {
      // Retain the stable fallback rather than exposing a framework error.
    }
  }
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    structuredContent: { error: payload },
  };
}

const id = z.string().min(1).max(100);
const operationId = z.string().min(8).max(160);
const reason = z.string().trim().min(3).max(500);
const confidence = z.enum(["none", "low", "medium", "high", "manual", "actual"]);
const sourceStatus = z.enum(["checked", "blocked", "gated", "failed", "notRelevant"]);
const recordStatus = z.enum([
  "draft",
  "current",
  "needsReview",
  "confirmed",
  "superseded",
  "blocked",
  "failed",
  "notRelevant",
]);
const recordKind = z.enum(["decision", "estimate", "planResult", "sourceCheck"]);
const nullableText = (max: number) => z.string().trim().max(max).nullable().optional();
const nullableNonnegative = z.number().finite().min(0).nullable().optional();

const relatedSchema = {
  relatedItemIds: z.array(id).max(50).optional(),
  relatedBoxIds: z.array(id).max(50).optional(),
  relatedSpaceIds: z.array(id).max(50).optional(),
  relatedQueueItemId: id.optional(),
};

const planningRecordSchema = z
  .object({
    planningRecordId: id.optional(),
    expectedVersion: z.number().int().min(1).optional(),
    stableKey: z.string().trim().min(1).max(160),
    kind: recordKind,
    title: z.string().trim().min(1).max(240),
    summary: z.string().trim().min(1).max(2_000),
    details: z.string().trim().max(8_000).optional(),
    status: recordStatus.optional(),
    confidence: confidence.optional(),
    decision: z.string().trim().max(2_000).optional(),
    alternatives: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
    rationale: z.string().trim().max(4_000).optional(),
    estimateMetric: z.string().trim().max(160).optional(),
    estimateLow: z.number().finite().optional(),
    estimateValue: z.number().finite().optional(),
    estimateHigh: z.number().finite().optional(),
    estimateUnit: z.string().trim().max(80).optional(),
    estimateCurrency: z.string().trim().max(12).optional(),
    assumptions: z.array(z.string().trim().min(1).max(500)).max(30).optional(),
    sectionKey: z.string().trim().max(160).optional(),
    body: z.string().trim().max(20_000).optional(),
    sourceTitle: z.string().trim().max(500).optional(),
    sourceUrl: z.url().max(2_000).optional(),
    sourcePublisher: z.string().trim().max(240).optional(),
    sourceStatus: sourceStatus.optional(),
    checkedAt: z.number().int().positive().optional(),
    ...relatedSchema,
  })
  .strict();

const sourceCheckSchema = z
  .object({
    stableKey: z.string().trim().min(1).max(160),
    title: z.string().trim().min(1).max(500),
    summary: z.string().trim().min(1).max(2_000),
    details: z.string().trim().max(8_000).optional(),
    status: sourceStatus,
    url: z.url().max(2_000).optional(),
    publisher: z.string().trim().max(240).optional(),
    checkedAt: z.number().int().positive().optional(),
    relatedItemIds: z.array(id).max(50).optional(),
    relatedBoxIds: z.array(id).max(50).optional(),
    relatedSpaceIds: z.array(id).max(50).optional(),
  })
  .strict();

const itemSchema = z
  .object({
    itemId: id.optional(),
    createKey: z.string().trim().min(1).max(160).optional(),
    expectedUpdatedAt: z.number().int().positive().optional(),
    name: z.string().trim().min(1).max(240).optional(),
    room: nullableText(240),
    destinationRoom: nullableText(240),
    category: nullableText(160),
    subcategory: nullableText(160),
    description: nullableText(4_000),
    quantity: z.number().int().min(1).max(100_000).optional(),
    condition: z.enum(["unknown", "new", "excellent", "good", "fair", "poor", "damaged"]).optional(),
    disposition: z.enum(["undecided", "take", "sell", "donate", "dump", "free", "storage", "mover", "personalTransport"]).optional(),
    status: z.enum(["draft", "active", "packed", "staged", "loaded", "delivered", "missing", "damaged"]).optional(),
    fragility: z.enum(["low", "medium", "high"]).optional(),
    highValue: z.boolean().optional(),
    needsReview: z.boolean().optional(),
    reviewFlags: z.array(z.string().trim().min(1).max(240)).max(30).optional(),
    estimatedWeightLb: nullableNonnegative,
    estimatedWeightLowLb: nullableNonnegative,
    estimatedWeightHighLb: nullableNonnegative,
    actualWeightLb: nullableNonnegative,
    estimatedVolumeCuFt: nullableNonnegative,
    estimatedPackedVolumeCuFt: nullableNonnegative,
    weightConfidence: confidence.optional(),
    volumeConfidence: confidence.optional(),
    valueCents: nullableNonnegative,
    replacementValueCents: nullableNonnegative,
    researchSummary: nullableText(4_000),
    researchNotes: nullableText(4_000),
    researchConfidence: confidence.optional(),
    researchSources: z
      .array(
        z
          .object({
            title: z.string().trim().max(500).optional(),
            url: z.url().max(2_000).optional(),
            summary: z.string().trim().max(1_000).optional(),
            status: z.enum(["used", "checked", "blocked", "gated", "failed", "notRelevant"]).optional(),
            checkedAt: z.number().int().positive().optional(),
          })
          .strict(),
      )
      .max(30)
      .optional(),
  })
  .strict()
  .refine((value) => Boolean(value.itemId) !== Boolean(value.createKey), {
    message: "Use exactly one of itemId or createKey.",
  })
  .refine((value) => Boolean(value.itemId) || Boolean(value.name), {
    message: "New inventory rows require name.",
  })
  .refine((value) => !value.itemId || value.expectedUpdatedAt !== undefined, {
    message: "Inventory corrections require expectedUpdatedAt.",
  });

const spaceSchema = z
  .object({
    spaceId: id.optional(),
    expectedUpdatedAt: z.number().int().positive().optional(),
    name: z.string().trim().min(1).max(200),
    kind: z.enum(["originRoom", "destinationRoom", "yardOutdoor", "storage", "custom"]).optional(),
    floorLevel: nullableText(120),
    notes: nullableText(2_000),
  })
  .strict()
  .refine((value) => !value.spaceId || value.expectedUpdatedAt !== undefined, {
    message: "Space corrections require expectedUpdatedAt.",
  });

const QUEUE_PULSE_SCOPE: MovingScope = "moving.queue.work";
const queuePulseInput = z.object({ watchHandle: z.string().max(100).optional() }).strict();

/** The compact queue_pulse body: the serialized pulse, or {"v":2,"error":...}. Always <=93 UTF-8 bytes. */
export function queuePulseToolResult(reply: QueuePulseReply) {
  const text = reply.ok ? reply.body : JSON.stringify({ v: 2, error: reply.error });
  assertQueuePulseByteCeiling(text);
  return { content: [{ type: "text" as const, text }], ...(reply.ok ? {} : { isError: true }) };
}

/**
 * Read the pulse for a verified caller with queries only: no touch, receipt,
 * telemetry, activity, audit or scheduler write is reachable from here.
 */
export async function readQueuePulseForMcp(
  actionCtx: Pick<ActionCtx, "runQuery">,
  subject: string,
  clientId: string,
  watchHandle?: string,
): Promise<QueuePulseReply> {
  const access = await actionCtx.runQuery(internal.aiGrants.grantsForPrincipal, { subject, clientId });
  const grantId = access.grants?.[0]?.grantId;
  if (access.needsConnectionTouch || !grantId || !access.scopes.includes(QUEUE_PULSE_SCOPE)) {
    return { ok: false, error: "unauthorized" };
  }
  let historyKey: string;
  try { historyKey = oauthClientHistoryKey(clientId); } catch { return { ok: false, error: "unauthorized" }; }
  return actionCtx.runQuery(internal.queuePulse.readForMcp, {
    subject, clientId: historyKey, grantId: String(grantId), handle: watchHandle, now: Date.now(),
  });
}

function queuePulseCall(envelope: any): { id: unknown; args: unknown } | null {
  if (!envelope || Array.isArray(envelope) || envelope.jsonrpc !== "2.0" || envelope.method !== "tools/call") return null;
  if (envelope.params?.name !== QUEUE2_PULSE_TOOL.name || envelope.id === undefined || envelope.id === null) return null;
  return { id: envelope.id, args: envelope.params.arguments ?? {} };
}

/** Serve queue_pulse before any connection touch or grant-use write. */
async function serveQueuePulse(
  actionCtx: ActionCtx, subject: string, clientId: string, call: { id: unknown; args: unknown },
) {
  const parsed = queuePulseInput.safeParse(call.args);
  const body = parsed.success
    ? { jsonrpc: "2.0", id: call.id, result: queuePulseToolResult(await readQueuePulseForMcp(actionCtx, subject, clientId, parsed.data.watchHandle).catch(() => ({ ok: false as const, error: "not_ready" as const }))) }
    : { jsonrpc: "2.0", id: call.id, error: { code: -32602, message: "queue_pulse accepts only an optional watchHandle." } };
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": QUEUE2_PULSE_CACHE_CONTROL,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function createMovingServer(
  actionCtx: ActionCtx,
  principal: VerifiedPrincipal,
  grantedScopes: readonly MovingScope[] = movingScopes,
  connectionState?: { status: string; changedAt?: number | null; expiresAt?: number | null },
  options: { lastUsedAt?: number | null; textOnly?: boolean; telemetry?: boolean; reportedModel?: string } = {},
) {
  const recordCall = (name: (typeof STATELESS_MOVING_TOOL_NAMES)[number], started: number, outcome: "ok" | "error" | "refused") =>
    recordToolTelemetry(actionCtx, principal, name, started, outcome, options.reportedModel);

  function toolResult(data: unknown) {
    return {
      content: [{ type: "text" as const, text: JSON.stringify(data) }],
      ...(options.textOnly ? {} : { structuredContent: data as Record<string, unknown> }),
    };
  }
  const granted = new Set<MovingScope>(grantedScopes);
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      maxToolInputElements: MAX_MCP_TOOL_INPUT_ELEMENTS,
      instructions: movingConnectorInstructions("canonical", connectionState ?? { status: granted.size ? "active" : "limited" }),
    },
  );

  /**
   * Register a tool only when the person's grant covers it, and record the use
   * against that grant afterwards.
   *
   * Filtering at registration is what keeps `tools/list` honest: an AI is never
   * shown a capability it would only be refused for. The refusal still exists
   * underneath — `convex/lib/mcpGrantAccess.ts` re-reads the grant on every
   * call — because a stale catalog must never become authority.
   */
  function registerGranted(
    name: (typeof STATELESS_MOVING_TOOL_NAMES)[number],
    config: any,
    handler: (input: any) => Promise<any>,
  ) {
    const scope = scopeForTool(name);
    if (!scope || !granted.has(scope)) return;
    // Shared-kit tools publish their upstream name, description and schema
    // byte-for-byte, so the Moving publishing extension is not added to them.
    if (config.annotations?.readOnlyHint === false && !SHARED_KIT_TOOLS.has(name)) {
      config = { ...config, inputSchema: config.inputSchema.extend({ acknowledgeContactDetails: z.object({ emails: z.number().int().nonnegative(), phones: z.number().int().nonnegative(), addresses: z.number().int().nonnegative() }).optional(), restorePrivately: z.boolean().optional() }), description: config.description + " For shared records, Moving refuses detected secrets and requires acknowledgeContactDetails to match the exact batch counts when contact details are detected. The counts can be included on the first call. On restore, restorePrivately revokes affected links." };
    }
    // Reuse published JSON Schema definitions while retaining Zod validation.
    if (name === "save_complete_result") {
      const schema: z.ZodType = config.inputSchema;
      const standard = schema["~standard"];
      config = {
        ...config,
        inputSchema: {
          "~standard": {
            ...standard,
            jsonSchema: {
              ...standard.jsonSchema,
              input: () => z.toJSONSchema(schema, { io: "input", reused: "ref" }),
            },
          },
        },
      };
    }
    (server.registerTool as any)(name, config, async (input: any) => {
      const started = Date.now();
      let outcome: { isError?: boolean };
      try {
        outcome = (await handler(input)) as { isError?: boolean };
      } catch (error) {
        if (options.telemetry) await recordCall(name, started, refusalOf(error) ? "refused" : "error");
        return toolError(error);
      }
      if (options.telemetry) await recordCall(name, started, outcome?.isError ? "error" : "ok");
      if (!outcome?.isError && Date.now() - (options.lastUsedAt ?? 0) > GRANT_USE_DEBOUNCE_MS) {
        try {
          await actionCtx.scheduler.runAfter(0, internal.aiGrants.noteGrantUse, {
            debounceMs: GRANT_USE_DEBOUNCE_MS,
            subject: principal.subject,
            toolName: name,
            scope,
            moveId: input?.moveId,
            clientId: principal.clientId,
            clientName: principal.clientName,
            registrationMethod: principal.registrationMethod,
            clientMetadataDigest: principal.metadataDigest,
          });
        } catch (error) {
          // A receipt that fails to write must not undo work that succeeded.
          console.error("[MCP] Could not record grant use", error);
        }
      }
      return outcome;
    });
  }

  function observe<Input, Result extends object>(
    name: "describe_connection" | "reduce_connection",
    run: (input: Input) => Promise<Result>,
  ) {
    return async (input: Input) => {
      const started = Date.now();
      const result = await run(input);
      if (options.telemetry) await recordCall(name, started, "isError" in result && result.isError ? "error" : "ok");
      return result;
    };
  }

  /**
   * Always available, and deliberately outside the scope catalog.
   *
   * An AI must be able to ask "what am I actually allowed to do here?" without
   * already holding a grant — otherwise a person with no grant sees an opaque
   * protocol failure instead of the one sentence that tells them what to do.
   * The current active connection can also confirm the stored owner's identity.
   */
  server.registerTool(
    "describe_connection",
    {
      title: "Describe this Assist With Moving connection",
      description:
        "Inspect access, limits, and recovery for this connection. Active connections also return the stored owner identity. Safe to call first when no other tools are listed.",
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    observe("describe_connection", async () => {
      try {
        const { email, displayName, siteUserId, note, ...connection } = await actionCtx.runQuery(
          internal.aiGrants.describeConnection,
          { subject: principal.subject, clientId: principal.clientId, includeOwnerIdentity: true },
        );
        return toolResult({
          endpoint: "https://movingmanifest.com/mcp",
          grantBoundaryVersion: GRANT_BOUNDARY_VERSION,
          grantedScopes: [...granted],
          connected: granted.size > 0,
          client: {
            clientId: principal.clientId,
            registrationMethod: principal.registrationMethod ?? "unknown",
            name: principal.clientName ?? null,
            note: "Registration method is recorded, never trusted as a claim about which product this is.",
          },
          neverPermitted: [...NEVER_PERMITTED],
          next:
            granted.size > 0
              ? "Call get_move_brief, then list_queue_work if you hold moving.queue.work."
              : "Ask the person to open Assist With Moving → Settings → AI connections and review or limit what this AI may do, only the person can restore access on the website. Signing in starts full access; any saved limits remain in force.",
          grantManager: "https://movingmanifest.com/settings/ai",
          connection,
          ...(siteUserId ? { email, displayName, siteUserId, note } : {}),
        });
      } catch (error) {
        if (error instanceof ConvexError && error.data?.code === connectionOwnerUnavailable.code) {
          return { ...toolResult({ error: connectionOwnerUnavailable }), isError: true };
        }
        return toolError(error);
      }
    }),
  );

  server.registerTool("reduce_connection", {
    title: "Reduce this connection's access",
    description: "Reduce only this calling connection. Narrow scopes or moveIds, add/shorten expiresAt, pause, or revoke. Only the person in Settings can increase or restore access.",
    inputSchema: z.object({ opId: z.string(), expectedVersion: z.number().int(), scopes: z.array(z.string()).optional(), moveIds: z.array(z.string()).optional(), expiresAt: z.number().nullable().optional(), action: z.string().optional() }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  }, observe("reduce_connection", async (input: { opId: string; expectedVersion: number }) => {
    try { return toolResult(await actionCtx.runMutation((internal as any).aiGrants.reduceConnection, { ...input, subject: principal.subject, clientId: principal.clientId })); }
    catch (error) { return toolError(error); }
  }));

  registerGranted(
    "get_move_brief",
    {
      title: "Get Move Brief",
      description:
        "FIRST CALL. Return the signed-in person's bounded accessible move list, or one move's route, spaces, counts, attention, planning records, and Queue summaries. Identity and workspace are derived server-side.",
      inputSchema: z.object({ moveId: id.optional() }).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ moveId }) => {
      try {
        const brief = await actionCtx.runQuery(mcpQueries.getMoveBrief, {
          principal: convexPrincipal(principal),
          moveId: moveId as any,
        });
        return toolResult(moveId ? brief : { ...brief, siteBrief });
      } catch (error) {
        return toolError(error);
      }
    },
  );

  registerGranted(
    "search_move_records",
    {
      title: "Search Move records",
      description:
        "Search bounded move inventory, boxes, spaces, decisions, estimates, plan results, source checks, and the person's Queue. Items/boxes use substring matching up to 120 rows per source, then word/prefix search across existing text fields (up to 50 hits per field), exact box-code lookup, and recent substring hits. Older indexed matches can participate; truncatedBeforeFilter means narrow the query. Cursors page only the bounded candidates. Use filters and cursor instead of asking for a raw move dump.",
      inputSchema: z
        .object({
          moveId: id,
          query: z.string().trim().min(1).max(240).optional(),
          kinds: z
            .array(z.enum(["item", "box", "space", "decision", "estimate", "planResult", "sourceCheck", "queue"]))
            .min(1)
            .max(8)
            .optional(),
          limit: z.number().int().min(1).max(50).default(25),
          cursor: z.string().max(80).optional(),
        })
        .strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (input) => {
      try {
        const verified = convexPrincipal(principal);
        const result = await actionCtx.runQuery(internal.mcpPlanning.searchMoveRecords, {
          ...input, principal: verified, moveId: input.moveId as any,
        });
        const targets = result.records.flatMap(record =>
          record.kind === "item" || record.kind === "box" || record.kind === "space"
            ? [{ id: String(record.id), kind: record.kind as "item" | "box" | "space" }]
            : [],
        );
        const urls = await mainThumbUrls(actionCtx, verified, input.moveId, targets);
        return toolResult({
          ...result,
          records: result.records.map(record => record.kind === "item" || record.kind === "box" || record.kind === "space"
            ? { ...record, mainThumbUrl: urls.get(String(record.id)) ?? null }
            : record),
        });
      } catch (error) {
        return toolError(error);
      }
    },
  );

  registerGranted(
    "get_move_records",
    {
      title: "Get Move records",
      description:
        "Hydrate up to 25 selected move records with permission-filtered detail. Prefer this batch read after search instead of repeatedly fetching one record at a time.",
      inputSchema: z
        .object({
          moveId: id,
          records: z
            .array(
              z
                .object({
                  kind: z.enum(["item", "box", "space", "decision", "estimate", "planResult", "sourceCheck", "queue", "photo"]),
                  id,
                })
                .strict(),
            )
            .min(1)
            .max(25),
        })
        .strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (input) => {
      try {
        return toolResult(
          await actionCtx.runQuery(mcpQueries.getMoveRecords, {
            principal: convexPrincipal(principal),
            moveId: input.moveId as any,
            records: input.records,
          }),
        );
      } catch (error) {
        return toolError(error);
      }
    },
  );

  registerGranted(
    "check_cpsc_recalls",
    {
      title: "Check U.S. CPSC recalls",
      description: "Look up U.S. CPSC safety recalls before packing, selling, or donating. Send only a household product keyword to CPSC. Leave out personal details, move or inventory records, and serial numbers. Returns up to eight notices since the reported date. Searches ten years, or three years if the first response is too large. Verify the exact model on the official notice.",
      inputSchema: z.object({ keyword: z.string() }).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ keyword }) => toolResult(await actionCtx.runAction(internal.cpscRecalls.checkForMcp, {
      keyword,
      principal: convexPrincipal(principal),
    })),
  );

  registerGranted(
    "get_evidence_media",
    {
      title: "Get evidence media",
      description:
        "Return private move photos as native inline image blocks and audio attachments as short-lived private playback links. Filter by explicit photo IDs or one item, box, space, transport, zone, room, or the move. Use detail/full only when fine print matters. Continue with nextCursor and the same filter. totalCount counts visible matches. Set metadataOnly for up to 100 compact receipts per page. Native image delivery is budgeted and includes retry reasons under skipped.",
      inputSchema: z
        .object({
          moveId: id,
          filter: z
            .object({
              photoIds: z.array(id).min(1).max(100).optional(),
              itemId: id.optional(),
              boxId: id.optional(),
              spaceId: id.optional(),
              transportId: id.optional(),
              transportZoneId: id.optional(),
              room: z.string().trim().min(1).max(240).optional(),
              all: z.literal(true).optional(),
            })
            .strict(),
          limit: z.number().int().min(1).max(100).optional(),
          cursor: id.optional(),
          metadataOnly: z.boolean().optional(),
          variant: z.enum(["thumb", "card", "detail", "full"]).default("card"),
        })
        .strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (input) => {
      try {
        const scope = await actionCtx.runQuery(mcpQueries.resolveMoveScope, {
          principal: convexPrincipal(principal),
          moveId: input.moveId as any,
        });
        const result = await actionCtx.runAction((internal as any).mcpToolsImages.getImages, {
          caller: { subject: principal.subject, claims: { client_id: principal.clientId } },
          householdId: scope.householdId,
          moveId: input.moveId,
          filter: input.filter,
          limit: input.limit,
          cursor: input.cursor,
          metadataOnly: input.metadataOnly,
          variant: input.variant,
        });
        return { content: result.__mcpContent };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  // Talk While You Walk: staged frames from a person's walkthrough. Media comes
  // back as short-lived first-party relay URLs, never storage addresses.
  const walkthroughId = z.string().min(1).max(256).regex(/^\S+$/);
  const frameNumber = z.number().int().min(1).max(60);
  const frameNumbers = z.array(frameNumber).min(1).max(60);
  const pageLimit = z.number().int().min(1).max(60).optional();
  const pageCursor = z.string().min(1).max(1024).regex(/^\S+$/).optional();
  const pick = (input: Record<string, unknown>, keys: readonly string[]) =>
    Object.fromEntries(keys.filter((key) => input[key] !== undefined).map((key) => [key, input[key]]));
  registerGranted("walkthrough_get_triage", {
    title: "Get walkthrough triage",
    description: "Read one of the person's Talk While You Walk captures: transcript, room chapters, numbered contact sheets, an audio link and a page of compact frame summaries (★ isManualSnap marks frames the person snapped on purpose). Find walkthroughIds in get_move_brief with a moveId. Continue with nextCursor and the same walkthroughId. Links expire after 10 minutes; call again for fresh ones.",
    inputSchema: z.object({ walkthroughId, cursor: pageCursor, limit: pageLimit }).strict(),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  }, async (input) => {
    try { return toolResult(await actionCtx.runQuery(internal.mcpWalkthroughs.triage, { principal: convexPrincipal(principal), args: pick(input, ["walkthroughId", "cursor", "limit"]) })); }
    catch (error) { return toolError(error); }
  });
  registerGranted("walkthrough_get_frames", {
    title: "Get walkthrough frames",
    description: "Get full-resolution still and 4K label-detail crop links for chosen frame numbers of a walkthrough. unavailableFrameNumbers lists frames already kept, dropped or expired. Continue with nextCursor and the same walkthroughId and frameNumbers.",
    inputSchema: z.object({ walkthroughId, frameNumbers, cursor: pageCursor, limit: pageLimit }).strict(),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  }, async (input) => {
    try { return toolResult(await actionCtx.runQuery(internal.mcpWalkthroughs.frames, { principal: convexPrincipal(principal), args: pick(input, ["walkthroughId", "frameNumbers", "cursor", "limit"]) })); }
    catch (error) { return toolError(error); }
  });

  const attachTo = z.object({
    itemId: id.optional(), boxId: id.optional(), spaceId: id.optional(),
    transportResourceId: id.optional(), transportZoneId: id.optional(),
    room: z.string().trim().min(1).max(240).optional(),
  }).strict();
  const uploadFile = z.object({ attachTo: attachTo.optional(), width: z.number().positive().optional(), height: z.number().positive().optional(), operationId, sizeBytes: z.number().int().positive(), mimeType: z.string(), sha256: z.string(), audioKind: z.enum(["audio", "voicenote"]).optional() }).strict();
  for (const name of ["begin_media_upload", "begin_media_upload_batch"] as const) {
    registerGranted(name, {
      title: "Begin media upload",
      description: "Reserve ordinary private uploads. Supply exact SHA-256 and byte size, plus positive width and height for JPEG, PNG and WebP. When relay.chunks is present, PUT each byte range to uploadUrl with &chunk=<index> and Content-Length. POST {receipts:[...]} in order to uploadUrl, then call finish_media_upload. For small files PUT the whole original. Retain operationId on retries. Batch results contain an independent receipt per file.",
      inputSchema: z.object({ moveId: id, files: z.array(uploadFile) }).strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    }, async input => {
      try { return toolResult(await actionCtx.runAction(internal.aiUploads.begin, { ...input, moveId: input.moveId as any, principal: convexPrincipal(principal), single: name === "begin_media_upload" })); }
      catch (error) { return toolError(error); }
    });
  }
  registerGranted("finish_media_upload", {
    title: "Finish media upload",
    description: "Validate the uploaded original and attach it to the session target. Retry the same session to retrieve the same photoId without adding storage twice.",
    inputSchema: z.object({ uploadSessionId: id, attachTo: attachTo.optional() }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, async input => {
    try { return toolResult(await actionCtx.runAction(internal.aiUploads.finish, { uploadSessionId: input.uploadSessionId as any, attachTo: input.attachTo, principal: convexPrincipal(principal) })); }
    catch (error) { return toolError(error); }
  });

  const chatFile = z.object({
    file_id: z.string().min(1).max(1024),
    download_url: z.string().max(8192),
    file_name: z.string().max(512).optional(),
    mime_type: z.string().max(100).optional(),
    sha256: z.string().max(64).optional(),
  });
  registerGranted("attach_photos", {
    title: "Attach original photos",
    description: "Attach one chat photo with file, or a batch with files, to a move, room, box, item or transport. Public image URLs use mode fetch_url and url. Keep the operationId when retrying. Report success only for lanes with readBack. CHAT_ATTACHMENT_BYTES_UNAVAILABLE gives a signed-in human upload handoff.",
    inputSchema: z.object({
      moveId: id, operationId, attachTo: attachTo.optional(), file: chatFile.optional(),
      files: z.array(chatFile).min(1).max(25).optional(), mode: z.enum(["chat_attachment", "fetch_url"]).optional(),
      url: z.string().max(8192).optional(), sha256: z.string().max(64).optional(),
      mimeType: z.string().max(100).optional(), caption: z.string().max(1000).optional(),
    }).strict(),
    _meta: chatFilesMetadata,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, async input => {
    const fields = pick(input, ["moveId", "attachTo", "operationId", "mode", "file", "files", "url", "sha256", "mimeType", "caption"]);
    return toolResult(await actionCtx.runAction(internal.aiPhotoPull.attach, { ...fields, principal: convexPrincipal(principal) } as any));
  });

  const uploadRef = z.object({ uploadSessionId: id.optional(), batchId: id.optional() }).strict();
  for (const [name, mode, description] of [
    ["upload_status", "status", "Check one session or batch. put_received_awaiting_finish means Moving verified the transfer. See bytesReceived and readBack for each session."],
    ["cancel_upload", "cancel", "Cancel an unfinished session and revoke its PUT. Committed photos remain attached. Check status again if a transfer is active."],
    ["cancel_batch", "cancel", "Cancel unfinished sessions in a batch. Committed photos remain attached. Check each receipt for active transfers."],
    ["close_batch", "close", "Close unfilled slots in a batch or single-session reference. It reports pending verified transfers that still need finish, and complete only if every lane is attached."],
  ] as const) {
    registerGranted(name, {
      title: description.split(".")[0],
      description,
      inputSchema: name === "cancel_upload" ? z.object({ uploadSessionId: id }).strict()
        : name === "cancel_batch" ? z.object({ batchId: id }).strict() : uploadRef,
      annotations: { readOnlyHint: mode === "status", destructiveHint: mode !== "status", idempotentHint: true },
    }, async input => toolResult(await actionCtx.runMutation(internal.aiUploads.lifecycle, {
      principal: convexPrincipal(principal), mode,
      uploadSessionId: input.uploadSessionId, batchId: input.batchId,
    })));
  }

  registerGranted("upload_media_inline", {
    title: "Upload tiny media",
    description: "Add a tiny original as canonical base64 through the same validation and storage allowance as PUT uploads. Supply exact size, SHA-256 and operationId. The whole request must fit the canonical request ceiling.",
    inputSchema: z.object({ moveId: id, input: uploadFile, base64: z.string() }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, async input => {
    try { return toolResult(await actionCtx.runAction(internal.aiUploads.inline, { ...input, moveId: input.moveId as any, principal: convexPrincipal(principal) })); }
    catch (error) { return toolError(error); }
  });

  registerGranted("walkthrough_promote_keepers", {
    title: "Keep walkthrough frames",
    description: "Keep chosen frames (and their detail crops) as ordinary move photos on this move or one of its rooms, boxes or items: recordId is a moveId, spaceId, boxId or itemId from get_move_records. Supply each frame number once. dismissRemaining drops every other staged frame. Retrying the same request is safe.",
    inputSchema: z.object({
      walkthroughId,
      keepers: z.array(z.object({ frameNumber, recordId: z.string().min(1).max(256).regex(/^\S+$/) }).strict()).min(1).max(60),
      dismissRemaining: z.boolean().optional(),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, async (input) => {
    try { return toolResult(await actionCtx.runAction(internal.mcpWalkthroughs.promote, { principal: convexPrincipal(principal), args: pick(input, ["walkthroughId", "keepers", "dismissRemaining"]) })); }
    catch (error) { return toolError(error); }
  });
  registerGranted("walkthrough_dismiss_staging", {
    title: "Drop walkthrough frames",
    description: "Drop chosen staged frames by number. Omit frameNumbers to drop every remaining staged frame, contact sheet, audio track and clip of this walkthrough. Kept frames are never touched.",
    inputSchema: z.object({ walkthroughId, frameNumbers: frameNumbers.optional() }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  }, async (input) => {
    try { return toolResult(await actionCtx.runMutation(internal.mcpWalkthroughs.dismiss, { principal: convexPrincipal(principal), args: pick(input, ["walkthroughId", "frameNumbers"]) })); }
    catch (error) { return toolError(error); }
  });

  registerGranted(
    "save_move_context",
    {
      title: "Save Move context",
      description:
        "Replay-safe route, timing, notes and room updates. Omit to keep values; use null to clear nullable fields.",
      inputSchema: z
        .object({
          moveId: id,
          operationId,
          expectedUpdatedAt: z.number().int().positive().optional(),
          patch: z
            .object({
              title: z.string().trim().min(1).max(240).optional(),
              status: z.enum(["planning", "active", "completed"]).optional(),
              origin: nullableText(500),
              destination: nullableText(500),
              dateStart: nullableText(40),
              dateEnd: nullableText(40),
              distanceMiles: nullableNonnegative,
              travelMinutes: nullableNonnegative,
              notes: nullableText(8_000),
            })
            .strict(),
          spaces: z.array(spaceSchema).max(100).optional(),
          reason,
        })
        .strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (input) => {
      try {
        const requestHash = await sha256({ tool: "save_move_context", ...input, operationId: undefined });
        return toolResult(
          await actionCtx.runMutation(mcpMutations.saveMoveContext, {
            ...input,
            principal: convexPrincipal(principal),
            ...(principal.roomGrantId ? { expectedRoomGrantId: principal.roomGrantId } : {}),
            requestHash,
            moveId: input.moveId as any,
            spaces: input.spaces as any,
          }),
        );
      } catch (error) {
        return toolError(error);
      }
    },
  );

  registerGranted(
    "save_inventory",
    {
      title: "Save inventory",
      description:
        "Create inventory by createKey or correct by itemId and expectedUpdatedAt. Include estimates, review flags and sources.",
      inputSchema: z
        .object({
          moveId: id,
          operationId,
          items: z.array(itemSchema).min(1).max(100),
          reason,
        })
        .strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (input) => {
      try {
        const requestHash = await sha256({ tool: "save_inventory", ...input, operationId: undefined });
        return toolResult(
          await actionCtx.runMutation(mcpMutations.saveInventory, {
            ...input,
            principal: convexPrincipal(principal),
            requestHash,
            moveId: input.moveId as any,
            items: input.items as any,
          }),
        );
      } catch (error) {
        return toolError(error);
      }
    },
  );

  registerGranted(
    "save_planning_record",
    {
      title: "Save planning record",
      description:
        "Save one decision, estimate, plan result or source check by stableKey. Use expectedVersion for corrections.",
      inputSchema: z
        .object({
          moveId: id,
          operationId,
          record: planningRecordSchema,
          reason,
        })
        .strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (input) => {
      try {
        const requestHash = await sha256({ tool: "save_planning_record", ...input, operationId: undefined });
        return toolResult(
          await actionCtx.runMutation(mcpMutations.savePlanningRecord, {
            ...input,
            principal: convexPrincipal(principal),
            requestHash,
            moveId: input.moveId as any,
            record: input.record as any,
          }),
        );
      } catch (error) {
        return toolError(error);
      }
    },
  );

  registerGranted(
    "save_complete_result",
    {
      title: "Save complete Move result",
      description:
        "Atomically save a readable result, related records and optional Queue completion. Reuse operationId on retry.",
      inputSchema: z
        .object({
          moveId: id,
          operationId,
          resultKey: z.string().trim().min(1).max(160),
          title: z.string().trim().min(1).max(240),
          summary: z.string().trim().min(1).max(2_000),
          body: z.string().trim().min(1).max(20_000),
          status: recordStatus.optional(),
          confidence: confidence.optional(),
          items: z.array(itemSchema).max(100).optional(),
          spaces: z.array(spaceSchema).max(100).optional(),
          decisions: z.array(planningRecordSchema).max(30).optional(),
          estimates: z.array(planningRecordSchema).max(30).optional(),
          planSections: z.array(planningRecordSchema).max(30).optional(),
          sourceChecks: z.array(sourceCheckSchema).max(30).optional(),
          relatedQueueItemId: id.optional(),
          // The one-call finish: save the work and close the handoff in the
          // same approval, so a completed job is not two separate asks.
          completeQueueItem: z.boolean().optional(),
          reason,
        })
        .strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (input) => {
      try {
        const requestHash = await sha256({ tool: "save_complete_result", ...input, operationId: undefined });
        return toolResult(
          await actionCtx.runMutation(mcpMutations.saveCompleteResult, {
            ...input,
            principal: convexPrincipal(principal),
            ...(principal.roomGrantId ? { expectedRoomGrantId: principal.roomGrantId } : {}),
            requestHash,
            moveId: input.moveId as any,
            items: input.items as any,
            spaces: input.spaces as any,
            decisions: input.decisions as any,
            estimates: input.estimates as any,
            planSections: input.planSections as any,
            sourceChecks: input.sourceChecks as any,
            relatedQueueItemId: input.relatedQueueItemId as any,
          }),
        );
      } catch (error) {
        return toolError(error);
      }
    },
  );

  // The shared Feedback Kit tool. Its listed name, description and JSON
  // Schema are the kit's own (`sendFeedbackTool`); Zod still validates every
  // call and refuses unknown keys. The action derives the sender from the
  // verified principal and re-checks the grant and account on every call.
  {
    const { kind, message, replyEmail } = sendFeedbackTool.inputSchema.properties;
    const feedbackInput = z
      .object({
        kind: z.enum(kind.enum),
        message: z.string().min(message.minLength).max(message.maxLength),
        replyEmail: z.string().max(replyEmail.maxLength).optional(),
      })
      .strict();
    const standard = feedbackInput["~standard"];
    registerGranted(
      "send_feedback",
      {
        title: "Send feedback",
        description: sendFeedbackTool.description,
        inputSchema: {
          "~standard": {
            ...standard,
            jsonSchema: {
              ...standard.jsonSchema,
              input: () => structuredClone(sendFeedbackTool.inputSchema),
            },
          },
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      },
      async (input: { kind: string; message: string; replyEmail?: string }) =>
        toolResult(
          await actionCtx.runAction((internal as any).feedbackHub.submitFromMcp, {
            principal: convexPrincipal(principal),
            kind: input.kind,
            message: input.message,
            ...(input.replyEmail === undefined ? {} : { replyEmail: input.replyEmail }),
          }),
        ),
    );
  }

  registerGranted(
    "add_queue_item",
    {
      title: "Add to Queue",
      description:
        "Explicit addedBy is required: ai_on_request for requested work, ai_suggestion for your own work idea. Missing/uncertain authorization is a suggestion. Domain draft edits remain AI proposals on their records.",
      inputSchema: z
        .object({
          moveId: id,
          directive: z.string(),
          addedBy: z.enum(["ai_on_request", "ai_suggestion"]).optional(),
          reason: z.string().optional(),
          options: z.array(z.string()).max(26).optional(),
          evidence: z.string().optional(),
          fromRecord: z
            .object({
              type: z.string(),
              id: z.string(),
              label: z.string().optional(),
            })
            .optional(),
          operationId: z.string(),
        })
        .strict(),
      annotations: { readOnlyHint: false },
    },
    async (input) => {
      try {
        return toolResult(
          await actionCtx.runMutation(
            (internal as any).mcpQueueWork.addQueueItem,
            { ...input, principal: convexPrincipal(principal) },
          ),
        );
      } catch (error) {
        return toolError(error);
      }
    },
  );
  registerGranted(
    "list_queue_suggestions",
    {
      title: "Read AI suggestions",
      description:
        "Read your person's open suggestions, or archived decisions with dismissal reasons and withdrawals.",
      inputSchema: z
        .object({ moveId: id, archived: z.boolean().optional(), cursor: z.string().optional(), limit: z.number().int().min(1).max(100).optional() })
        .strict(),
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        return toolResult(
          await actionCtx.runQuery(
            (internal as any).mcpQueueWork.listSuggestions,
            { ...input, principal: convexPrincipal(principal) },
          ),
        );
      } catch (error) {
        return toolError(error);
      }
    },
  );
  registerGranted(
    "withdraw_queue_suggestion",
    {
      title: "Withdraw your suggestion",
      description:
        "Withdraw only your own suggestion before the person acts. Only the person can accept or dismiss.",
      inputSchema: z
        .object({
          moveId: id,
          queueItemId: id,
          expectedVersion: z.number(),
          operationId: z.string(),
          reason: z.string().optional(),
        })
        .strict(),
      annotations: { readOnlyHint: false },
    },
    async (input) => {
      try {
        return toolResult(
          await actionCtx.runMutation(
            (internal as any).mcpQueueWork.withdrawSuggestion,
            { ...input, principal: convexPrincipal(principal) },
          ),
        );
      } catch (error) {
        return toolError(error);
      }
    },
  );
  // --- Queue workflow -----------------------------------------------------
  // The loop that makes a connection useful: see what is waiting, take it,
  // ask if something is genuinely unclear, and hand back a finished result.

  registerGranted(
    "list_queue_work",
    {
      title: "List Queue work waiting for your AI",
      description:
        "Return only the handoffs this person has actually accepted and left Waiting for your AI on one move, each with the version to claim it with. Items flagged Needs your input are waiting on the person and are not listed.",
      inputSchema: z
        .object({
          moveId: id,
          includeMine: z.boolean().optional(),
          limit: z.number().int().min(1).max(25).default(10),
        })
        .strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (input) => {
      try {
        return toolResult(
          await actionCtx.runQuery((internal as any).mcpQueueWork.listQueueWork, {
            ...input,
            principal: convexPrincipal(principal),
            moveId: input.moveId as any,
          }),
        );
      } catch (error) {
        return toolError(error);
      }
    },
  );

  registerGranted(
    "claim_queue_work",
    {
      title: "Claim Queue work",
      description:
        "Take one waiting handoff so the person can see it is being worked and no other AI picks it up. Claims lease for 15 minutes and renew by working; echo the expectedVersion from list_queue_work.",
      inputSchema: z
        .object({
          moveId: id,
          queueItemId: id,
          expectedVersion: z.number().int().min(1),
          operationId,
          nextStep: z.string().trim().min(3).max(500),
        })
        .strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (input) => {
      try {
        return toolResult(
          await actionCtx.runMutation((internal as any).mcpQueueWork.claimQueueWork, {
            ...input,
            principal: convexPrincipal(principal),
            moveId: input.moveId as any,
            queueItemId: input.queueItemId as any,
          }),
        );
      } catch (error) {
        return toolError(error);
      }
    },
  );

  registerGranted(
    "release_queue_work",
    {
      title: "Release Queue work",
      description:
        "Hand a claimed handoff back to Waiting for your AI without pretending it is finished. Use this when you cannot complete it and the person does not need to do anything.",
      inputSchema: z
        .object({
          moveId: id,
          queueItemId: id,
          expectedVersion: z.number().int().min(1),
          operationId,
          reason,
        })
        .strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (input) => {
      try {
        return toolResult(
          await actionCtx.runMutation((internal as any).mcpQueueWork.releaseQueueWork, {
            ...input,
            principal: convexPrincipal(principal),
            moveId: input.moveId as any,
            queueItemId: input.queueItemId as any,
          }),
        );
      } catch (error) {
        return toolError(error);
      }
    },
  );

  registerGranted(
    "ask_queue_question",
    {
      title: "Raise the Needs your input flag",
      description:
        "Raise the Needs your input flag with one specific question (state unchanged), releasing your claim. Prefer this over guessing or saving a result built on an assumption. Ask for the smallest thing that unblocks the work.",
      inputSchema: z
        .object({
          moveId: id,
          queueItemId: id,
          expectedVersion: z.number().int().min(1),
          operationId,
          question: z.string().trim().min(5).max(2_000),
        })
        .strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (input) => {
      try {
        return toolResult(
          await actionCtx.runMutation((internal as any).mcpQueueWork.askQueueQuestion, {
            ...input,
            principal: convexPrincipal(principal),
            moveId: input.moveId as any,
            queueItemId: input.queueItemId as any,
          }),
        );
      } catch (error) {
        return toolError(error);
      }
    },
  );

  registerGranted(
    "complete_queue_work",
    {
      title: "Complete Queue work",
      description:
        "Mark a claimed handoff Done with its result summary and references. Use this when the result was already saved; save_complete_result with completeQueueItem does both in one approval.",
      inputSchema: z
        .object({
          moveId: id,
          queueItemId: id,
          expectedVersion: z.number().int().min(1),
          operationId,
          resultSummary: z.string().trim().min(1).max(4_000),
          resultRefs: z
            .array(
              z
                .object({
                  type: z.string().trim().min(1).max(80),
                  id,
                  label: z.string().trim().max(200).optional(),
                })
                .strict(),
            )
            .max(20)
            .optional(),
        })
        .strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (input) => {
      try {
        return toolResult(
          await actionCtx.runMutation((internal as any).mcpQueueWork.completeQueueWork, {
            ...input,
            principal: convexPrincipal(principal),
            moveId: input.moveId as any,
            queueItemId: input.queueItemId as any,
            resultRefs: input.resultRefs as any,
          }),
        );
      } catch (error) {
        return toolError(error);
      }
    },
  );

  // Queue 2.0 pulse. Registered outside registerGranted so no grant-use
  // receipt, telemetry or scheduler call can follow it; the /mcp handler
  // also answers single calls before its connection touch.
  if (granted.has(QUEUE_PULSE_SCOPE)) {
    server.registerTool(
      QUEUE2_PULSE_TOOL.name,
      {
        title: "Queue pulse",
        description: QUEUE2_PULSE_TOOL.description,
        inputSchema: queuePulseInput,
        annotations: { ...QUEUE2_PULSE_TOOL.annotations },
      },
      async (input: { watchHandle?: string }) => {
        try {
          return queuePulseToolResult(await readQueuePulseForMcp(actionCtx, principal.subject, principal.clientId, input.watchHandle));
        } catch {
          return queuePulseToolResult({ ok: false, error: "not_ready" });
        }
      },
    );
  }

  registerGranted(
    "archive_move_records",
    {
      title: "Archive or restore Move records",
      description:
        "Reversibly retire belongings, boxes, rooms, or planning records that turned out to be wrong, or restore ones already archived. Returns a per-record result. This never permanently deletes anything.",
      inputSchema: z
        .object({
          moveId: id,
          operationId,
          action: z.enum(["archive", "restore"]),
          records: z
            .array(
              z
                .object({
                  kind: z.enum(["item", "box", "space", "planningRecord"]),
                  id,
                })
                .strict(),
            )
            .min(1)
            .max(50),
          reason,
        })
        .strict(),
      annotations: {
        readOnlyHint: false,
        // Reversible, but a person should still be told it changes what they see.
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    async (input) => {
      try {
        return toolResult(
          await actionCtx.runMutation((internal as any).mcpArchive.archiveMoveRecords, {
            ...input,
            principal: convexPrincipal(principal),
            ...(principal.roomGrantId ? { expectedRoomGrantId: principal.roomGrantId } : {}),
            moveId: input.moveId as any,
          }),
        );
      } catch (error) {
        return toolError(error);
      }
    },
  );

  return server;
}

async function handleMcp(actionCtx: ActionCtx, request: Request) {
  // The third outcome: unconfigured. A missing or malformed environment
  // variable is our fault, not the caller's, and an uncaught throw here is a
  // Convex 500 that a client reads as "this server is broken" with no idea
  // whether to retry. Say so in the same shape as an outage, because to a
  // client that is exactly what it is.
  let resource: URL;
  let issuer: URL;
  try {
    resource = requiredUrl("MCP_RESOURCE_URL");
    issuer = requiredUrl("CLERK_JWT_ISSUER_DOMAIN");
  } catch (error) {
    console.error(
      `[MCP] The endpoint is not configured: ${
        error instanceof Error ? error.message : "unknown"
      }`,
    );
    return serviceUnavailable(
      "This Assist With Moving endpoint is not configured yet. Try again shortly.",
    );
  }
  const url = new URL(request.url);
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers":
          ["authorization", "content-type", "mcp-protocol-version", "mcp-method", "mcp-name", ...REPORTED_MODEL_HEADERS].join(","),
        "Access-Control-Allow-Methods": "POST,OPTIONS",
      },
    });
  }
  if (url.pathname === "/.well-known/oauth-protected-resource/mcp") {
    return request.method === "GET"
      ? protectedResourceMetadata(resource, issuer)
      : new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
  }
  if (url.pathname !== "/mcp") return new Response("Not found", { status: 404 });
  if (request.method !== "POST") {
    return new Response("Method not allowed", {
      status: 405,
      headers: { Allow: "POST,OPTIONS" },
    });
  }
  const auth = await verifyOAuth(request, resource, issuer);
  if (auth instanceof Response) return auth;
  const subject = auth.extra?.subject;
  const principalIssuer = auth.extra?.issuer;
  if (typeof subject !== "string" || typeof principalIssuer !== "string") {
    return challenge(resource);
  }
  let body: ArrayBuffer | null;
  try {
    body = Number(request.headers.get("content-length")) > MAX_MCP_REQUEST_BYTES
      ? null
      : await request.arrayBuffer();
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error: the request body could not be read" } }, { status: 400 });
  }
  if (!body || body.byteLength > MAX_MCP_REQUEST_BYTES) {
    return new Response(
      JSON.stringify({
        error: "request_too_large",
        error_description: "Assist With Moving MCP requests are limited to 512 KiB.",
      }),
      {
        status: 413,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      },
    );
  }
  let envelope;
  try {
    envelope = JSON.parse(new TextDecoder().decode(body));
  } catch {
    const isJson = isJsonContentType(request.headers.get("content-type"));
    const error = isJson
      ? { code: -32700, message: "Parse error: the request body is not valid JSON" }
      : { code: -32000, message: "Unsupported Media Type: Content-Type must be application/json" };
    return Response.json({ jsonrpc: "2.0", id: null, error }, { status: isJson ? 400 : 415 });
  }
  const initializeName = envelope?.method === "initialize" ? envelope.params?.clientInfo?.name : undefined;
  const registeredName = auth.extra?.clientName;
  const declaredClientName = typeof registeredName === "string" ? registeredName.slice(0, 160) : typeof initializeName === "string" ? initializeName.slice(0, 160) : undefined;

  // Metadata-document first, dynamic registration as the labelled fallback.
  // A client id that claims to be a metadata document and fails to validate is
  // refused outright — degrading it to the fallback would let a bad document
  // buy the easier path.
  let identity: Pick<
    VerifiedPrincipal,
    "clientId" | "clientName" | "registrationMethod" | "metadataDigest"
  >;
  let grantedScopes: MovingScope[] = [];
  let roomGrantId: string | undefined;
  let lastUsedAt: number | null = null;
  let connectionState: { status: string; changedAt?: number | null; expiresAt?: number | null } | undefined;
  try {
    // Validate required client metadata before any issuance or binding. The
    // mutation below re-reads current history atomically after network I/O.
    identity = await resolveClientIdentity(auth.clientId, {
      declaredClientName,
      fetchMetadata: (metadataClientId) =>
        actionCtx.runAction((internal as any).mcpClientMetadata.fetchDocument, {
          clientId: metadataClientId,
        }),
    });
    const clientId = identity.clientId;
    // queue_pulse is answered here, before the connection touch below and
    // before the SDK's tool layer, so a pulse read performs zero writes.
    const pulse = queuePulseCall(envelope);
    if (pulse) return serveQueuePulse(actionCtx, subject, clientId, pulse);
    try {
      const lookup = () => actionCtx.runQuery(internal.aiGrants.grantsForPrincipal, { subject, clientId });
      let access = await lookup();
      if (access.needsConnectionTouch || envelope?.method === "initialize") {
        await actionCtx.runMutation(internal.aiGrants.touchLegacyConnection, {
          subject, clientId, clientName: identity.clientName ?? declaredClientName,
        });
        access = await lookup();
      }
      grantedScopes = access.scopes;
      roomGrantId = access.grants?.[0]?.grantId;
      lastUsedAt = access.lastUsedAt;
      connectionState = access.connectionState;
    } catch (error) {
      console.error("[MCP] Could not read product grants", error);
      connectionState = { status: "lookup-unavailable" };
    }
  } catch (error) {
    if (error instanceof ClientIdentityError) {
      return new Response(
        JSON.stringify({
          error: "invalid_client",
          error_description: error.message,
          reason: error.reason,
        }),
        {
          status: 401,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "WWW-Authenticate": `Bearer realm="assistwithmoving", error="invalid_client", error_description="${error.message}", resource_metadata="${resourceMetadataUrl(resource)}"`,
          },
        },
      );
    }
    throw error;
  }

  const normalized = normalizeMovingToolCall(envelope);
  const reportedModel = normalized?.method === "tools/call"
    ? readReportedModel(normalized.params?._meta, normalized._meta, request.headers)
    : undefined;
  if (normalized !== envelope && request.headers.get("mcp-name") === envelope.params.name) {
    const headers = new Headers(request.headers);
    headers.set("mcp-name", normalized.params.name);
    headers.delete("content-length");
    request = new Request(request.url, { method: request.method, headers, signal: request.signal });
  }
  const handler = createMcpHandler(
    () =>
      createMovingServer(
        actionCtx,
        {
          issuer: principalIssuer,
          subject,
          clientId: identity.clientId,
          clientName: identity.clientName ?? declaredClientName,
          registrationMethod: identity.registrationMethod,
          metadataDigest: identity.metadataDigest,
          roomGrantId,
        },
        grantedScopes,
        connectionState,
        { lastUsedAt, telemetry: true, reportedModel, textOnly: normalized?.params?._meta?.["movingmanifest.com/textOnly"] === true },
      ).server,
    {
      legacy: "stateless",
      responseMode: "json",
      maxRequestBodySize: MAX_MCP_REQUEST_BYTES,
      onerror: (error) => console.error("[MCP] Protocol error", error),
    },
  );
  // The SDK can route both protocol eras without re-reading the consumed body.
  const started = Date.now();
  const response = await handler.fetch(request, { authInfo: auth, parsedBody: normalized });
  const power = normalized?.method === "tools/call" && typeof normalized.params?.name === "string" ? scopeForTool(normalized.params.name) : null;
  // Filtered tools remain discoverable through describe_connection. A client
  // with a cached catalogue must receive the real missing-power recovery,
  // rather than the SDK's generic unknown-tool error.
  if (power && !grantedScopes.includes(power) && response.headers.get("content-type")?.includes("application/json")) {
    const reply = await response.clone().json().catch(() => null);
    if (reply?.error) {
      const tool = STATELESS_MOVING_TOOL_NAMES.find((name) => name === normalized?.params?.name);
      if (tool) await recordToolTelemetry(actionCtx, identity, tool, started, "refused", reportedModel);
      reply.error.message = `Missing power ${power}. Only the person can restore it at https://movingmanifest.com/settings/ai.`;
      reply.error.data = { missingPower: power, reason: connectionState?.status ?? "power removed", settings: "https://movingmanifest.com/settings/ai" };
      return new Response(JSON.stringify(reply), { status: response.status, headers: response.headers });
    }
  }
  return movingToolListResponse(response, envelope);
}

/**
 * The request-level guards, exported so they can be tested as behaviour.
 *
 * `createMovingServer` gives tests the tool layer, but the checks that run
 * *before* it — the 512 KiB body cap, the method and path gates, the OAuth
 * challenge, and client-identity resolution — lived only inside `handleMcp` and
 * were therefore unreachable. The body cap in particular was completely
 * untested. Exporting the handler keeps the route wiring below unchanged while
 * letting a test drive the real ordering rather than re-implementing it.
 */
export { handleMcp as handleMcpRequestForTests, MAX_MCP_REQUEST_BYTES };

export function registerMcpRoutes(http: HttpRouter) {
  http.route({ path: "/mcp", method: "POST", handler: httpAction(handleMcp) });
  http.route({ path: "/mcp", method: "OPTIONS", handler: httpAction(handleMcp) });
  http.route({
    path: "/.well-known/oauth-protected-resource/mcp",
    method: "GET",
    handler: httpAction(handleMcp),
  });
  http.route({
    path: "/.well-known/oauth-protected-resource/mcp",
    method: "OPTIONS",
    handler: httpAction(handleMcp),
  });
}
