"use client";

import { useState } from "react";

export function ExpandablePrompt({ prompt }: { prompt: string }) {
  const [open, setOpen] = useState(false);
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={() => setOpen(!open)}
      className="moving-ladder-prompt block min-h-11 w-full text-left"
    >
      <span className={open ? undefined : "line-clamp-3"}>{prompt}</span>
    </button>
  );
}
