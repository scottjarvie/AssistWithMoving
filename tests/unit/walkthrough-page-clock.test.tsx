import { act } from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { useQueryMock, useMutationMock, useActionMock } = vi.hoisted(() => ({
  useQueryMock: vi.fn(),
  useMutationMock: vi.fn(() => vi.fn()),
  useActionMock: vi.fn(() => vi.fn()),
}));

vi.mock("convex/react", () => ({
  useQuery: useQueryMock,
  useMutation: useMutationMock,
  useAction: useActionMock,
}));

vi.mock("@/components/move-workspace-context", () => ({
  useMoveWorkspace: () => ({
    householdId: "household-1",
    moveId: "move-1",
  }),
}));

vi.mock("@/components/move-operations-nav", () => ({
  MoveOperationsNav: () => <nav aria-label="Move operations" />,
}));

vi.mock("@/components/move-workspace-header", () => ({
  MoveWorkspaceHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

vi.mock("@/lib/walkthrough/live-transcript", () => ({
  liveTranscriptSupported: () => false,
}));

import { WalkthroughWorkspacePage } from "@/components/walkthrough/walkthrough-page";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  useQueryMock.mockReset();
});

describe("WalkthroughWorkspacePage hydration-safe live clock", () => {
  it("hydrates across a 5-minute urlEpoch boundary with zero React hydration warnings and cleans up its interval on unmount", async () => {
    vi.useFakeTimers();
    const ssrTime = Date.UTC(2026, 11, 15, 12, 4, 59);
    const clientTime = Date.UTC(2026, 11, 15, 12, 5, 1);

    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation(() => ({
        matches: false,
        media: "(pointer: coarse)",
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });

    useQueryMock.mockImplementation((_ref: unknown, args: unknown) => {
      if (args === "skip") return undefined;
      if (typeof args === "object" && args !== null && "urlEpoch" in args) {
        return { walkthroughs: [] };
      }
      return { plan: "free", maxSeconds: 180, openWalkthroughs: 0, maxOpenWalkthroughs: 5 };
    });

    vi.setSystemTime(ssrTime);
    const ssrHtml = renderToString(<WalkthroughWorkspacePage />);
    expect(ssrHtml).toContain("Loading the Rescue Gallery");

    vi.setSystemTime(clientTime);
    const host = document.createElement("div");
    host.innerHTML = ssrHtml;
    document.body.appendChild(host);

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(host, <WalkthroughWorkspacePage />);
      });

      expect(errorSpy).not.toHaveBeenCalled();

      const epochArgsBefore = useQueryMock.mock.calls
        .map(([, args]) => args)
        .filter((args): args is { urlEpoch: number } => typeof args === "object" && args !== null && "urlEpoch" in args);
      const initialEpoch = epochArgsBefore.at(-1)?.urlEpoch;
      expect(initialEpoch).toBe(Math.floor(clientTime / (5 * 60_000)));

      act(() => {
        vi.advanceTimersByTime(5 * 60_000);
      });

      const epochArgsAfter = useQueryMock.mock.calls
        .map(([, args]) => args)
        .filter((args): args is { urlEpoch: number } => typeof args === "object" && args !== null && "urlEpoch" in args);
      expect(epochArgsAfter.at(-1)?.urlEpoch).toBe((initialEpoch ?? 0) + 1);
      expect(vi.getTimerCount()).toBeGreaterThan(0);
    } finally {
      await act(async () => {
        root?.unmount();
      });
      host.remove();
    }

    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears the live clock timer when unmounted from a standard client render", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 15, 12, 0, 0));
    useQueryMock.mockReturnValue(undefined);

    const { unmount } = render(<WalkthroughWorkspacePage />);
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
