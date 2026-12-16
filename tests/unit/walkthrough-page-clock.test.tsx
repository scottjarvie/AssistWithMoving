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

  it("refreshes the shared clock immediately on focus, pageshow, and visibilitychange resume and cleans up all listeners", () => {
    vi.useFakeTimers();
    const t0 = Date.UTC(2026, 11, 15, 12, 0, 0);
    vi.setSystemTime(t0);

    useQueryMock.mockImplementation((_ref: unknown, args: unknown) => {
      if (args === "skip") return undefined;
      if (typeof args === "object" && args !== null && "urlEpoch" in args) {
        return { walkthroughs: [] };
      }
      return { plan: "free", maxSeconds: 180, openWalkthroughs: 0, maxOpenWalkthroughs: 5 };
    });

    const addWindowSpy = vi.spyOn(window, "addEventListener");
    const removeWindowSpy = vi.spyOn(window, "removeEventListener");
    const addDocSpy = vi.spyOn(document, "addEventListener");
    const removeDocSpy = vi.spyOn(document, "removeEventListener");

    const { unmount } = render(<WalkthroughWorkspacePage />);

    const latestEpoch = () =>
      useQueryMock.mock.calls
        .map(([, args]) => args)
        .filter((args): args is { urlEpoch: number } => typeof args === "object" && args !== null && "urlEpoch" in args)
        .at(-1)?.urlEpoch;

    const epoch0 = Math.floor(t0 / (5 * 60_000));
    expect(latestEpoch()).toBe(epoch0);

    // Advance clock 55 minutes WITHOUT firing timers, then resume via focus
    const t1 = t0 + 55 * 60_000;
    vi.setSystemTime(t1);
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(latestEpoch()).toBe(Math.floor(t1 / (5 * 60_000)));

    // Advance another 10 minutes, resume via pageshow
    const t2 = t1 + 10 * 60_000;
    vi.setSystemTime(t2);
    act(() => {
      window.dispatchEvent(new Event("pageshow"));
    });
    expect(latestEpoch()).toBe(Math.floor(t2 / (5 * 60_000)));

    // Advance another 10 minutes, resume via visibilitychange (visible)
    const t3 = t2 + 10 * 60_000;
    vi.setSystemTime(t3);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(latestEpoch()).toBe(Math.floor(t3 / (5 * 60_000)));

    const focusHandler = addWindowSpy.mock.calls.find(([type]) => type === "focus")?.[1];
    const pageshowHandler = addWindowSpy.mock.calls.find(([type]) => type === "pageshow")?.[1];
    const visibilityHandler = addDocSpy.mock.calls.find(([type]) => type === "visibilitychange")?.[1];
    expect(focusHandler).toBeDefined();
    expect(pageshowHandler).toBeDefined();
    expect(visibilityHandler).toBeDefined();

    unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(removeWindowSpy).toHaveBeenCalledWith("focus", focusHandler);
    expect(removeWindowSpy).toHaveBeenCalledWith("pageshow", pageshowHandler);
    expect(removeDocSpy).toHaveBeenCalledWith("visibilitychange", visibilityHandler);
  });
});
