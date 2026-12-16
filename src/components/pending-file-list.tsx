"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";

import { createPressHold, type PressHold } from "@/components/tasteKit/contract";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

import { Button } from "@/components/ui/button";

const previewCount = 20;

export function PendingFileList<T>({
  files,
  className,
  renderFile,
}: {
  files: T[];
  className: string;
  renderFile: (file: T, index: number) => ReactNode;
}) {
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="space-y-2">
      <ul
        id={listId}
        aria-label="Pending attachments"
        tabIndex={files.length > 4 ? 0 : undefined}
        className={cn("max-h-64 min-w-0 overflow-y-auto", className)}
      >
        {(expanded ? files : files.slice(0, previewCount)).map(renderFile)}
      </ul>
      {files.length > previewCount && (
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          aria-controls={listId}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Collapse" : `Show all ${files.length}`}
        </Button>
      )}
    </div>
  );
}

export function PendingFileItem({
  name,
  disabled,
  onRemove,
  className,
  children,
}: {
  name: string;
  disabled: boolean;
  onRemove: () => void;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const press = useRef<PressHold | null>(null);

  const cancelHold = useCallback(function cancelHoldAndUnlisten() {
    press.current?.cancel();
    window.removeEventListener("scroll", cancelHoldAndUnlisten, true);
  }, []);

  useEffect(() => cancelHold, [cancelHold, disabled]);

  return (
    <li
      className={cn("relative min-h-11 min-w-0 select-none [-webkit-touch-callout:none]", className)}
      onPointerDown={(event) => {
        if (
          disabled || open || event.button !== 0 ||
          (event.pointerType !== "touch" && event.pointerType !== "pen") ||
          (event.target instanceof Element && event.target.closest("button"))
        ) return;
        press.current ??= createPressHold({
          tolerance: 10,
          schedule: (callback, delay) => window.setTimeout(callback, delay),
          cancel: (handle) => window.clearTimeout(handle as number),
          onHold: () => setOpen(true),
        });
        press.current.down(event.pointerType, event.clientX, event.clientY);
        window.addEventListener("scroll", cancelHold, true);
      }}
      onPointerMove={(event) => press.current?.move(event.clientX, event.clientY)}
      onPointerLeave={cancelHold}
      onLostPointerCapture={cancelHold}
      onPointerCancel={cancelHold}
      onPointerUp={() => {
        press.current?.up();
        window.removeEventListener("scroll", cancelHold, true);
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {children}
      <Popover open={open && !disabled} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="absolute top-0 right-0 grid size-11 items-start justify-items-end p-0.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
            aria-label={`Actions for ${name}`}
            disabled={disabled}
          >
            <span className="grid size-5 place-items-center rounded-full bg-secondary text-secondary-foreground shadow-sm">
              <X className="size-3" aria-hidden="true" />
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-auto max-w-[calc(100dvw-1rem)] p-1" aria-label={`File actions for ${name}`}>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 min-w-11"
            onClick={() => {
              setOpen(false);
              onRemove();
            }}
          >
            Remove
          </Button>
        </PopoverContent>
      </Popover>
    </li>
  );
}
