import { lazy, Suspense, type ComponentType } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createDynamicAttempts,
  LazyChunkBoundary,
  preloadChunk,
} from "@/components/lazy-chunk-retry";

function LoadedView({ label }: { label: string }) {
  return <p>{label} loaded</p>;
}

describe("lazy chunk retry", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("swallows a failed hover/focus preload without an unhandled rejection", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      preloadChunk(() => Promise.reject(new Error("ChunkLoadError")));
      preloadChunk(() => {
        throw new Error("sync loader failure");
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("reuses one loader per attempt and makes a fresh one for a retry", () => {
    const factory = vi.fn(() => LoadedView as ComponentType<{ label: string }>);
    const attempts = createDynamicAttempts(factory);
    expect(attempts(0)).toBe(attempts(0));
    attempts(1);
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it("shows a local retry when a chunk fails, then recovers with a fresh loader", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const user = userEvent.setup();
    let loads = 0;
    // React.lazy caches a rejected load, so only a fresh lazy (attempt 1) can
    // succeed; this mirrors a chunk that fails once and then downloads.
    const attempts = createDynamicAttempts(() =>
      lazy(async () => {
        loads += 1;
        if (loads === 1) throw new Error("ChunkLoadError: chunk 123 failed");
        return { default: LoadedView };
      }),
    );

    render(
      <LazyChunkBoundary label="rough unit intake">
        {(attempt) => {
          const View = attempts(attempt);
          return (
            <Suspense fallback={<p role="status">Loading</p>}>
              <View label="Intake" />
            </Suspense>
          );
        }}
      </LazyChunkBoundary>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't load rough unit intake.",
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Intake loaded")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(loads).toBe(2);
  });
});
