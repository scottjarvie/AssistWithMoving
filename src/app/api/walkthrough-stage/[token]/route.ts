import { getAdminSessionToken } from "@/lib/admin/session";
import { localPublicAuthEnabled } from "@/lib/localLiveAuth";

/**
 * First-party relay for staged walkthrough media. The token names an asset,
 * never a storage location. Convex re-checks the person's session (gallery)
 * or the AI connection's live grant (MCP) on every fetch.
 */
export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  const headers = new Headers({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
  if (localPublicAuthEnabled()) return new Response(null, { status: 503, headers });
  const base = process.env.CONVEX_HTTP_ACTIONS_URL ?? process.env.NEXT_PUBLIC_CONVEX_URL?.replace(/\.convex\.cloud$/, ".convex.site");
  if (!base) return new Response(null, { status: 503, headers });
  const { token } = await context.params;
  if (!token || token.length > 2_048) return new Response(null, { status: 404, headers });
  const url = new URL("/walkthrough-stage", base);
  url.searchParams.set("token", token);
  // A gallery token only opens with the same person's own signed-in session.
  const session = await getAdminSessionToken();
  const response = await fetch(url, {
    headers: session ? { Authorization: `Bearer ${session}` } : {},
    cache: "no-store",
    redirect: "error",
  });
  for (const name of ["content-type", "content-length", "content-disposition"]) {
    const value = response.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return new Response(response.ok ? response.body : null, { status: response.ok ? 200 : 404, headers });
}
