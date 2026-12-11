/**
 * First-party capability URLs for Talk While You Walk staging media.
 *
 * A token is `base64url(claims).base64url(HMAC-SHA256(claims))`. The claims name
 * an asset row, a variant and the reader it was minted for, plus an expiry.
 * They never carry a storage id, bucket, endpoint, object key or version, and
 * possession alone is never enough: the relay re-reads the live owner, move
 * access, connection grant and staging state on every fetch before it streams
 * a byte (`convex/walkthroughRelay.ts`).
 */
export type WalkthroughStageVariant = "still" | "crop" | "sheet" | "audio";

export type WalkthroughStageClaims =
  | { p: "web"; a: string; v: WalkthroughStageVariant; u: string; e: number }
  | { p: "mcp"; a: string; v: WalkthroughStageVariant; s: string; i: string; c: string; e: number };

/** An AI fetches soon after reading the payload; a person's gallery stays open longer. */
/** Relay links never outlive ten minutes; callers ask again for fresh ones. */
export const MCP_STAGE_URL_TTL_MS = 10 * 60_000;
export const WEB_STAGE_URL_TTL_MS = 10 * 60_000;
const MAX_TOKEN_CHARS = 2_048;
const VARIANTS = new Set<WalkthroughStageVariant>(["still", "crop", "sheet", "audio"]);

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(value: string) {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) throw new Error("Malformed token.");
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function signingKey(secretOverride?: string) {
  const secret = secretOverride ?? process.env.MEDIA_RELAY_SECRET ?? process.env.B2_APPLICATION_KEY;
  if (!secret) throw new Error("Walkthrough media delivery is unavailable.");
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({
    name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32),
    info: new TextEncoder().encode("moving:walkthrough-stage:v1"),
  }, material, 256);
  return crypto.subtle.importKey("raw", bits, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function signWalkthroughStageToken(claims: WalkthroughStageClaims, secret?: string) {
  const body = base64url(new TextEncoder().encode(JSON.stringify(claims)));
  const signature = await crypto.subtle.sign("HMAC", await signingKey(secret), new TextEncoder().encode(body));
  return `${body}.${base64url(new Uint8Array(signature))}`;
}

/** Verifies the signature (constant time) and expiry. Returns null for any defect. */
export async function readWalkthroughStageToken(token: string, now: number, secret?: string): Promise<WalkthroughStageClaims | null> {
  try {
    if (!token || token.length > MAX_TOKEN_CHARS) return null;
    const [body, signature, extra] = token.split(".");
    if (!body || !signature || extra !== undefined) return null;
    const valid = await crypto.subtle.verify(
      "HMAC", await signingKey(secret), fromBase64url(signature), new TextEncoder().encode(body),
    );
    if (!valid) return null;
    const claims = JSON.parse(new TextDecoder().decode(fromBase64url(body))) as Record<string, unknown>;
    if (typeof claims.a !== "string" || !VARIANTS.has(claims.v as WalkthroughStageVariant)) return null;
    if (typeof claims.e !== "number" || !Number.isFinite(claims.e) || claims.e <= now) return null;
    if (claims.p === "web" && typeof claims.u === "string") return claims as WalkthroughStageClaims;
    if (claims.p === "mcp" && typeof claims.s === "string" && typeof claims.i === "string" && typeof claims.c === "string") {
      return claims as WalkthroughStageClaims;
    }
    return null;
  } catch {
    return null;
  }
}

/** The path both readers fetch from. The canonical origin is applied by the caller. */
export function walkthroughStagePath(token: string) {
  return `/api/walkthrough-stage/${token}`;
}
