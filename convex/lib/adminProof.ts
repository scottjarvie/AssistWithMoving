import { v } from "convex/values";

export const adminProofArgs = { adminProof: v.optional(v.string()) };
export const ADMIN_PROOF_LIFETIME_MS = 120_000;
const encoder = new TextEncoder();

async function proofKey() {
  const secret = process.env.CLERK_SECRET_KEY;
  if (!secret) return null;
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

function proofMessage(subject: string, sessionId: string, expiresAt: number) {
  return encoder.encode(JSON.stringify(["moving:live-admin:v1", subject, sessionId, expiresAt]));
}

/** Called by the live Clerk action after it has checked the account. */
export async function signAdminProof(subject: string, sessionId: string, now = Date.now()) {
  const key = await proofKey();
  if (!key) return null;
  const expiresAt = now + ADMIN_PROOF_LIFETIME_MS;
  const signature = await crypto.subtle.sign("HMAC", key, proofMessage(subject, sessionId, expiresAt));
  const tag = Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { proof: `${expiresAt}.${tag}`, expiresAt };
}

export async function verifyAdminProof(subject: string, sessionId: unknown, proof?: string) {
  if (typeof sessionId !== "string" || proof?.length !== 78) return false;
  const match = /^(\d{13})\.([a-f0-9]{64})$/.exec(proof);
  if (!match) return false;
  const expiresAt = Number(match[1]);
  const now = Date.now();
  if (expiresAt <= now || expiresAt > now + ADMIN_PROOF_LIFETIME_MS) return false;
  const key = await proofKey();
  if (!key) return false;
  const signature = Uint8Array.from(match[2].match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
  return crypto.subtle.verify("HMAC", key, signature, proofMessage(subject, sessionId, expiresAt));
}
