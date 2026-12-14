"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type KeyboardEvent } from "react";
import { usePathname } from "next/navigation";
import { Dialog, Popover } from "radix-ui";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { hasOpenNestedDialog, installNestedDialogGuard } from "@/lib/nested-dialog-guard";

const subscribe = (callback: () => void) => {
  if (typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia("(max-width: 639px)");
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
};

/**
 * One opener. The account menu is a dropdown under its button at every width
 * (Law 15); the family roster, opened from the footer, is a sheet on phones.
 */
export function FamilySurface({ label, title, trigger, children, roster = false, defaultOpen = false }: {
  label: string; title: string; trigger: ReactNode;
  children: (close: () => void) => ReactNode; roster?: boolean;
  /** Open on mount: a lazily loaded surface whose opener was already pressed. */
  defaultOpen?: boolean;
}) {
  const livePhone = useSyncExternalStore(subscribe, () => typeof window.matchMedia === "function" && window.matchMedia("(max-width: 639px)").matches, () => false);
  const [open, setOpen] = useState(defaultOpen);
  const opener = useRef<HTMLButtonElement>(null);
  // The surface content, so every dismissal path can ask whether a native
  // dialog opened from inside it (the Feedback Kit modal) is still open.
  const content = useRef<HTMLDivElement | null>(null);
  const [nestedOpen, setNestedOpen] = useState(false);
  const observer = useRef<MutationObserver | null>(null);
  const attachContent = useCallback((node: HTMLDivElement | null) => {
    content.current = node;
    observer.current?.disconnect();
    observer.current = null;
    if (!node) { setNestedOpen(false); return; }
    observer.current = new MutationObserver(() => setNestedOpen(hasOpenNestedDialog(node)));
    observer.current.observe(node, { subtree: true, attributes: true, attributeFilter: ["open"] });
    // Radix re-attaches this ref on re-render; re-read rather than assume closed.
    setNestedOpen(hasOpenNestedDialog(node));
  }, []);
  // A breakpoint change remounts the surface; hold the layout while a nested
  // dialog is open (a phone rotated mid-draft) so the draft survives.
  const [phone, setPhone] = useState(roster && livePhone);
  const wantsSheet = roster && livePhone;
  if (phone !== wantsSheet && !nestedOpen) setPhone(wantsSheet);
  const pathname = usePathname();
  const key = `${pathname}-${phone}`;
  const [surfaceKey, setSurfaceKey] = useState(key);
  if (surfaceKey !== key) { setSurfaceKey(key); setOpen(false); }
  const nested = () => hasOpenNestedDialog(content.current);
  // Radix outside-interaction callbacks: keep the surface while the dialog is open.
  const keepForNested = (event: { preventDefault: () => void }) => { if (nested()) event.preventDefault(); };
  useEffect(() => {
    const close = () => { if (!hasOpenNestedDialog(content.current)) setOpen(false); };
    window.addEventListener("hashchange", close);
    return () => window.removeEventListener("hashchange", close);
  }, []);
  useEffect(() => {
    if (!open) return;
    // Escape, Tab and scroll belong to an open nested dialog. A document
    // scroll still dismisses the desktop ledger; internal scrolling never does.
    return installNestedDialogGuard(() => content.current, { onDocumentScroll: phone ? undefined : () => setOpen(false) });
  }, [open, phone]);
  // Remounting on route/breakpoint changes closes the surface without moving focus.
  // Menu rows call this; while a nested dialog is open it owns the screen.
  const close = () => { if (!nestedOpen) setOpen(false); };
  const changeOpen = (next: boolean) => { if (next || !nested()) setOpen(next); };
  const button = <Button ref={opener} size="icon-touch" variant="ghost" className={roster ? "family-all" : "rounded-full site-menu-trigger"} aria-label={label} aria-expanded={open} onKeyDown={event => {
    if (!roster && (event.key === "ArrowDown" || event.key === "ArrowUp")) { event.preventDefault(); setOpen(true); }
  }} onPointerDown={event => { opener.current = event.currentTarget; }}>{trigger}</Button>;
  const navigateLedger = (event: KeyboardEvent<HTMLDivElement>) => {
    if (roster || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    // Keys typed inside a nested dialog are the dialog's, and its controls are
    // not ledger rows.
    if ((event.target as Element).closest?.("dialog") || nested()) return;
    const targets = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(":is(a[href], button):not(:disabled):not([tabindex='-1'])"))
      .filter((target) => !target.closest("dialog"));
    const index = targets.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? targets.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + targets.length) % targets.length;
    if (targets[next]) { event.preventDefault(); targets[next].focus(); }
  };
  const focusFirstLink = (event: Event) => {
    const content = event.target as HTMLElement;
    const link = content.querySelector<HTMLAnchorElement>("a[href]");
    if (link) { event.preventDefault(); link.focus(); }
  };
  const restore = (event: Event) => { event.preventDefault(); opener.current?.focus(); };
  if (phone) return <Dialog.Root key={`${pathname}-phone`} open={open} onOpenChange={changeOpen}>
    <Dialog.Trigger asChild>{button}</Dialog.Trigger>
    <Dialog.Portal><Dialog.Overlay className="family-scrim" onClick={close} />
      <Dialog.Content ref={attachContent} onKeyDown={navigateLedger} aria-modal="true" onOpenAutoFocus={focusFirstLink} className={`family-sheet ${roster ? "family-roster" : "account-surface"}`} aria-describedby={undefined} onCloseAutoFocus={restore} onPointerDownOutside={event => event.preventDefault()} onFocusOutside={keepForNested}>
        <div className="family-sheet-header"><Dialog.Title>{title}</Dialog.Title><Dialog.Close asChild><Button size="icon-touch" variant="ghost" aria-label="Close"><X aria-hidden="true" /></Button></Dialog.Close></div>
        <div className="family-sheet-scroll">{children(close)}</div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
  return <Popover.Root key={`${pathname}-desktop`} open={open} onOpenChange={changeOpen} modal={false}>
    <Popover.Trigger asChild>{button}</Popover.Trigger>
    <Popover.Portal><Popover.Content ref={attachContent} onPointerDownOutside={keepForNested} onFocusOutside={keepForNested} onKeyDown={navigateLedger} onOpenAutoFocus={focusFirstLink} align="end" side={roster ? "top" : "bottom"} sideOffset={8} collisionPadding={8} className={`family-popover ${roster ? "family-roster" : "account-surface"}`} aria-label={title} onCloseAutoFocus={restore}>
      {roster && <h2 className="family-roster-title">{title}</h2>}{children(close)}
    </Popover.Content></Popover.Portal>
  </Popover.Root>;
}
