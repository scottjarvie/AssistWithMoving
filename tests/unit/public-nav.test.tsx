import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { PublicMobileNav } from "@/components/public-nav";

describe("PublicMobileNav", () => {
  it("labels the mobile trigger, loads the sheet on press and exposes expanded state", async () => {
    const user = userEvent.setup();

    render(
      <PublicMobileNav
        primary={[{ href: "/features", label: "Features" }]}
        secondary={[{ href: "/faq", label: "FAQ" }]}
      />,
    );

    const trigger = screen.getByRole("button", {
      name: "Open navigation menu",
    });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");

    await user.click(trigger);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Features");
    expect(dialog).toHaveTextContent("FAQ");
    expect(screen.getByRole("link", { name: /Sign in/ })).toHaveAttribute("href", "/sign-in");
    expect(
      screen.getByRole("button", { name: "Open navigation menu", hidden: true }),
    ).toHaveAttribute("aria-expanded", "true");
  });
});
