"use client";

/**
 * Opens the FAQ entry a #link points at (/ai#permissions, #boundaries,
 * #troubleshooting, #tools…).
 *
 * Those sections became FAQ entries in Taste Lab round 2 (Law 24). Links from
 * elsewhere on the site, from /ai.txt or from an old bookmark still land on
 * them, open, with the question near the top. Prompt and example anchors now
 * live on the Ideas tab and are sent there. A malformed fragment is ignored.
 */
import { useEffect } from "react";

/**
 * Anchors whose content moved to the Ideas tab, mapped to the section they now
 * land on there (null: the top of the tab).
 */
const IDEAS_ANCHORS: Record<string, string | null> = {
  ideas: null,
  prompts: "prompts",
  "example-prompts": "prompts",
  examples: "moving-examples",
  "moving-examples": "moving-examples",
};

/** Where an old /ai#anchor now lives on the Ideas tab, or null if it isn't an Ideas anchor. */
export function ideasDestination(id: string): string | null {
  if (!Object.hasOwn(IDEAS_ANCHORS, id)) return null;
  const section = IDEAS_ANCHORS[id];
  return section ? `/ai/ideas#${section}` : "/ai/ideas";
}

/** Older section names that now live inside a FAQ entry. */
const ANCHOR_ALIASES: Record<string, string> = {
  access: "permissions",
  grant: "permissions",
  "never-permitted": "boundaries",
  limits: "boundaries",
  safety: "safety",
  doors: "other-ways",
  "connection-doors": "other-ways",
  status: "checked",
  "connection-truth": "checked",
  catalog: "tools",
  "tool-catalog": "tools",
  "manual-handoff": "no-connection",
  fallback: "no-connection",
  docs: "for-your-ai",
  setup: "steps",
};

/** The fragment as an id, or null when it is empty or not valid percent-encoding. */
export function fragmentId(hash: string): string | null {
  const raw = hash.replace(/^#/, "");
  if (!raw) return null;
  try {
    return decodeURIComponent(raw) || null;
  } catch {
    return null;
  }
}

export function FaqHashOpener() {
  useEffect(() => {
    let timers: number[] = [];
    let userMoved = false;
    const stop = () => {
      userMoved = true;
    };
    const clear = () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers = [];
    };
    function openTarget() {
      clear();
      userMoved = false;
      const raw = fragmentId(window.location.hash);
      if (!raw) return;
      const ideas = ideasDestination(raw);
      if (ideas) {
        window.location.replace(ideas);
        return;
      }
      const id = ANCHOR_ALIASES[raw] ?? raw;
      const target = document.getElementById(id);
      if (!target) return;
      // Old bookmarks may now point to a disclosure inside a broader answer.
      for (let node: HTMLElement | null = target; node; node = node.parentElement) {
        if (node instanceof HTMLDetailsElement) node.open = true;
      }
      // Layout keeps moving while the page hydrates and fonts arrive, so align
      // again a few times — never after the person scrolls themselves.
      const align = () => {
        if (!userMoved) target.scrollIntoView({ block: "start" });
      };
      window.requestAnimationFrame(align);
      for (const delay of [120, 400, 1000]) {
        timers.push(window.setTimeout(align, delay));
      }
      void document.fonts?.ready.then(align);
    }
    openTarget();
    window.addEventListener("hashchange", openTarget);
    const events = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
    for (const event of events) {
      window.addEventListener(event, stop, { passive: true });
    }
    return () => {
      clear();
      window.removeEventListener("hashchange", openTarget);
      for (const event of events) window.removeEventListener(event, stop);
    };
  }, []);
  return null;
}
