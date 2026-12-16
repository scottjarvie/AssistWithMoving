"use client";

import { useSyncExternalStore } from "react";

/**
 * True when the viewport is shorter than 32 lines of root text: a landscape
 * phone, or a phone with large text (200% text on a 640px-tall screen). Fixed
 * and sticky action bars then sit in the page flow so they never cover the
 * content they control. False on the server and on first paint.
 */
export function useShortViewport() {
  return useSyncExternalStore(subscribeToResize, readShortViewport, () => false);
}

function readShortViewport() {
  const rem =
    Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return window.innerHeight < 32 * rem;
}

function subscribeToResize(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}
