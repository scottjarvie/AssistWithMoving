"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { X } from "lucide-react";

import { createPressHold, type PressHold } from "@/components/tasteKit/contract";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

import { Button } from "@/components/ui/button";

const previewCount = 20;
const FileListFocus = createContext<((index: number) => void) | null>(null);

export function PendingFileList<T>({
  files,
  className,
  pickerFocus,
  renderFile,
}: {
  files: T[];
  className: string;
  pickerFocus: RefObject<{ focus: () => void } | null>;
  renderFile: (file: T, index: number) => ReactNode;
}) {
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const focusIndex = useRef<number | null>(null);
  const restoreAfterRemove = useCallback((index: number) => {
    focusIndex.current = index;
  }, []);

  useLayoutEffect(() => {
    const index = focusIndex.current;
    if (index === null) return;
    focusIndex.current = null;
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>("[data-pending-file-action]");
    const target = buttons?.[Math.min(index, buttons.length - 1)] ?? pickerFocus.current;
    target?.focus();
  }, [files.length, pickerFocus]);

  if (expanded && files.length <= previewCount) setExpanded(false);
  if (!files.length) return null;

  return (
    <FileListFocus.Provider value={restoreAfterRemove}>
      <div className="space-y-2">
        <ul
          ref={list}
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

    </FileListFocus.Provider>
  );
}

export function PendingFileItem({
  name,
  index,
  disabled,
  onRemove,
  className,
  children,
}: {
  name: string;
  index: number;
  disabled: boolean;
  onRemove: () => void;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const restoreAfterRemove = useContext(FileListFocus);
  const press = useRef<PressHold | null>(null);
  const ignoreRelease = useRef(false);
  const removed = useRef(false);

  const cancelHold = useCallback(function cancelHoldAndUnlisten() {
    press.current?.cancel();
    window.removeEventListener("scroll", cancelHoldAndUnlisten, true);
  }, []);

  const cancelReleaseClick = useCallback((event: MouseEvent) => {
    if (event.detail > 0) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, []);

  const clearReleaseGuard = useCallback(function clearGuard() {
    ignoreRelease.current = false;
    window.removeEventListener("pointerdown", clearGuard, true);
    window.removeEventListener("keydown", clearGuard, true);
    window.removeEventListener("click", cancelReleaseClick, true);
  }, [cancelReleaseClick]);

  useEffect(() => () => {
    cancelHold();
    clearReleaseGuard();
  }, [cancelHold, clearReleaseGuard, disabled]);

  function changeOpen(next: boolean) {
    if (!next) clearReleaseGuard();
    setOpen(next);
  }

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
          onHold: () => {
            // A held touch may still emit a click or focus event on release.
            // Dismissal resumes on the next real pointer or keyboard action.
            ignoreRelease.current = true;
            window.addEventListener("pointerdown", clearReleaseGuard, true);
            window.addEventListener("keydown", clearReleaseGuard, true);
            window.addEventListener("click", cancelReleaseClick, true);
            setOpen(true);
          },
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
      <Popover open={open && !disabled} onOpenChange={changeOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="absolute top-0 right-0 grid size-11 items-start justify-items-end p-0.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
            aria-label={`Actions for ${name}`}
            data-pending-file-action
            disabled={disabled}
          >
            <span className="grid size-5 place-items-center rounded-full bg-secondary text-secondary-foreground shadow-sm">
              <X className="size-3" aria-hidden="true" />
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="w-auto max-w-[calc(100dvw-1rem)] p-1"
          aria-label={`File actions for ${name}`}
          onOpenAutoFocus={(event) => {
            if (ignoreRelease.current) event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (ignoreRelease.current) event.preventDefault();
          }}
          onCloseAutoFocus={(event) => {
            if (removed.current) event.preventDefault();
          }}
        >
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 min-w-11"
            onClick={(event) => {
              removed.current = true;
              changeOpen(false);
              if (event.detail === 0) restoreAfterRemove?.(index);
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
