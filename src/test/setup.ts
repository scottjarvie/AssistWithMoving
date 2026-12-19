import "@testing-library/jest-dom/vitest";
import { beforeEach } from "vitest";
import type {} from "vitest/jsdom";

// Node 26 exposes a localStorage property that Vitest leaves in place.
if (typeof jsdom !== "undefined") {
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    get: () => jsdom.window.localStorage,
  });
}

// Lists keep their page and filters in the address, so each test starts clean.
beforeEach(() => {
  if (typeof window !== "undefined" && window.location.search) {
    window.history.replaceState(null, "", window.location.pathname);
  }
});

// jsdom has no layout, so it leaves this out.
if (typeof Element !== "undefined") {
  Element.prototype.scrollIntoView ??= () => {};
}

// jsdom has no layout engine. Match its empty element rectangles for text
// ranges so the family rail can measure labels during component tests.
if (typeof Range !== "undefined" && !Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = () => new DOMRect();
}
