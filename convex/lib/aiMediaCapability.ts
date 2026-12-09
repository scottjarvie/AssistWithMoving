import { EncryptJWT, jwtDecrypt, type JWTPayload } from "jose";
import { assertNoProviderAddress, ownOrigin, planRelayChunks, RELAY_CHUNK_BYTES } from "./media/upload-contract";

type Purpose = "display" | "rest-put" | "relay-chunk";

async function capabilityKey(purpose: Purpose) {
  const secret = process.env.MEDIA_RELAY_SECRET ?? process.env.B2_APPLICATION_KEY;
  if (!secret) throw new Error("Media delivery is unavailable.");
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({
    name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32),
    info: new TextEncoder().encode(`moving:media:${purpose}:v1`),
  }, material, 256);
  return new Uint8Array(bits);
}

export async function signMediaCapability(purpose: Purpose, claims: JWTPayload, expiresAt: number) {
  return new EncryptJWT(claims)
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setAudience(purpose)
    .setExpirationTime(Math.floor(expiresAt / 1000))
    .encrypt(await capabilityKey(purpose));
}

export async function readMediaCapability(purpose: Purpose, token: string) {
  const { payload } = await jwtDecrypt(token, await capabilityKey(purpose), {
    audience: purpose, keyManagementAlgorithms: ["dir"], contentEncryptionAlgorithms: ["A256GCM"],
    requiredClaims: ["exp"],
  });
  return payload;
}

function storageHosts() {
  const endpoint = process.env.B2_ENDPOINT;
  return endpoint ? [new URL(endpoint.includes("://") ? endpoint : `https://${endpoint}`).hostname] : [];
}

export function assertAiMediaReply(reply: unknown) {
  assertNoProviderAddress(JSON.stringify(reply), storageHosts());
}

export function aiMediaUrl(path: string) {
  return new URL(path, ownOrigin(process.env.APP_URL ?? "https://movingmanifest.com", storageHosts()));
}

export function relayInstructions(sizeBytes: number) {
  if (sizeBytes <= RELAY_CHUNK_BYTES) return undefined;
  return {
    chunks: planRelayChunks(sizeBytes),
    putQuery: "chunk=<index>",
    commitMethod: "POST" as const,
    commitBody: { receipts: ["<receipt returned by each chunk PUT, in order>"] },
  };
}
