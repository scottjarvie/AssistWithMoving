import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a data-next-link="true" href={href} {...props}>
      {children}
    </a>
  ),
}));

import AiIdeasPage from "@/app/(marketing)/ai/ideas/page";
import { FaqHashOpener, fragmentId, ideasDestination } from "@/app/(marketing)/ai/faq-hash-opener";
import { CopyTextButton } from "@/components/copy-text-button";

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("the /ai page family (Law 24)", () => {
  it("puts the prompts on the Ideas tab, each with a named copy button", () => {
    render(<AiIdeasPage />);

    const tabs = screen.getByRole("navigation", { name: "Your AI" });
    expect(within(tabs).getByRole("link", { name: "Ideas" })).toHaveAttribute("aria-current", "page");
    expect(within(tabs).getByRole("link", { name: "Connect" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("heading", { name: /Ideas for your AI/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Copy prompt: Find everything marked sell/ })).toBeVisible();
    expect(screen.getByText(/Find everything marked sell/)).toBeVisible();
  });

  it("names an icon-only copy button by its action, not by its status message", () => {
    render(<CopyTextButton text="https://example.invalid/mcp" label="Copy address" ariaLabel="Copy the Moving connection address" iconOnly />);
    const button = screen.getByRole("button", { name: "Copy the Moving connection address" });
    expect(button).toHaveAttribute("title", "Copy the Moving connection address");
    expect(button.querySelector("svg")).not.toBeNull();
  });

  it("ignores a malformed fragment instead of throwing", () => {
    expect(fragmentId("#%")).toBeNull();
    expect(fragmentId("#")).toBeNull();
    expect(fragmentId("#permissions")).toBe("permissions");
  });

  it("sends old prompt and example anchors to the same section on the Ideas tab", () => {
    expect(ideasDestination("moving-examples")).toBe("/ai/ideas#moving-examples");
    expect(ideasDestination("examples")).toBe("/ai/ideas#moving-examples");
    expect(ideasDestination("prompts")).toBe("/ai/ideas#prompts");
    expect(ideasDestination("example-prompts")).toBe("/ai/ideas#prompts");
    expect(ideasDestination("ideas")).toBe("/ai/ideas");
    expect(ideasDestination("permissions")).toBeNull();
    expect(ideasDestination("toString")).toBeNull();
  });

  it("keeps the section ids the Ideas tab redirects point at", () => {
    render(<AiIdeasPage />);
    expect(document.getElementById("prompts")).not.toBeNull();
    expect(document.getElementById("moving-examples")).not.toBeNull();
  });

  it("opens the FAQ entry an old #link points at, including renamed sections", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(
      <>
        <details id="troubleshooting">
          <summary>Help</summary>
          <details id="other-ways"><summary>Other ways</summary><p>Doors</p></details>
        </details>
        <FaqHashOpener />
      </>,
    );
    const entry = document.getElementById("other-ways") as HTMLDetailsElement;
    expect(entry.open).toBe(false);

    await act(async () => {
      window.location.hash = "#doors";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(entry.open).toBe(true);
    expect(document.getElementById("troubleshooting")).toHaveAttribute("open");

    await act(async () => {
      window.location.hash = "#%E0%A4%A";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(entry.open).toBe(true);
  });
});
