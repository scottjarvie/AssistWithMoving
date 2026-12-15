import type * as React from "react";

const LANDMARK_SELECTOR =
  'main, nav, aside, header, footer, [role="main"], [role="region"]';

function trapsFixedPosition(el: HTMLElement): boolean {
  if (typeof window === "undefined" || !window.getComputedStyle) {
    return false;
  }
  let current: HTMLElement | null = el;
  while (
    current &&
    current !== document.body &&
    current !== document.documentElement
  ) {
    const style = window.getComputedStyle(current);
    const transform = style.transform || style.getPropertyValue("transform");
    const translate = style.translate || style.getPropertyValue("translate");
    const rotate = style.rotate || style.getPropertyValue("rotate");
    const scale = style.scale || style.getPropertyValue("scale");
    const filter = style.filter || style.getPropertyValue("filter");
    const backdropFilter =
      style.backdropFilter || style.getPropertyValue("backdrop-filter");
    const perspective =
      style.perspective || style.getPropertyValue("perspective");
    const contain = style.contain || style.getPropertyValue("contain");
    const containerType =
      style.containerType || style.getPropertyValue("container-type");
    const willChange =
      style.willChange || style.getPropertyValue("will-change");

    if (
      (transform && transform !== "none") ||
      (translate && translate !== "none") ||
      (rotate && rotate !== "none") ||
      (scale && scale !== "none") ||
      (filter && filter !== "none") ||
      (backdropFilter && backdropFilter !== "none") ||
      (perspective && perspective !== "none") ||
      (contain &&
        contain !== "none" &&
        /\b(layout|paint|strict|content)\b/.test(contain)) ||
      (containerType && containerType !== "normal" && containerType !== "none") ||
      (willChange &&
        willChange !== "auto" &&
        /\b(transform|translate|rotate|scale|filter|backdrop-filter|perspective|contain)\b/.test(
          willChange,
        ))
    ) {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}

/**
 * Resolve a landmark-safe portal container for a floating overlay (tooltip or
 * popover) anchored to `trigger`:
 * 1. Nearest open `<dialog>` (when no ancestor traps `position: fixed`).
 * 2. Nearest safe ARIA landmark (`main`, `nav`, `aside`, `header`, `footer`,
 *    `[role="main"]`, `[role="region"]`) that does not sit inside an ancestor
 *    with `transform`, `filter`, `perspective`, `contain`, or `container-type`.
 * 3. Falls back to `document.body` only when no safe landmark exists.
 */
export function findSafePortalContainer(
  trigger: HTMLElement | null,
): HTMLElement | undefined {
  if (typeof document === "undefined" || !trigger) {
    return undefined;
  }

  const openDialog = trigger.closest<HTMLElement>("dialog[open]");
  if (openDialog && !trapsFixedPosition(openDialog)) {
    return openDialog;
  }

  let current: HTMLElement | null = trigger.parentElement;
  while (
    current &&
    current !== document.body &&
    current !== document.documentElement
  ) {
    if (current.matches(LANDMARK_SELECTOR) && !trapsFixedPosition(current)) {
      return current;
    }
    current = current.parentElement;
  }

  return document.body;
}

/** Compose multiple React refs (callback or ref object) into a single ref callback. */
export function composeRefs<T>(
  ...refs: Array<React.Ref<T> | undefined>
): React.RefCallback<T> {
  return (node) => {
    for (const ref of refs) {
      if (!ref) continue;
      if (typeof ref === "function") {
        ref(node);
      } else {
        (ref as React.MutableRefObject<T | null>).current = node;
      }
    }
  };
}
