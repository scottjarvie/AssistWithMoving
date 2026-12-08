import "@testing-library/jest-dom/vitest";
import type {} from "vitest/jsdom";

// Node 26 exposes a localStorage property that Vitest leaves in place.
if (typeof jsdom !== "undefined") {
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    get: () => jsdom.window.localStorage,
  });
}
