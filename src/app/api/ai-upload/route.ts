import { RELAY_CHUNK_BYTES } from "../../../../convex/lib/media/upload-contract";
import { localPublicAuthEnabled } from "@/lib/localLiveAuth";

async function forward(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store", "Content-Type": "application/json" });
  const base = process.env.CONVEX_HTTP_ACTIONS_URL ?? process.env.NEXT_PUBLIC_CONVEX_URL?.replace(/\.convex\.cloud$/, ".convex.site");
  if (localPublicAuthEnabled() || !base) return new Response(null, { status: 503, headers });
  const length = request.headers.get("content-length");
  const maximum = request.method === "POST" ? 64 * 1024 : RELAY_CHUNK_BYTES;
  if (length && (!/^\d+$/.test(length) || Number(length) > maximum)) {
    return Response.json({ error: { code: "REQUEST_TOO_LARGE", message: "Use the upload chunk plan." } }, { status: 413, headers });
  }
  const target = new URL("/ai-upload", base);
  target.search = new URL(request.url).search;
  const forwarded = new Headers();
  if (length) forwarded.set("Content-Length", length);
  const response = await fetch(target, {
    method: request.method, headers: forwarded, body: request.body, duplex: "half",
    redirect: "error", cache: "no-store",
  } as RequestInit);
  return new Response(response.body, { status: response.status, headers });
}

export const PUT = forward;
export const POST = forward;
