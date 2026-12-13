import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { UpdatesReleaseList } from "@/components/updates-release-list";
import releaseNotes from "@/data/release-notes.json";
import {
  toPublicReleaseEntry,
  type ReleaseEntry,
} from "@/lib/release-note-contract";

const publicReleaseEntries = (releaseNotes as ReleaseEntry[]).map(
  toPublicReleaseEntry,
);

describe("UpdatesReleaseList", () => {
  it("renders semantic, compact release sections with accessible controls", () => {
    const { container } = render(
      <UpdatesReleaseList entries={publicReleaseEntries} />,
    );
    const latestArticle = container.querySelector("#release-0-4-0-2026-08-12");

    expect(latestArticle).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Read more about v0.4.0" }));
    expect(screen.getByRole("button", { name: "Quick read" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByRole("button", { name: "Learn the changes" }),
    ).toHaveAttribute("aria-pressed", "false");

    const latest = within(latestArticle as HTMLElement);
    expect(latest.getByRole("heading", { name: /Created 2/ })).toBeVisible();
    expect(latest.getByRole("heading", { name: /Fixed 0/ })).toBeVisible();
    expect(latest.getByRole("heading", { name: /Upgraded 0/ })).toBeVisible();
    expect(
      latest.getByText(
        "A chosen AI can now do bounded move-planning work and save a complete, readable result back into the move workspace.",
      ),
    ).toBeVisible();
    expect(
      latest.getByText(
        "The Queue now shows Needs you, Working, Waiting for your AI, and Done as one clear, attributable handoff flow.",
      ),
    ).toBeVisible();
  });

  it("expands categories independently and preserves the reading mode", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <UpdatesReleaseList entries={publicReleaseEntries} />,
    );
    const latest = within(
      container.querySelector("#release-0-3-0-2026-07-27") as HTMLElement,
    );
    await user.click(latest.getByRole("button", { name: "Read more about v0.3.0" }));
    const createdExpansion = latest.getByRole("button", {
      name: "Show all 8 Created changes in v0.3.0",
    });
    const fixedExpansion = latest.getByRole("button", {
      name: "Show all 5 Fixed changes in v0.3.0",
    });

    await user.click(createdExpansion);

    expect(createdExpansion).toHaveAttribute("aria-expanded", "true");
    expect(createdExpansion).toHaveTextContent("Show only top 3");
    expect(fixedExpansion).toHaveAttribute("aria-expanded", "false");
    expect(
      latest
        .getByText(
          "Public guidance now explains the real product and the direct remote-assistant connection path without fabricated examples.",
        )
        .closest("li"),
    ).not.toHaveAttribute("hidden");

    await user.click(screen.getByRole("button", { name: "Learn the changes" }));

    expect(
      screen.getByRole("button", { name: "Learn the changes" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(createdExpansion).toHaveAttribute("aria-expanded", "true");
    expect(fixedExpansion).toHaveAttribute("aria-expanded", "false");
    expect(
      latest.getByText(
        /The hosted OAuth connection now provides purpose-built tools/,
      ),
    ).toBeVisible();
  });

  it("keeps educational copy in the markup during Quick read", () => {
    const { container } = render(
      <UpdatesReleaseList entries={publicReleaseEntries} />,
    );
    const latest = within(
      container.querySelector("#release-0-3-0-2026-07-27") as HTMLElement,
    );
    const educationalCopy = latest.getByText(
      /The hosted OAuth connection now provides purpose-built tools/,
    );

    expect(educationalCopy).toBeInTheDocument();
    expect(educationalCopy.parentElement).toHaveAttribute("hidden");
  });

  it("shows each release as its headline and date, with the body behind Read more (Law 22)", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <UpdatesReleaseList entries={publicReleaseEntries} />,
    );
    const [newest, older] = publicReleaseEntries;
    const newestToggle = screen.getByRole("button", {
      name: `Show less about v${newest.version}`,
    });
    expect(newestToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(newest.summary)).toBeVisible();

    const olderToggle = screen.getByRole("button", {
      name: `Read more about v${older.version}`,
    });
    expect(olderToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("heading", { name: older.title })).toBeVisible();
    const olderBody = container.querySelector(
      `#${olderToggle.getAttribute("aria-controls")}`,
    );
    expect(olderBody).toHaveAttribute("hidden");

    // Law 44: the date alone until the release is opened.
    const olderArticle = container.querySelector(`article:has([aria-controls="${olderBody?.id}"])`);
    expect(olderArticle?.querySelector("time")).toHaveTextContent(/^\w+ \d{1,2}, \d{4}$/);
    expect(olderBody?.querySelector("p + p")).toHaveTextContent(/^Released at \d{1,2}:\d{2} [AP]M/);

    await user.click(olderToggle);
    expect(olderToggle).toHaveAttribute("aria-expanded", "true");
    expect(olderBody).not.toHaveAttribute("hidden");
    expect(screen.getByText(older.summary)).toBeVisible();
  });
});
