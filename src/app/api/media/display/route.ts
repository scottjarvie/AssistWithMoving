import { localPublicAuthEnabled } from "@/lib/localLiveAuth";

export async function GET(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
  const base = process.env.CONVEX_HTTP_ACTIONS_URL ?? process.env.NEXT_PUBLIC_CONVEX_URL?.replace(/\.convex\.cloud$/, ".convex.site");
  if (localPublicAuthEnabled() || !base) return new Response(null, { status: 503, headers });
  const target = new URL("/media/display", base);
  const token = new URL(request.url).searchParams.get("token");
  if (!token) return new Response(null, { status: 404, headers });
  target.searchParams.set("token", token);
  const response = await fetch(target, { cache: "no-store", redirect: "error" });
  const type = response.headers.get("Content-Type");
  if (type) headers.set("Content-Type", type);
  return new Response(response.body, { status: response.status, headers });
}
