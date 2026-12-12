"use client";

import { useEffect } from "react";

/**
 * Makes `#section` bookmarks land reliably on a server-rendered page.
 *
 * On a cold load the browser sometimes never applies the fragment (the page is
 * left at the very top). This re-aligns the target once on mount, again after
 * `load`, and whenever the page height changes, for up to 3 seconds.
 *
 * It never overrides the reader: it only moves the page while it is still at
 * the very top or exactly where this component last put it. Any other scroll
 * position, including one the reader reached before hydration, stops it.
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

    let ownY: number | null = null;
    let stopped = false;

    const readerMoved = () => {
      const y = window.scrollY;
      return ownY === null ? y !== 0 : Math.abs(y - ownY) > 1;
    };

    const settle = () => {
      if (stopped) return;
      const target = document.getElementById(id);
      if (!target) return;
      const aligned = Math.abs(target.getBoundingClientRect().top) <= 1;
      if (ownY === null && aligned) {
        // The browser already honoured the bookmark; just watch for growth.
        ownY = window.scrollY;
        return;
      }
      if (readerMoved()) {
        stop();
        return;
      }
      if (!aligned) {
        target.scrollIntoView({ block: "start", behavior: "instant" as ScrollBehavior });
        ownY = window.scrollY;
      }
    };

    const onScroll = () => {
      if (readerMoved()) stop();
    };

    const stopEvents = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
    const resize = new ResizeObserver(() => settle());
    const raf = window.requestAnimationFrame(settle);
    const timer = window.setTimeout(() => stop(), 3000);

    function stop() {
      stopped = true;
      resize.disconnect();
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      window.removeEventListener("load", settle);
      window.removeEventListener("scroll", onScroll);
      for (const name of stopEvents) window.removeEventListener(name, stop);
    }

    // Decide from the position the page is in before anything else can move it.
    settle();
    if (stopped) return stop;
    resize.observe(document.body);
    window.addEventListener("load", settle);
    window.addEventListener("scroll", onScroll, { passive: true });
    for (const name of stopEvents) window.addEventListener(name, stop, { passive: true });
    return stop;
  }, [ids]);

  return null;
}
