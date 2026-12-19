import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Fragment, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ExpandablePrompt } from "@/components/landing/expandable-prompt";
import { MovingPromptLadder } from "@/components/landing/moving-prompt-ladder";
import { movingPrompts } from "@/components/landing/moving-prompts";

const LONG =
  "Plan which rooms to pack first, what the movers need from me on the day, and what's fragile and still unboxed?";
const SHORT = "What's left?";

// jsdom has no layout: give each prompt a height of one 20px line per 40 characters.
beforeEach(() => {
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) =>
    el.classList.contains("moving-ladder-prompt")
      ? ({ lineHeight: "20px" } as CSSStyleDeclaration)
      : real(el, pseudo),
  );
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return Math.ceil((this.textContent ?? "").length / 40) * 20;
  });
});

afterEach(() => vi.restoreAllMocks());

describe("ExpandablePrompt", () => {
  it("starts whole and folds a long prompt with a labelled, keyboard-operable toggle", async () => {
    const user = userEvent.setup();
    render(<ExpandablePrompt prompt={LONG} title="Packing order" />);

    const text = screen.getByText(LONG);
    const toggle = await screen.findByRole("button", { name: "Show less: Packing order" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("aria-controls", text.id);
    expect(text).not.toHaveClass("line-clamp-2");

    toggle.focus();
    await user.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAccessibleName("Show more: Packing order");
    expect(text).toHaveClass("line-clamp-2");
    // The full prompt stays in the DOM, so copy and screen readers still get it all.
    expect(text).toHaveTextContent(LONG);

    await user.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(text).not.toHaveClass("line-clamp-2");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("gives a short prompt no toggle and never clamps it", () => {
    render(<ExpandablePrompt prompt={SHORT} title="Left to do" />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(SHORT)).not.toHaveClass("line-clamp-2");
  });

  it("serves whole prompts with no clamp or toggle before scripts run", () => {
    const html = renderToStaticMarkup(
      createElement(MovingPromptLadder, { prompts: movingPrompts, label: "Ideas", expandable: true }),
    );
    expect(html).not.toContain("line-clamp");
    expect(html).not.toContain("aria-expanded");
    for (const { prompt } of movingPrompts) {
      expect(html).toContain(renderToStaticMarkup(createElement(Fragment, null, prompt)));
    }
  });
});
