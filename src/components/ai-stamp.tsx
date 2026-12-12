"use client";

import { useEffect, useRef, useState } from "react";
import { MovingIcon } from "./icons/MovingIcon";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export function shortTime(time: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - time) / 60000));
  if (minutes < 1) return "now";
  if (minutes < 60) return minutes + "m ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h ago";
  if (minutes < 43200) return Math.floor(minutes / 1440) + "d ago";
  return new Date(time).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year:
      new Date(time).getFullYear() !== new Date(now).getFullYear()
        ? "numeric"
        : undefined,
  });
}

export function AiStamp({ at, source }: { at: number; source: string }) {
  const timer = useRef<number | undefined>(undefined);
  const [tip, setTip] = useState(false);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const clock = window.setInterval(() => setNow(Date.now()), 60000);
    return () => {
      window.clearInterval(clock);
      window.clearTimeout(timer.current);
    };
  }, []);
  function cancel() {
    window.clearTimeout(timer.current);
    setTip(false);
  }
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        cancel();
        setOpen(value);
      }}
    >
      <Tooltip open={!open && tip} onOpenChange={setTip}>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="relative inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md px-1 text-xs tabular-nums text-muted-foreground hover:bg-muted"
              aria-label={`AI provenance · ${source}`}
              onPointerDown={(event) => {
                if (event.pointerType !== "mouse") {
                  cancel();
                  timer.current = window.setTimeout(() => setTip(true), 400);
                }
              }}
              onPointerCancel={cancel}
              onPointerUp={cancel}
              onPointerLeave={cancel}
              onClick={cancel}
            >
              <MovingIcon id="ai-provenance" size={19} />
              <time dateTime={new Date(at).toISOString()}>
                {shortTime(at, now)}
              </time>
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent
          collisionPadding={8}
          className="max-w-[min(18rem,calc(100vw-16px))] wrap-anywhere"
        >
          {source}
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        aria-label="Record provenance"
        collisionPadding={8}
        className="max-h-[var(--radix-popover-content-available-height)] max-w-[calc(100vw-16px)] overflow-auto text-sm wrap-anywhere"
      >
        <p>{source}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {new Date(at).toLocaleString()}
        </p>
      </PopoverContent>
    </Popover>
  );
}
