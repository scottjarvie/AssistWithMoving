import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { PublicHeader } from "@/components/public-page-chrome";

vi.mock("next/navigation", () => ({ usePathname: () => "/ai/ideas" }));

describe("Public header", () => {
  it("keeps Sign in beside one lazy menu and reaches every guest destination by keyboard", async () => {
    const user = userEvent.setup();
    render(<PublicHeader />);
    const header = within(screen.getByRole("banner"));
    expect(header.getAllByRole("button")).toHaveLength(1);
    expect(header.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in");
    const trigger = header.getByRole("button", { name: "Open navigation menu" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    trigger.focus();
    await user.keyboard("{ArrowDown}");

    const menu = within(await screen.findByRole("dialog", { name: "Site menu" }));
    const opener = header.getByRole("button", { name: "Open navigation menu" });
    expect(opener).toHaveAttribute("aria-expanded", "true");
    expect(menu.getByRole("link", { name: "Your AI" })).toHaveAttribute("aria-current", "location");
    const links = menu.getAllByRole("link");
    expect(links.map(link => link.getAttribute("href"))).toEqual([
      "/features", "/ai", "/about", "/faq", "/api", "/mcp/guide", "/pcs-moving",
      "/claims-inventory", "/privacy", "/updates", "/feedback", "/sign-in", "/sign-up",
    ]);
    const appearance = menu.getByRole("radio", { name: "Auto (match device)" });
    await user.keyboard("{Home}");
    for (const row of [...links.slice(0, 11), appearance, ...links.slice(11)]) {
      expect(row).toHaveFocus();
      await user.keyboard("{ArrowDown}");
    }
    expect(links[0]).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(links.at(-1)).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(opener).toHaveFocus();
    expect(opener).toHaveAttribute("aria-expanded", "false");
    await user.click(opener);
    expect(await screen.findByRole("dialog")).toBeVisible();
    await user.keyboard("{Escape}");
  });
});
