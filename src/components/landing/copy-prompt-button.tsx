"use client";

import { useEffect, useRef, useState } from "react";

import { writeClipboard } from "@/components/copy-text-button";
import { IconActionButton } from "@/components/tasteKit/TasteKit";

/** A 34px circle to the eye, a full 44px target to the finger (Law 42). */
export function CopyPromptButton({ prompt }: { prompt: string }) {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  const reset = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (reset.current) clearTimeout(reset.current);
    },
    [],
  );
  const message =
    result === "copied" ? "Copied" : result === "failed" ? "Couldn’t copy" : "";

  return (
    <>
      <IconActionButton
        icon={result === "copied" ? "check" : "copy"}
        label={`Copy prompt: ${prompt}`}
        tip={message || "Copy prompt"}
        className="moving-ladder-copy"
        onClick={async () => {
          let copied = true;
          try {
            await writeClipboard(prompt);
          } catch {
            copied = false;
          }
          setResult(copied ? "copied" : "failed");
          if (reset.current) clearTimeout(reset.current);
          reset.current = setTimeout(() => setResult(null), 1800);
        }}
      />
      <span className="sr-only" role="status">
        {message}
      </span>
    </>
  );
}
