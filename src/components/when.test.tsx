import { act, useEffect, useState } from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  When,
  formatWhenExact,
  formatWhenUtc,
  parseWhenMs,
} from "@/components/when";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function makeRect(overrides: Partial<DOMRect>): DOMRect {
  const top = overrides.top ?? 0;
  const left = overrides.left ?? 0;
  const width = overrides.width ?? 0;
  const height = overrides.height ?? 0;
  const bottom = overrides.bottom ?? top + height;
  const right = overrides.right ?? left + width;
  return {
    top,
    left,
    bottom,
    right,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({}),
  };
}

describe("When", () => {
  it("renders safe fallback spans for invalid, null, undefined, and out-of-range inputs without throwing", () => {
    const invalidInputs = [
      null,
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      8.64e15 + 1,
      -8.64e15 - 1,
      "",
      "   ",
      "not-a-real-date",
      new Date("invalid"),
    ] as const;

    for (const input of invalidInputs) {
      expect(parseWhenMs(input)).toBeNull();
      const { container, unmount } = render(<When at={input} />);
      expect(container.querySelector("time")).toBeNull();
      expect(container.querySelector("button")).toBeNull();
      expect(container.querySelector("span")).toHaveTextContent("Undated");
      unmount();
    }

    const { container } = render(<When at={Number.NaN} fallback="No date" />);
    expect(container.querySelector("span")).toHaveTextContent("No date");
  });

  it("parses valid numbers, ISO strings, and Date instances", () => {
    const ms = Date.UTC(2026, 8, 6, 15, 30, 0);
    expect(parseWhenMs(ms)).toBe(ms);
    expect(parseWhenMs(new Date(ms))).toBe(ms);
    expect(parseWhenMs("2026-09-06T15:30:00.000Z")).toBe(ms);
    expect(formatWhenUtc(ms)).toBe("Sep 6, 2026");
    expect(formatWhenExact(ms).length).toBeGreaterThan(0);
  });

  it("hydrates deterministically from UTC to local relative time and refreshes every 60s with unmount cleanup", async () => {
    const base = Date.UTC(2026, 8, 6, 12, 0, 0);
    vi.useFakeTimers();
    vi.setSystemTime(base + 59_000);

    const ssrHtml = renderToString(<When at={base} prefix="Saved" />);
    expect(ssrHtml).toContain("Saved Sep 6, 2026");
    expect(ssrHtml).toContain(`dateTime="${new Date(base).toISOString()}"`);

    // Client hydrates 2 seconds later (1m ago).
    vi.setSystemTime(base + 61_000);
    const host = document.createElement("div");
    host.innerHTML = ssrHtml;
    document.body.appendChild(host);

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const clearSpy = vi.spyOn(window, "clearInterval");
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(host, <When at={base} prefix="Saved" />);
      });

      expect(errorSpy).not.toHaveBeenCalled();
      expect(within(host).getByRole("button")).toHaveTextContent("Saved 1m ago");

      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      expect(within(host).getByRole("button")).toHaveTextContent("Saved 2m ago");
    } finally {
      await act(async () => {
        root?.unmount();
      });
      host.remove();
    }

    expect(clearSpy).toHaveBeenCalled();
  });

  it("renders a plain <time> element with zero buttons when interactive={false}", () => {
    const ms = Date.UTC(2026, 8, 6, 12, 0, 0);
    const { container } = render(
      <When at={ms} prefix="Used" interactive={false} />,
    );
    expect(container.querySelector("button")).toBeNull();
    const timeEl = container.querySelector("time");
    expect(timeEl).not.toBeNull();
    expect(timeEl).toHaveAttribute("datetime", new Date(ms).toISOString());
  });

  it("opens a fixed portalled popover (bottom:auto, right:auto, clamped >=8px) on hover, focus, or click and keeps default jsdom zero-rect open", async () => {
    const user = userEvent.setup();
    const ms = Date.UTC(2026, 8, 6, 12, 0, 0);

    render(
      <main>
        <When at={ms} />
        <button type="button">Outside target</button>
      </main>,
    );

    const trigger = screen.getByRole("button", { name: /Sep 6|ago|now/i });
    await user.click(trigger);

    const popover = screen.getByRole("tooltip");
    expect(popover).toHaveTextContent(formatWhenExact(ms));
    expect(popover.style.position).toBe("fixed");
    expect(popover.style.bottom).toBe("auto");
    expect(popover.style.right).toBe("auto");
    expect(Number.parseFloat(popover.style.left)).toBeGreaterThanOrEqual(8);
    expect(Number.parseFloat(popover.style.top)).toBeGreaterThanOrEqual(8);

    // Outside pointerdown dismisses cleanly.
    fireEvent.pointerDown(screen.getByRole("button", { name: "Outside target" }));
    expect(screen.queryByRole("tooltip")).toBeNull();

    // Hover opens and leave closes.
    fireEvent.mouseEnter(trigger);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.mouseLeave(trigger);
    expect(screen.queryByRole("tooltip")).toBeNull();

    // Focus opens and blur closes.
    fireEvent.focus(trigger);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.blur(trigger);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("clamps clipped triggers inside viewport and dismisses cleanly when trigger scrolls offscreen", async () => {
    const user = userEvent.setup();
    const ms = Date.UTC(2026, 8, 6, 12, 0, 0);

    render(
      <main>
        <When at={ms} />
      </main>,
    );

    const trigger = screen.getByRole("button");
    let currentRect = makeRect({ top: -12, left: -24, width: 80, height: 28 });
    vi.spyOn(trigger, "getBoundingClientRect").mockImplementation(
      () => currentRect,
    );

    await user.click(trigger);
    const popover = screen.getByRole("tooltip");
    expect(Number.parseFloat(popover.style.left)).toBeGreaterThanOrEqual(8);
    expect(Number.parseFloat(popover.style.top)).toBeGreaterThanOrEqual(8);

    // Scroll trigger completely above viewport -> popover dismisses.
    currentRect = makeRect({ top: -60, left: 20, width: 80, height: 24 });
    fireEvent.scroll(window);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("uses capture-phase Escape so 1st Escape closes only the timestamp popover and 2nd Escape closes an enclosing dialog", async () => {
    const user = userEvent.setup();
    const ms = Date.UTC(2026, 8, 6, 12, 0, 0);

    function DialogHarness() {
      const [dialogOpen, setDialogOpen] = useState(true);
      useEffect(() => {
        if (!dialogOpen) return;
        const onKeyDown = (event: KeyboardEvent) => {
          if (event.key === "Escape") {
            setDialogOpen(false);
          }
        };
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
      }, [dialogOpen]);

      if (!dialogOpen) return <p>Dialog closed</p>;
      return (
        <div role="dialog" aria-label="Room history">
          <When at={ms} />
        </div>
      );
    }

    render(<DialogHarness />);
    const trigger = screen.getByRole("button");
    await user.click(trigger);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: "Room history" }),
    ).toBeInTheDocument();

    // 1st Escape closes ONLY the timestamp popover.
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(
      screen.getByRole("dialog", { name: "Room history" }),
    ).toBeInTheDocument();

    // 2nd Escape closes the enclosing dialog.
    await user.keyboard("{Escape}");
    expect(
      screen.queryByRole("dialog", { name: "Room history" }),
    ).toBeNull();
    expect(screen.getByText("Dialog closed")).toBeInTheDocument();
  });
});
