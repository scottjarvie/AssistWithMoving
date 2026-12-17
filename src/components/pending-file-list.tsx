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
  type PointerEvent,
  type RefObject,
} from "react";
import { X } from "lucide-react";

import { TASTE_PRESS_HOLD_MS } from "@/components/tasteKit/contract";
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

function isTouchOrPen(pointerType: unknown) {
  return pointerType === "touch" || pointerType === "pen";
}

type RemovalContact = {
  pointerId: number;
  x: number;
  y: number;
  startedAt: number;
  active: boolean;
  allowed: boolean;
};

function RemoveFileButton({ name, disabled, onRemove }: {
  name: string;
  disabled: boolean;
  onRemove: () => void;
}) {
  const contact = useRef<RemovalContact | null>(null);
  const cancelContact = useCallback(function cancelTouch() {
    if (contact.current?.active) contact.current.allowed = false;
    window.removeEventListener("scroll", cancelTouch, true);
  }, []);

  useEffect(() => cancelContact, [cancelContact, disabled]);

  function movedTooFar(event: PointerEvent<HTMLButtonElement>, press: RemovalContact) {
    return Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10;
  }

  return (
    <button
      type="button"
      className="absolute top-0 right-0 grid size-11 items-start justify-items-end p-0.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
      aria-label={`Remove ${name}`}
      data-pending-file-action
      disabled={disabled}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.repeat) event.preventDefault();
      }}
      onPointerDown={(event) => {
        cancelContact();
        contact.current = null;
        if (event.button !== 0 || !isTouchOrPen(event.pointerType)) return;
        contact.current = {
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          startedAt: performance.now(),
          active: true,
          allowed: true,
        };
        window.addEventListener("scroll", cancelContact, true);
      }}
      onPointerMove={(event) => {
        const press = contact.current;
        if (press?.active && press.pointerId === event.pointerId && movedTooFar(event, press)) {
          cancelContact();
        }
      }}
      onPointerUp={(event) => {
        const press = contact.current;
        if (!press?.active || press.pointerId !== event.pointerId) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        press.allowed &&=
          !movedTooFar(event, press) &&
          performance.now() - press.startedAt < TASTE_PRESS_HOLD_MS &&
          event.clientX >= bounds.left && event.clientX < bounds.right &&
          event.clientY >= bounds.top && event.clientY < bounds.bottom;
        press.active = false;
        cancelContact();
      }}
      onPointerLeave={cancelContact}
      onPointerCancel={cancelContact}
      onLostPointerCapture={cancelContact}
      onContextMenu={(event) => event.preventDefault()}
      onClick={(event) => {
        const press = contact.current;
        const native = event.nativeEvent;
        const touchClick = "pointerType" in native && isTouchOrPen(native.pointerType);
        const pointerClick = event.detail > 0 || touchClick;
        if (pointerClick && (press ? press.active || !press.allowed : touchClick)) {
          event.preventDefault();
          return;
        }
        contact.current = null;
        onRemove();
      }}
    >
      <span className="grid size-5 place-items-center rounded-full bg-secondary text-secondary-foreground shadow-sm">
        <X className="size-3" aria-hidden="true" />
      </span>
    </button>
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
  const restoreAfterRemove = useContext(FileListFocus);

  function removeFile() {
    restoreAfterRemove?.(index);
    onRemove();
  }

  return (
    <li
      className={cn("relative min-h-11 min-w-0 select-none [-webkit-touch-callout:none]", className)}
      onContextMenu={(event) => event.preventDefault()}
    >
      {children}
      <RemoveFileButton name={name} disabled={disabled} onRemove={removeFile} />
    </li>
  );
}
