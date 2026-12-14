import { localPublicAuthEnabled } from "@/lib/localLiveAuth";

async function forward(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store", "Content-Type": "application/json" });
  const base = process.env.CONVEX_HTTP_ACTIONS_URL ?? process.env.NEXT_PUBLIC_CONVEX_URL?.replace(/\.convex\.cloud$/, ".convex.site");
  const unavailable = () => Response.json({ error: { code: "unavailable", message: "Upload service unavailable. Keep the original and retry." } }, { status: 503, headers });
  if (localPublicAuthEnabled() || !base) return unavailable();
  const length = request.headers.get("content-length");
  const forwarded = new Headers();
  if (length) forwarded.set("Content-Length", length);
  const contentType = request.headers.get("content-type");
  if (contentType) forwarded.set("Content-Type", contentType);
  try {
    const target = new URL("/ai-upload", base);
    target.search = new URL(request.url).search;
    const response = await fetch(target, {
      method: request.method, headers: forwarded, body: request.body, duplex: "half",
      redirect: "error", cache: "no-store",
    } as RequestInit);
    return new Response(response.body, { status: response.status, headers });
  } catch {
    return unavailable();
  }
}

export const PUT = forward;
export const POST = forward;
