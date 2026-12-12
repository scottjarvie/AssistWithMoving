"use client";

import { useEffect } from "react";

/**
 * Makes `#section` bookmarks land reliably on a server-rendered page.
 *
 * On a cold load the browser sometimes tries the fragment before the page has
 * laid out (or hydration resets it), leaving the reader at the top. This
 * re-aligns the target once on mount, again after `load`, and whenever the
 * page height changes, until the reader scrolls or taps, or 3 seconds pass.
 */
export function HashTargetSettler({ ids }: { ids: readonly string[] }) {
  useEffect(() => {
    let id = "";
    try {
      id = decodeURIComponent(window.location.hash.slice(1));
    } catch {
      return;
    }
    if (!ids.includes(id)) return;

    const settle = () => {
      const target = document.getElementById(id);
      if (target && Math.abs(target.getBoundingClientRect().top) > 1) {
        target.scrollIntoView({ block: "start", behavior: "instant" as ScrollBehavior });
      }
    };

    const stopEvents = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
    const resize = new ResizeObserver(() => settle());
    const raf = window.requestAnimationFrame(settle);
    const timer = window.setTimeout(() => stop(), 3000);

    function stop() {
      resize.disconnect();
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      window.removeEventListener("load", settle);
      for (const name of stopEvents) window.removeEventListener(name, stop);
    }

    resize.observe(document.body);
    window.addEventListener("load", settle);
    for (const name of stopEvents) window.addEventListener(name, stop, { passive: true });
    return stop;
  }, [ids]);

  return null;
}
