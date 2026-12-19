"use client";

import { useEffect, useId, useRef, useState } from "react";

/**
 * A prompt that starts whole and can be folded to two lines to scan a list.
 * The text is never clamped until the toggle exists: the server HTML (and a
 * page with scripts off) shows every word, and the "Show less" button appears
 * only once the browser has measured the prompt as longer than two lines.
 */
export function ExpandablePrompt({
  prompt,
  title,
}: {
  prompt: string;
  title: string;
}) {
  const id = useId();
  const textRef = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const measure = () => {
      const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
      if (!Number.isFinite(lineHeight) || lineHeight <= 0) return;
      // scrollHeight is the full text height whether or not it is clamped.
      setLong(el.scrollHeight > lineHeight * 2 + 1);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const clamped = long && !open;
  return (
    <>
      <div
        id={id}
        ref={textRef}
        className={clamped ? "moving-ladder-prompt line-clamp-2" : "moving-ladder-prompt"}
      >
        {prompt}
      </div>
      {long ? (
        <button
          type="button"
          className="moving-ladder-more"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((value) => !value)}
        >
          <span>{open ? "Show less" : "Show more"}</span>
          <span className="sr-only">: {title}</span>
        </button>
      ) : null}
    </>
  );
}
