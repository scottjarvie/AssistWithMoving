// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  APPEARANCE_BOOT_SCRIPT,
  APPEARANCE_STORAGE_KEY,
  claimAppearance,
  readAppearance,
  saveAppearance,
} from "@/lib/appearance";

const stored = () => window.localStorage.getItem(APPEARANCE_STORAGE_KEY);

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  document.documentElement.className = "";
  claimAppearance(null);
});

describe("appearance", () => {
  it("keeps a choice for the account that made it and drops it for another", () => {
    claimAppearance("user_a");
    saveAppearance("dark");
    expect(stored()).toBe("dark|user_a");

    claimAppearance("user_a");
    expect(readAppearance()).toBe("dark");

    claimAppearance("user_b");
    expect(stored()).toBeNull();
    expect(readAppearance()).toBe("system");
  });

  it("applies the stored choice before first paint", () => {
    window.localStorage.setItem(APPEARANCE_STORAGE_KEY, "light|user_a");
    new Function(APPEARANCE_BOOT_SCRIPT)();
    expect(readAppearance()).toBe("light");
  });

  it("still works for this page when storage is blocked", () => {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    claimAppearance("user_a");
    saveAppearance("dark");
    expect(readAppearance()).toBe("dark");
    expect(() => new Function(APPEARANCE_BOOT_SCRIPT)()).not.toThrow();
  });
});
