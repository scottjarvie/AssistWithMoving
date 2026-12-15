"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function CopyTextButton({
  text,
  label = "Copy",
  ariaLabel,
  className,
  iconOnly = false,
  describedBy,
}: {
  text: string;
  label?: string;
  ariaLabel?: string;
  className?: string;
  /**
   * `true` shows only the copy glyph at every width; `"phone"` only below the
   * `sm` breakpoint (Law 25: a copy button never takes a whole phone row). The
   * label stays the accessible name and the hover title.
   */
  iconOnly?: boolean | "phone";
  /** Points at what is being copied, so a short visible label stays its name. */
  describedBy?: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  const timer = useRef<number | undefined>(undefined);
  const attempt = useRef(0);
  useEffect(() => {
    const active = attempt;
    return () => {
      active.current++;
      window.clearTimeout(timer.current);
    };
  }, []);

  async function copyText() {
    const current = ++attempt.current;
    window.clearTimeout(timer.current);
    let copied = false;
    try {
      await writeClipboard(text);
      copied = true;
    } catch {
      // Keep the fallback in the button itself, including in narrow sheets.
    }
    if (current !== attempt.current) return;
    setState(copied ? "copied" : "failed");
    timer.current = window.setTimeout(
      () => setState("idle"),
      copied ? 2200 : 3200,
    );
  }

  const shown =
    state === "copied" ? "Copied" : state === "failed" ? "Select text" : label;

  return (
    <span
      className={cn(
        "relative inline-flex min-w-0 max-w-full",
        iconOnly && "shrink-0",
      )}
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={copyText}
        // The name is always set (never left to a live region inside the
        // button, which browsers skip). With visible words it follows them
        // ("Copy" → "Copied" / "Select text"), so it matches what is shown.
        aria-label={
          iconOnly === true || state === "idle" ? (ariaLabel ?? label) : shown
        }
        aria-describedby={describedBy}
        title={iconOnly ? (ariaLabel ?? label) : undefined}
        className={cn(
          "min-w-0 max-w-full px-3 whitespace-normal",
          iconOnly === true && "size-11 p-0",
          iconOnly === "phone" && "max-sm:size-11 max-sm:p-0",
          className,
        )}
      >
        {iconOnly ? (
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <path d={state === "copied" ? "m2 8 4 4 8-9" : "M6 6h8v8H6zM3 11H2V2h9v1"} />
          </svg>
        ) : null}
        <span
          className={
            iconOnly === true
              ? "sr-only"
              : iconOnly === "phone"
                ? "max-sm:sr-only"
                : undefined
          }
        >
          {shown}
        </span>
      </Button>
      {/* Announces the result outside the button, so the button keeps its name. */}
      {state === "idle" ? null : (
        <span role="status" className="sr-only">
          {shown}
        </span>
      )}
    </span>
  );
}

export async function writeClipboard(text: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    // Fall back for embedded browsers or permission-limited contexts.
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.top = "0";
  document.body.appendChild(textarea);
  try {
    textarea.select();
    if (!document.execCommand("copy")) throw new Error("Copy command failed.");
  } finally {
    textarea.remove();
  }
}
