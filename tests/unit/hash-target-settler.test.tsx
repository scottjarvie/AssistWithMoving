import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HashTargetSettler } from "@/components/hash-target-settler";

class FakeResizeObserver {
  constructor(private readonly callback: () => void) {}
  observe() {
    this.callback();
  }
  disconnect() {}
}

describe("HashTargetSettler", () => {
  const scrollIntoView = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    Element.prototype.scrollIntoView = scrollIntoView;
    document.body.innerHTML = '<section id="prompts"></section>';
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ top: 640 } as DOMRect);
  });

  afterEach(() => {
    cleanup();
    scrollIntoView.mockReset();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/");
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
  });

  it("brings a listed bookmark to the top when the page loaded short of it", () => {
    window.history.replaceState(null, "", "/ai/ideas#prompts");
    render(<HashTargetSettler ids={["prompts"]} />);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "start", behavior: "instant" });
  });

  it("leaves unlisted and malformed fragments alone", () => {
    window.history.replaceState(null, "", "/ai/ideas#somewhere-else");
    render(<HashTargetSettler ids={["prompts"]} />);
    window.history.replaceState(null, "", "/ai/ideas#%E0%A4%A");
    render(<HashTargetSettler ids={["prompts"]} />);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("stops adjusting once the reader scrolls", () => {
    window.history.replaceState(null, "", "/ai/ideas#prompts");
    render(<HashTargetSettler ids={["prompts"]} />);
    scrollIntoView.mockReset();
    window.dispatchEvent(new Event("wheel"));
    window.dispatchEvent(new Event("load"));
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("never pulls back a reader who already scrolled before it mounted", () => {
    window.history.replaceState(null, "", "/ai/ideas#prompts");
    Object.defineProperty(window, "scrollY", { value: 921, configurable: true });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ top: -280 } as DOMRect);
    render(<HashTargetSettler ids={["prompts"]} />);
    window.dispatchEvent(new Event("load"));
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
