import { act } from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiStamp, MICRO_JACK_16_PATH } from "@/components/ai-stamp";
import { findSafePortalContainer } from "@/components/ui/portal-container";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("AiStamp (Micro-Jack 16px, hydration-safe clock, WCAG 2.5.3, landmark portal)", () => {
  it("renders the canonical 16px knockout Micro-Jack SVG with zero inline Claude text and WCAG 2.5.3 em-dash label", () => {
    const base = Date.UTC(2026, 11, 15, 12, 0, 0);
    vi.useFakeTimers();
    vi.setSystemTime(base + 5 * 60_000);

    render(
      <main>
        <AiStamp at={base} source="Your AI via MCP · version 2" />
      </main>,
    );

    const trigger = screen.getByRole("button", {
      name: "5m ago — AI provenance — Your AI via MCP · version 2",
    });
    expect(trigger).toBeInTheDocument();
    expect(trigger.getAttribute("aria-label")).not.toMatch(/[()]/);
    expect(trigger.textContent).not.toMatch(/claude/i);
    expect(trigger).toHaveTextContent("5m ago");

    const svg = trigger.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute("viewBox", "0 0 16 16");
    expect(svg).toHaveAttribute("width", "16");
    expect(svg).toHaveAttribute("height", "16");
    expect(svg).toHaveAttribute("fill", "currentColor");
    expect(svg).toHaveAttribute("fill-rule", "evenodd");
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg?.querySelector("path")).toHaveAttribute("d", MICRO_JACK_16_PATH);
  });

  it("hydrates across a 60s clock boundary with zero React hydration warnings", async () => {
    const base = Date.UTC(2026, 11, 15, 12, 0, 0);
    vi.useFakeTimers();
    // SSR happens at 59s elapsed ("now"), while client hydration happens at 61s ("1m ago").
    vi.setSystemTime(base + 59_000);
    const ssrHtml = renderToString(
      <main>
        <AiStamp at={base} source="Your AI via MCP" />
      </main>,
    );
    expect(ssrHtml).toContain('aria-label="AI provenance — Your AI via MCP"');
    expect(ssrHtml).not.toContain("<time");

    vi.setSystemTime(base + 61_000);
    const host = document.createElement("div");
    host.innerHTML = ssrHtml;
    document.body.appendChild(host);

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(
          host,
          <main>
            <AiStamp at={base} source="Your AI via MCP" />
          </main>,
        );
      });

      expect(errorSpy).not.toHaveBeenCalled();
      const button = within(host).getByRole("button", {
        name: "1m ago — AI provenance — Your AI via MCP",
      });
      expect(button).toHaveTextContent("1m ago");
    } finally {
      await act(async () => {
        root?.unmount();
      });
      host.remove();
    }
  });

  it("portals the click-pinned provenance dialog inside the nearest safe landmark with role=dialog", async () => {
    const user = userEvent.setup();
    const base = Date.UTC(2026, 11, 15, 12, 0, 0);

    const { container } = render(
      <main data-testid="safe-main">
        <AiStamp at={base} source="Your AI via MCP · version 3" />
      </main>,
    );

    const main = container.querySelector("main")!;
    const trigger = within(main).getByRole("button", {
      name: /AI provenance — Your AI via MCP · version 3/,
    });
    await user.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "Record provenance" });
    expect(main).toContainElement(dialog);
    expect(within(dialog).getByText("Your AI via MCP · version 3")).toBeInTheDocument();
  });

  it("skips landmarks inside fixed-trapping ancestors and prefers an open dialog", () => {
    const main = document.createElement("main");
    const trappedWrapper = document.createElement("div");
    trappedWrapper.style.transform = "translateX(0px)";
    const region = document.createElement("div");
    region.setAttribute("role", "region");
    const trigger = document.createElement("button");

    region.appendChild(trigger);
    trappedWrapper.appendChild(region);
    main.appendChild(trappedWrapper);
    document.body.appendChild(main);

    try {
      expect(findSafePortalContainer(trigger)).toBe(main);

      const dialog = document.createElement("dialog");
      dialog.setAttribute("open", "");
      const dialogTrigger = document.createElement("button");
      dialog.appendChild(dialogTrigger);
      document.body.appendChild(dialog);
      try {
        expect(findSafePortalContainer(dialogTrigger)).toBe(dialog);
      } finally {
        dialog.remove();
      }
    } finally {
      main.remove();
    }
  });

  it.each([
    ["translate", "0 120px"],
    ["rotate", "1deg"],
    ["scale", "1.01"],
  ] as const)(
    "skips landmarks trapped by individual CSS %s transforms",
    (prop, value) => {
      const main = document.createElement("main");
      const trappedWrapper = document.createElement("div");
      trappedWrapper.style.setProperty(prop, value);
      const aside = document.createElement("aside");
      const trigger = document.createElement("button");

      aside.appendChild(trigger);
      trappedWrapper.appendChild(aside);
      main.appendChild(trappedWrapper);
      document.body.appendChild(main);

      try {
        expect(findSafePortalContainer(trigger)).toBe(main);
      } finally {
        main.remove();
      }
    },
  );

  it("closes the pinned popover on one Escape without reopening the tooltip and preserves focus", async () => {
    const user = userEvent.setup();
    const base = Date.UTC(2026, 11, 15, 12, 0, 0);

    render(
      <main>
        <AiStamp at={base} source="Your AI via MCP · version 4" />
        <button type="button">Next control</button>
      </main>,
    );

    const trigger = screen.getByRole("button", {
      name: /AI provenance — Your AI via MCP · version 4/,
    });
    trigger.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("dialog", { name: "Record provenance" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Record provenance" })).toBeNull();
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Moving focus away and back re-enables keyboard tooltip cleanly.
    await user.tab();
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(trigger);
  });

  it.each([
    1e16,
    -1e16,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ])("renders a safe fallback without RangeError when timestamp is invalid (%s)", async (badAt) => {
    const user = userEvent.setup();
    render(
      <main>
        <AiStamp at={badAt} source="Your AI via MCP" />
      </main>,
    );

    const trigger = screen.getByRole("button", {
      name: "AI provenance — Your AI via MCP",
    });
    expect(trigger.querySelector("time")).toBeNull();
    await user.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "Record provenance" });
    expect(within(dialog).getByText("Unknown time")).toBeInTheDocument();
  });
});
