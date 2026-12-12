"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function CopyTextButton({
  text,
  label = "Copy",
  ariaLabel,
  className,
}: {
  text: string;
  label?: string;
  ariaLabel?: string;
  className?: string;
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

  return (
    <span className="relative inline-flex min-w-0 max-w-full">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={copyText}
        aria-label={ariaLabel ?? label}
        className={cn("min-w-0 max-w-full px-3 whitespace-normal", className)}
      >
        <span role={state === "idle" ? undefined : "status"}>
          {state === "copied"
            ? "Copied"
            : state === "failed"
              ? "Select text"
              : label}
        </span>
      </Button>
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
