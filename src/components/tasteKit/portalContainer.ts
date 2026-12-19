// assist-taste-kit-portal v0.1.0 sha256:c3f9a4c962d44b4edd5d24c5914e47546eeeabb80bd950fbef9cd81dec65c142
// Synced from assistwithlife shared/taste-kit/portalContainer.ts. Do not edit here; change it upstream and re-sync.
/**
 * Assist With Taste Kit: transform/backdrop-filter-safe landmark portal resolution.
 *
 * Zero external dependencies so every site can sync this file alongside TasteKit.tsx.
 */
export const TASTE_PORTAL_VERSION = "0.1.0";

const LANDMARK_SELECTOR = 'main, nav, aside, header, footer, [role="main"], [role="region"]';

const FIXED_BREAKER_CONTAIN_TOKENS = new Set(["layout", "paint", "strict", "content"]);

const FIXED_BREAKER_WILL_CHANGE = new Set([
  "transform",
  "translate",
  "rotate",
  "scale",
  "filter",
  "backdrop-filter",
  "-webkit-backdrop-filter",
  "perspective",
  "contain",
]);

function readProp(style: CSSStyleDeclaration, prop: string, cssName?: string): string {
  const direct = (style as unknown as Record<string, unknown>)[prop];
  const directVal = typeof direct === "string" ? direct.trim() : "";
  if (directVal && directVal.toLowerCase() !== "none") return directVal;
  if (cssName && typeof style.getPropertyValue === "function") {
    const val = style.getPropertyValue(cssName)?.trim() ?? "";
    if (val) return val;
  }
  return directVal;
}

function isNonNone(value: string): boolean {
  const v = value.trim().toLowerCase();
  return v !== "" && v !== "none";
}

/**
 * Returns true when `el` establishes a containing block for `position: fixed` descendants:
 * `transform`, `translate`, `rotate`, `scale`, `filter`, `backdrop-filter`, `perspective`,
 * `contain` (`layout|paint|strict|content`), `container-type`, or `will-change` of those.
 */
export function hasFixedContainingBlockBreaker(el: Element): boolean {
  const view = el.ownerDocument?.defaultView;
  if (!view || typeof view.getComputedStyle !== "function") return false;
  const style = view.getComputedStyle(el);
  if (!style) return false;

  if (isNonNone(readProp(style, "transform", "transform"))) return true;
  if (isNonNone(readProp(style, "translate", "translate"))) return true;
  if (isNonNone(readProp(style, "rotate", "rotate"))) return true;
  if (isNonNone(readProp(style, "scale", "scale"))) return true;
  if (isNonNone(readProp(style, "filter", "filter"))) return true;
  if (
    isNonNone(readProp(style, "backdropFilter", "backdrop-filter")) ||
    isNonNone(readProp(style, "webkitBackdropFilter", "-webkit-backdrop-filter"))
  ) {
    return true;
  }
  if (isNonNone(readProp(style, "perspective", "perspective"))) return true;

  const contain = readProp(style, "contain", "contain").toLowerCase();
  if (contain && contain !== "none") {
    for (const token of contain.split(/\s+/)) {
      if (FIXED_BREAKER_CONTAIN_TOKENS.has(token)) return true;
    }
  }

  const containerType = readProp(style, "containerType", "container-type").toLowerCase();
  if (containerType && containerType !== "normal" && containerType !== "none") return true;

  const willChange = readProp(style, "willChange", "will-change").toLowerCase();
  if (willChange && willChange !== "auto") {
    for (const token of willChange.split(",")) {
      if (FIXED_BREAKER_WILL_CHANGE.has(token.trim())) return true;
    }
  }

  return false;
}

function isSafeFixedHost(el: Element, doc: Document): boolean {
  let cur: Element | null = el;
  while (cur && cur !== doc.body && cur !== doc.documentElement) {
    if (cur.getAttribute("aria-hidden") === "true" || cur.hasAttribute("inert")) return false;
    if (hasFixedContainingBlockBreaker(cur)) return false;
    cur = cur.parentElement;
  }
  return true;
}

function isOpenModalDialog(dialog: Element): boolean {
  if (!dialog.hasAttribute("open")) return false;
  try {
    if (dialog.matches(":modal")) return true;
  } catch {
    /* Engines without :modal pseudo-class support. */
  }
  return false;
}

/**
 * Finds the safest landmark host for a `position: fixed` overlay (menu, popover, tooltip, toast).
 * Preserves native modal `<dialog>` top-layer hosting, otherwise picks the nearest safe landmark
 * ancestor with no fixed-position containing-block breaker, falling back to a safe `main` landmark
 * or `document.body`.
 */
export function resolveSafePortalContainer(triggerEl: Element | null | undefined): HTMLElement | null {
  const doc = triggerEl?.ownerDocument ?? (typeof document !== "undefined" ? document : null);
  if (!doc) return null;

  if (triggerEl) {
    const dialog = triggerEl.closest("dialog[open]");
    if (dialog && isOpenModalDialog(dialog)) {
      return dialog as HTMLElement;
    }

    const ariaDialog = triggerEl.closest('[role="dialog"], [role="alertdialog"]');
    if (ariaDialog && isSafeFixedHost(ariaDialog, doc)) {
      return ariaDialog as HTMLElement;
    }

    let cur: Element | null = triggerEl;
    while (cur && cur !== doc.body && cur !== doc.documentElement) {
      if (cur.matches(LANDMARK_SELECTOR) && isSafeFixedHost(cur, doc)) {
        return cur as HTMLElement;
      }
      cur = cur.parentElement;
    }
  }

  const mains = doc.querySelectorAll('main, [role="main"]');
  for (let index = 0; index < mains.length; index += 1) {
    const candidate = mains[index];
    if (isSafeFixedHost(candidate, doc)) {
      return candidate as HTMLElement;
    }
  }

  return doc.body;
}
