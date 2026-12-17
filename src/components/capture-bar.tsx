"use client";

import Link from "next/link";
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
  type Ref,
} from "react";
import { useQuery } from "convex/react";
import { ArrowUp, Camera, Mic, Paperclip, Video } from "lucide-react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { FilePickFeedback } from "./file-pick-feedback";
import { PackingRoute } from "./packing-route";

type Target = {
  householdId: Id<"households">;
  moveId: Id<"moves">;
  moveTitle: string;
};

function ContextPicker({
  target,
  context,
  select,
}: {
  target: Target;
  context: string;
  select: (value: string) => void;
}) {
  const { householdId, moveId } = target;
  const rooms = useQuery(api.moveSpaces.listPickerForMove, { householdId, moveId });
  const boxes = useQuery(api.boxes.listPickerForMove, { householdId, moveId });
  return (
    <select
      aria-label="Capture context"
      className="h-11 w-full rounded-lg border border-edge bg-background px-2"
      value={context}
      onChange={(event) => select(event.target.value)}
    >
      <option value="">Move · {target.moveTitle}</option>
      <optgroup label="Rooms and spaces">
        {rooms?.map((room) => (
          <option
            key={room._id}
            value={`Space: ${room.name} (${room.kind}, ${room._id})`}
          >
            {room.name} ·{" "}
            {room.kind === "originRoom"
              ? "Origin"
              : room.kind === "destinationRoom"
                ? "Destination"
                : room.kind}
          </option>
        ))}
      </optgroup>
      <optgroup label="Boxes">
        {boxes?.map((box) => (
          <option key={box._id} value={`Box: ${box.code} (${box._id})`}>
            {box.code}
          </option>
        ))}
      </optgroup>
    </select>
  );
}

type Picker = "voice" | "camera" | "files";

export function CaptureBar({
  target,
  text,
  setText,
  context,
  select,
  attach,
  locked,
  ready,
  send,
  media,
  options,
  clearOptions,
  status,
  checkingFiles,
  fileRefusal,
  focusPickerRef,
  hasFiles,
}: {
  target: Target;
  text: string;
  setText: (value: string) => void;
  context: string;
  select: (value: string) => void;
  attach: (files: File[]) => void;
  locked: boolean;
  ready: boolean;
  send: () => void;
  media: ReactNode;
  options: ReactNode;
  clearOptions: () => void;
  status: string | null;
  checkingFiles: boolean;
  fileRefusal: string | null;
  focusPickerRef: Ref<{ focus: () => void }>;
  hasFiles: boolean;
}) {
  const form = useRef<HTMLFormElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const filesButton = useRef<HTMLButtonElement>(null);
  const kind = useRef<Picker>("files");
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [depth, setDepth] = useState("Quick");
  const open = Boolean(
    expanded || text || context || hasFiles || depth !== "Quick" || dragging || checkingFiles || fileRefusal,
  );

  useImperativeHandle(focusPickerRef, () => ({
    focus() {
      setExpanded(true);
      requestAnimationFrame(() => filesButton.current?.focus());
    },
  }), []);

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (
        event.target instanceof Node &&
        !form.current?.contains(event.target)
      ) {
        setExpanded(false);
        if (!context) setChoosing(false);
      }
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [open, context]);

  function pick(next: Picker) {
    const input = picker.current;
    if (!input || locked) return;
    kind.current = next;
    input.multiple = kind.current === "files";
    input.accept =
      kind.current === "camera"
        ? "image/*"
        : kind.current === "voice"
          ? "audio/*"
          : "image/*,audio/*,video/*,application/pdf,.heic,.heif,.pdf";
    if (next === "files") input.removeAttribute("capture");
    else
      input.setAttribute("capture", next === "camera" ? "environment" : "user");
    input.click();
  }

  function drag(event: DragEvent, enter = false) {
    if (
      !event.dataTransfer.types.some(
        (type) => type === "Files" || type === "text/uri-list",
      )
    )
      return;
    event.preventDefault();
    if (locked) return;
    dragDepth.current = enter
      ? dragDepth.current + 1
      : Math.max(1, dragDepth.current);
    setDragging(true);
  }
  function drop(event: DragEvent) {
    dragDepth.current = 0;
    setDragging(false);
    const { files } = event.dataTransfer;
    const url = event.dataTransfer
      .getData("text/uri-list")
      .split(/\r?\n/)
      .find((line) => line && !line.startsWith("#"));
    if (!files.length && !url && !event.dataTransfer.types.includes("Files"))
      return;
    event.preventDefault();
    if (locked) return;
    setExpanded(true);
    if (files.length) attach(Array.from(files));
    else if (url) setText([text, url].filter(Boolean).join("\n"));
  }

  return (
    <form
      ref={form}
      aria-label="Quick capture"
      data-dragging={dragging}
      onFocus={() => setExpanded(true)}
      onClick={() => setExpanded(true)}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) send();
      }}
      onDragEnter={(event) => drag(event, true)}
      onDragOver={(event) => drag(event)}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDragging(false);
      }}
      onDrop={drop}
      className="rounded-2xl border border-edge bg-card p-2 shadow-sm data-[dragging=true]:bg-secondary data-[dragging=true]:ring-2 data-[dragging=true]:ring-focus"
    >
      <input
        hidden
        ref={picker}
        type="file"
        aria-label="Choose attachments"
        disabled={locked}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length) attach(files);
        }}
      />
      <div className="flex items-center gap-1">
        <textarea
          rows={open ? 2 : 1}
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-label="Packing note or request"
          disabled={locked}
          placeholder="Drop a box photo, mover quote, or packing note…"
          className="field-sizing-content min-h-11 min-w-0 flex-1 resize-none rounded-lg bg-transparent px-2 py-2 text-base placeholder:text-muted-foreground"
          wrap={open ? "soft" : "off"}
        />
        <button
          type="button"
          className="grid size-11 place-items-center rounded-xl hover:bg-muted"
          aria-label="Take a photo"
          disabled={locked}
          onClick={() => pick("camera")}
        >
          <Camera size={20} />
        </button>
        <button
          type="submit"
          className="grid size-11 place-items-center rounded-xl bg-primary text-primary-foreground disabled:bg-muted disabled:text-muted-foreground"
          aria-label="Send to capture queue"
          disabled={!ready}
        >
          <ArrowUp size={22} />
        </button>
      </div>
      <div
        inert={!open}
        className={`grid motion-safe:transition-[grid-template-rows] motion-safe:duration-200 ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
      >
        <fieldset disabled={locked} className="min-h-0 min-w-0 overflow-hidden">
          <div className="space-y-2 border-t border-border p-2 text-sm">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 [&_button]:inline-flex [&_button]:min-h-11 [&_button]:items-center [&_button]:gap-1 [&_button]:rounded-lg [&_button]:px-1.5 [&_button:not([aria-pressed=true]):hover]:bg-muted">
              <button
                type="button"
                title="Record or choose a voice file on supported devices"
                onClick={() => pick("voice")}
              >
                <Mic size={16} />
                Voice
              </button>
              <button ref={filesButton} type="button" onClick={() => pick("files")}>
                <Paperclip size={16} />
                Photos / files
              </button>
              <Link
                className="inline-flex min-h-11 items-center gap-1 hover:underline"
                href={`/app/moves/${target.moveId}/walkthrough`}
              >
                <Video size={16} />
                Walkthrough
              </Link>
              <button
                type="button"
                aria-expanded={choosing}
                onClick={() => setChoosing(!choosing)}
              >
                + Context
              </button>
              <div className="flex rounded-lg border border-border">
                {["Quick", "Full"].map((value) => (
                  <button
                    type="button"
                    key={value}
                    aria-pressed={depth === value}
                    className="min-w-11 aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:font-semibold"
                    onClick={() => {
                      setDepth(value);
                      if (value === "Quick") clearOptions();
                    }}
                  >
                    {value}
                  </button>
                ))}
              </div>
              <PackingRoute className="ml-auto w-20" />
            </div>
            <FilePickFeedback refusal={fileRefusal} checking={checkingFiles} />
            {choosing && (
              <ContextPicker
                target={target}
                context={context}
                select={select}
              />
            )}
            {depth === "Full" && options}
            {media}
            <p className="text-xs text-muted-foreground wrap-anywhere">
              Capture queue · {target.moveTitle}
              {context && " · " + context.split(" (")[0]} · Your connected AI
              can review this later.
            </p>
          </div>
        </fieldset>
      </div>
      {status && (
        <p role="status" className="px-2 py-1 text-sm">
          {status}
        </p>
      )}
    </form>
  );
}
