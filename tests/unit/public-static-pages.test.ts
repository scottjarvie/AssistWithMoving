import { describe, expect, it } from "vitest";

import { hasClerkSessionHint } from "@/lib/clerk-session-hint";
import { isPublicStaticPage } from "@/lib/public-static-pages";

describe("public static pages skip Clerk in the proxy", () => {
  it("covers the prerendered marketing pages", () => {
    for (const path of ["/", "/features", "/ai", "/ai/ideas", "/faq", "/support", "/feedback", "/privacy", "/terms", "/about", "/updates", "/mcp/guide", "/api", "/pcs-moving", "/claims-inventory", "/faq/"]) {
      expect(isPublicStaticPage(path), path).toBe(true);
    }
  });

  it("never covers protected, auth, API, MCP, share, admin or Clerk-mounting routes", () => {
    for (const path of [
      "/app", "/app/moves", "/app/queue", "/settings", "/settings/ai", "/admin", "/admin/users", "/suggestions",
      "/sign-in", "/sign-up", "/sign-in/factor-one", "/ai/start", "/share/abc",
      "/api/feedback", "/api/mcp", "/api/queue/pulse", "/api/v1/moves", "/mcp", "/mcp/connect",
      "/__clerk/v1/client", "/features/extra", "//", "/FAQ",
    ]) {
      expect(isPublicStaticPage(path), path).toBe(false);
    }
  });
});

describe("Clerk session hint (a download hint, never an auth check)", () => {
  it("is set by a session cookie or a non-zero client_uat, plain or suffixed", () => {
    expect(hasClerkSessionHint("__session=abc")).toBe(true);
    expect(hasClerkSessionHint("theme=dark; __session_Xy-1=abc")).toBe(true);
    expect(hasClerkSessionHint("__client_uat=1733961234")).toBe(true);
    expect(hasClerkSessionHint("a=1; __client_uat_AbC=1733961234; b=2")).toBe(true);
  });

  it("stays off for anonymous or signed-out browsers", () => {
    expect(hasClerkSessionHint("")).toBe(false);
    expect(hasClerkSessionHint("__client_uat=0")).toBe(false);
    expect(hasClerkSessionHint("__client_uat_AbC=0; theme=dark")).toBe(false);
    expect(hasClerkSessionHint("__session=")).toBe(false);
    expect(hasClerkSessionHint("my__session=abc; not__client_uat=5")).toBe(false);
  });
});
