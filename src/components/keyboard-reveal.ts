"use client";

import { useEffect, type RefObject } from "react";

/**
 * Scrolling chip strips (filters, saved views, stat chips) move a focused chip
 * fully into view for keyboard focus only. A pointer press leaves the strip
 * exactly where it was, so the first click lands on what the person aimed at.
 */

type Modality = "keyboard" | "pointer";

let modality: Modality = "keyboard";
let installed = false;

function installModalityListeners() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener(
    "pointerdown",
    () => {
      modality = "pointer";
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.metaKey || event.altKey || event.ctrlKey) return;
      modality = "keyboard";
    },
    true,
  );
}

export function lastInputModality(): Modality {
  return modality;
}

/** For tests: pretend the last input came from this modality. */
export function setInputModalityForTest(next: Modality) {
  installModalityListeners();
  modality = next;
}

type Edges = { left: number; right: number };

/**
 * How far to scroll a strip so a chip sits wholly inside it, with its focus
 * ring clear of the strip's edges. The clearance shrinks to an even share of
 * the room that is left (4–24px); a chip wider than the strip keeps its start
 * in view. Positive means scroll right.
 */
export function revealDelta(strip: Edges, chip: Edges): number {
  const stripWidth = strip.right - strip.left;
  const chipWidth = chip.right - chip.left;
  const room = stripWidth - chipWidth;
  if (room < 8) return chip.left - (strip.left + 4);
  const clearance = Math.max(4, Math.min(24, room / 2));
  if (chip.left < strip.left + clearance) {
    return chip.left - (strip.left + clearance);
  }
  if (chip.right > strip.right - clearance) {
    return chip.right - (strip.right - clearance);
  }
  return 0;
}

const CHIP_SELECTOR = "[data-chip], label, button, a, [role='tab']";

function chipFor(target: Element, strip: HTMLElement): HTMLElement | null {
  let chip = target.closest<HTMLElement>(CHIP_SELECTOR);
  // A chip inside a chip (a remove button inside a filter pill) reveals the pill.
  while (chip?.parentElement) {
    const outer = chip.parentElement.closest<HTMLElement>(CHIP_SELECTOR);
    if (!outer || !strip.contains(outer) || outer === strip) break;
    chip = outer;
  }
  return chip && strip.contains(chip) && chip !== strip ? chip : null;
}

/** Keyboard-only reveal for one scrolling strip. */
export function useKeyboardReveal(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    installModalityListeners();
    const strip = ref.current;
    if (!strip) return;
    let pointerScroll: number | null = null;

    const onPointerDown = () => {
      pointerScroll = strip.scrollLeft;
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!(event.target instanceof Element)) return;
      if (modality === "pointer") {
        // Undo any scroll the browser makes to show a pressed chip.
        if (pointerScroll !== null && strip.scrollLeft !== pointerScroll) {
          strip.scrollLeft = pointerScroll;
        }
        pointerScroll = null;
        return;
      }
      const chip = chipFor(event.target, strip);
      if (!chip) return;
      const delta = revealDelta(
        strip.getBoundingClientRect(),
        chip.getBoundingClientRect(),
      );
      if (delta) strip.scrollLeft += delta;
    };

    strip.addEventListener("pointerdown", onPointerDown);
    strip.addEventListener("focusin", onFocusIn);
    return () => {
      strip.removeEventListener("pointerdown", onPointerDown);
      strip.removeEventListener("focusin", onFocusIn);
    };
  }, [ref]);
}
