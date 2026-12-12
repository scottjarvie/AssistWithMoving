// Prerendered marketing pages that never read the session on the server.
// The proxy skips Clerk for exactly these paths: an anonymous visit saves the
// middleware's auth work, and a returning browser with an expired session
// token is not bounced through Clerk's handshake redirect before the first
// byte. Sign-in state on these pages is loaded in the browser instead (see
// PublicAccount). Never add a protected, auth, API, MCP, share or admin path,
// or /ai/start, which mounts Clerk on the page.
const publicStaticPages = new Set([
  "/",
  "/about",
  "/ai",
  "/ai/ideas",
  "/api",
  "/claims-inventory",
  "/faq",
  "/features",
  "/feedback",
  "/mcp/guide",
  "/pcs-moving",
  "/privacy",
  "/support",
  "/terms",
  "/updates",
]);

export function isPublicStaticPage(pathname: string): boolean {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return publicStaticPages.has(normalized);
}
