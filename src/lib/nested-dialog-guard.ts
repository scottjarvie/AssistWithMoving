/**
 * Guards for a menu, popover or sheet that can host a native `<dialog>` (the
 * shared Feedback Kit opens one from the account menu).
 *
 * While the nested dialog is open it owns the keyboard and the pointer: its
 * Escape closes only itself, Tab stays inside it, and nothing the person does
 * there — or a page scroll behind its backdrop — may dismiss the enclosing
 * surface. Dismissing the surface would unmount the dialog and throw away the
 * person's draft.
 */

/** True when `root` contains an open native dialog, modal or not. */
export function hasOpenNestedDialog(root: ParentNode | null | undefined): boolean {
  if (!root) return false;
  if (root.querySelector("dialog[open]")) return true;
  try {
    return root.querySelector("dialog:modal") !== null;
  } catch {
    // Engines without the :modal selector are already covered by [open].
    return false;
  }
}

/** Keys the enclosing surface must leave to the nested dialog. */
const DIALOG_OWNED_KEYS = new Set(["Escape", "Tab"]);

/**
 * Installs window-level capture listeners for one open surface. They run
 * before Radix's document-level dismissal listeners and before React's root
 * listener, so the enclosing surface never sees a key or scroll that belongs
 * to the nested dialog. Propagation is stopped, never the default: the
 * browser still closes the native dialog on Escape and moves focus on Tab.
 *
 * `onDocumentScroll` keeps the surface's existing "a page scroll dismisses
 * it" behaviour for scrolls of the document itself, outside a nested dialog.
 */
export function installNestedDialogGuard(
  root: () => ParentNode | null | undefined,
  { onDocumentScroll }: { onDocumentScroll?: () => void } = {},
) {
  const onKeyDown = (event: KeyboardEvent) => {
    if (DIALOG_OWNED_KEYS.has(event.key) && hasOpenNestedDialog(root())) event.stopPropagation();
  };
  const onScroll = (event: Event) => {
    if (hasOpenNestedDialog(root())) {
      event.stopPropagation();
      return;
    }
    // Scrolling inside the surface (or any other element) never dismisses it.
    if (event.target === document || event.target === window) onDocumentScroll?.();
  };
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("scroll", onScroll, true);
  return () => {
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("scroll", onScroll, true);
  };
}
