import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sessionModuleLoaded = vi.fn();
vi.mock("@/components/public-account-session", () => {
  sessionModuleLoaded();
  return { default: () => <span data-testid="account-session">session slot</span> };
});

import { PublicAccount } from "@/components/public-account";

function setCookie(value: string) {
  Object.defineProperty(document, "cookie", { configurable: true, get: () => value });
}

describe("PublicAccount session slot", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_example");
    setCookie("__client_uat=1733961234");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    sessionModuleLoaded.mockClear();
  });

  it.each([["unset", undefined], ["blank", "   "]])(
    "stays on Sign in without loading Clerk/Convex when the Convex URL is %s",
    async (_label, convexUrl) => {
      vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", convexUrl as string);
      render(<PublicAccount />);
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
      });
      expect(screen.getByRole("link", { name: /Sign in/ })).toHaveAttribute("href", "/sign-in");
      expect(screen.queryByTestId("account-session")).toBeNull();
      expect(sessionModuleLoaded).not.toHaveBeenCalled();
    },
  );

  it("loads the session slot for a hinted browser when Clerk and Convex are configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud");
    render(<PublicAccount />);
    expect(await screen.findByTestId("account-session")).toBeInTheDocument();
  });

  it("keeps the plain link on pages that mount Clerk themselves", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud");
    render(<PublicAccount providers={false} />);
    await act(async () => {});
    expect(screen.getByRole("link", { name: /Sign in/ })).toBeInTheDocument();
    expect(screen.queryByTestId("account-session")).toBeNull();
  });
});
