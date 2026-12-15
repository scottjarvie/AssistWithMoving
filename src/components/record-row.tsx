"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Checkbox } from "./ui/checkbox";
import "./record-row.css";

/**
 * Recipe 02 · a compact two-line record row with a read-only Peek.
 *
 * Line 1: the bold, clamped title and one non-shrinking primary figure (a
 * date, a count). Line 2: the secondary facts, each giving way evenly. After
 * a measured gap: any trailing control, the select tick and the chevron.
 *
 * Peek opens from the chevron or a press on the row's background, never from
 * a link, button, tick box, label, menu, `[data-no-peek]` or a portaled panel.
 * It shows the untruncated title, every field, the AI provenance and "Open
 * full page". Escape closes it (after any nearer dialog, menu or open
 * disclosure) and returns focus to the chevron.
 */

export type RecordRowField = { label: string; value: ReactNode };

export type RecordRowOpen =
  | { href: string; label?: string; onOpen?: never }
  | { onOpen: () => void; label?: string; href?: never };

/** Presses on these never toggle Peek. */
export const PEEK_IGNORE_SELECTOR = [
  "a",
  "button",
  "input",
  "select",
  "textarea",
  "label",
  "summary",
  "details",
  "[contenteditable]",
  '[role="checkbox"]',
  '[role="menu"]',
  '[role="menuitem"]',
  '[role="dialog"]',
  '[role="listbox"]',
  "[data-no-peek]",
  "[data-record-peek]",
].join(", ");

/** Open layers nearer than a Peek: Escape belongs to them first. */
const NEARER_LAYER_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
].join(", ");

const TYPING_SELECTOR =
  'textarea, select, [contenteditable]:not([contenteditable="false"]), input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="reset"])';

/** True when a press on `target` inside `row` should toggle the row's Peek. */
export function pressTogglesPeek(target: EventTarget | null, row: Element | null) {
  if (!(target instanceof Element) || !row) return false;
  // React bubbles events from portaled panels (popovers, menus) through the
  // row; they are not inside it in the document.
  if (!row.contains(target)) return false;
  const ignored = target.closest(PEEK_IGNORE_SELECTOR);
  return !ignored || !row.contains(ignored);
}

/**
 * Open Peeks, most recently opened or touched last. Escape closes the one
 * that holds focus, otherwise the top of this stack, one Peek per press.
 */
type OpenPeek = { token: symbol; row: () => HTMLElement | null };
const openPeeks: OpenPeek[] = [];

function forgetPeek(token: symbol) {
  const index = openPeeks.findIndex((entry) => entry.token === token);
  if (index >= 0) openPeeks.splice(index, 1);
}

function raisePeek(entry: OpenPeek) {
  forgetPeek(entry.token);
  openPeeks.push(entry);
}

/** The Peek an Escape press belongs to. */
export function escapeTarget(active: Element | null): symbol | null {
  if (active && active !== document.body) {
    for (let index = openPeeks.length - 1; index >= 0; index--) {
      if (openPeeks[index].row()?.contains(active)) return openPeeks[index].token;
    }
  }
  return openPeeks.at(-1)?.token ?? null;
}

export function RecordRow({
  title,
  icon,
  primary,
  secondary,
  open,
  select,
  trailing,
  fields,
  provenance,
  peek,
  className,
  titleClassName,
}: {
  /** The record's name, shown clamped on the row and whole in Peek. */
  title: string;
  /** The leading icon or thumbnail. */
  icon?: ReactNode;
  /** The one figure that never shrinks: a date, a count, a status. */
  primary?: ReactNode;
  /** The second line: short facts that share the row evenly. */
  secondary?: ReactNode[];
  /** Opens the record's full view; the title and "Open full page" use it. */
  open?: RecordRowOpen;
  select?: {
    checked: boolean;
    onChange: (checked: boolean) => void;
    label?: string;
  };
  /** A control that stays on the row (it never toggles Peek). */
  trailing?: ReactNode;
  /** Labelled facts shown in Peek. */
  fields?: RecordRowField[];
  /** The AI provenance stamp, shown in Peek when the record has one. */
  provenance?: ReactNode;
  /** Anything else Peek should show. */
  peek?: ReactNode;
  className?: string;
  titleClassName?: string;
}) {
  const [peekOpen, setPeekOpen] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const chevron = useRef<HTMLButtonElement>(null);
  const id = useId();
  const titleId = `${id}-title`;
  const peekId = `${id}-peek`;
  const facts = (secondary ?? []).filter(
    (fact) => fact !== null && fact !== undefined && fact !== false && fact !== "",
  );

  const entry = useRef<OpenPeek>({
    token: Symbol("record-row"),
    row: () => row.current,
  });

  // Read synchronously by `touch`, which can run before React re-renders
  // (focus returning to the chevron right after a close).
  const openNow = useRef(false);

  const toggle = useCallback((next: boolean) => {
    openNow.current = next;
    setPeekOpen(next);
    if (next) raisePeek(entry.current);
    else forgetPeek(entry.current.token);
  }, []);

  useEffect(() => {
    if (!peekOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const element = row.current;
      if (!element) return;
      const active = document.activeElement;
      if (escapeTarget(active) !== entry.current.token) return;
      if (active instanceof Element && active.matches(TYPING_SELECTOR)) return;
      if (document.querySelector(NEARER_LAYER_SELECTOR)) return;
      // A disclosure open inside the row closes before the Peek does.
      const disclosure =
        active instanceof Element ? active.closest("details[open]") : null;
      if (disclosure && element.contains(disclosure)) {
        event.preventDefault();
        (disclosure as HTMLDetailsElement).open = false;
        disclosure.querySelector<HTMLElement>("summary")?.focus();
        return;
      }
      // Claim the press so no other open Peek also closes on it.
      event.preventDefault();
      toggle(false);
      chevron.current?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [peekOpen, toggle]);

  useEffect(() => {
    const current = entry.current;
    return () => forgetPeek(current.token);
  }, []);

  // Touching or focusing an open Peek's row makes it the one Escape closes.
  const touch = () => {
    if (openNow.current) raisePeek(entry.current);
  };

  function onRowClick(event: MouseEvent<HTMLDivElement>) {
    if (!pressTogglesPeek(event.target, row.current)) return;
    // A drag that selected text is reading, not a press.
    if (typeof window !== "undefined" && window.getSelection?.()?.toString()) {
      return;
    }
    toggle(!peekOpen);
  }

  const openLabel = open?.label ?? `Open ${title}`;
  // When the name is the visible title, it needs no separate label.
  const ariaLabel = openLabel === title ? undefined : openLabel;
  const titleNode = open?.href ? (
    <Link
      href={open.href}
      id={titleId}
      aria-label={ariaLabel}
      className={cn("record-row-title record-row-title--action", titleClassName)}
    >
      {title}
    </Link>
  ) : open?.onOpen ? (
    <button
      type="button"
      id={titleId}
      aria-label={ariaLabel}
      onClick={open.onOpen}
      className={cn("record-row-title record-row-title--action", titleClassName)}
    >
      {title}
    </button>
  ) : (
    <span id={titleId} className={cn("record-row-title", titleClassName)}>
      {title}
    </span>
  );

  return (
    <div
      ref={row}
      role="listitem"
      data-record-row=""
      data-peek-open={peekOpen ? "" : undefined}
      className={cn("record-row", className)}
      onClick={onRowClick}
      onPointerDown={touch}
      onFocus={touch}
    >
      <div className="record-row-head">
        {icon ? <span className="record-row-icon">{icon}</span> : null}
        <div className="record-row-text">
          <div className="record-row-line">
            <span className="record-row-title-wrap">{titleNode}</span>
            {primary !== undefined && primary !== null && primary !== "" ? (
              <span className="record-row-primary">{primary}</span>
            ) : null}
          </div>
          {facts.length ? (
            <div className="record-row-meta">
              {facts.map((fact, index) => (
                <span key={index} className="record-row-fact">
                  {fact}
                </span>
              ))}
            </div>
          ) : null}
        </div>
        <div className="record-row-controls">
          {trailing ? (
            <span className="record-row-trailing" data-no-peek="">
              {trailing}
            </span>
          ) : null}
          {select ? (
            <label
              className="record-row-select"
              aria-label={select.label ?? `Select ${title}`}
            >
              <Checkbox
                checked={select.checked}
                onCheckedChange={(checked) => select.onChange(checked === true)}
              />
            </label>
          ) : null}
          <button
            ref={chevron}
            type="button"
            className="record-row-chevron"
            aria-label="Peek"
            aria-describedby={titleId}
            aria-expanded={peekOpen}
            aria-controls={peekOpen ? peekId : undefined}
            title={peekOpen ? "Close peek" : "Peek"}
            onClick={() => toggle(!peekOpen)}
          >
            <ChevronDown aria-hidden="true" className="size-4" />
          </button>
        </div>
      </div>
      {peekOpen ? (
        <div
          id={peekId}
          role="region"
          aria-label={`${title} — peek`}
          className="record-row-peek"
          data-record-peek=""
        >
          <p className="record-row-peek-title">{title}</p>
          {fields?.length ? (
            <dl className="record-row-peek-fields">
              {fields.map((field) => (
                <div key={field.label}>
                  <dt>{field.label}</dt>
                  <dd>{field.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {peek ? <div className="record-row-peek-body">{peek}</div> : null}
          {provenance ? (
            <div className="record-row-peek-provenance">{provenance}</div>
          ) : null}
          {open ? (
            open.href ? (
              <Link href={open.href} className="record-row-peek-open">
                Open full page <span aria-hidden="true">→</span>
              </Link>
            ) : (
              <button
                type="button"
                className="record-row-peek-open"
                onClick={open.onOpen}
              >
                Open full page <span aria-hidden="true">→</span>
              </button>
            )
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
