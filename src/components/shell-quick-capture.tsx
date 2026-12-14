"use client";

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useConvex, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Inbox } from "lucide-react";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useMoveWorkspace } from "@/components/move-workspace-context";
import {
  buildQueueWatchPrompt,
  type QueueWatchMinutes,
} from "@/components/queue2Kit/contract";
import {
  QuickCaptureSheet,
  type QuickCaptureSheetProps,
  type Queue2RecordContext,
} from "@/components/queue2Kit/QuickCaptureSheet";
import "./shell-quick-capture.css";

/** Public site name from site configuration; the watch prompt needs nothing else. */
export const QUEUE_SITE_NAME = "Assist With Moving";
const PREPARE_PAGES = 8;

type WatchOptions = FunctionReturnType<typeof api.queuePulse.watchOptions>;
type MoveContext = { _id: string; title?: string };

function moveTitle(move: MoveContext) {
  return (move.title?.trim() || "Untitled move").slice(0, 160);
}

/** Record picker for the Quick Capture sheet: the person's active moves. */
function MovePicker({
  select,
}: {
  select(context?: Queue2RecordContext): void;
}) {
  const { activeMoves } = useMoveWorkspace();
  return (
    <div className="shell-queue-picker" role="list">
      {(activeMoves as MoveContext[]).slice(0, 25).map((move) => (
        <button
          key={move._id}
          type="button"
          role="listitem"
          onClick={() =>
            select({ id: move._id, kind: "Move", label: moveTitle(move) })
          }
        >
          {moveTitle(move)}
        </button>
      ))}
    </div>
  );
}

const REFUSALS: Record<string, string> = {
  no_connection:
    "Connect an AI with Queue work on all your moves first, in Settings → AI connections.",
  choose_connection: "Choose which AI connection will watch your Queue.",
  connection_unavailable:
    "That AI connection can no longer watch your whole Queue. Check Settings → AI connections.",
  not_ready: "Your Queue is still being prepared. Try again in a moment.",
  changed: "Your watch changed. Close this window and open it again.",
};

function formatTime(ms: number) {
  return new Date(ms).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * The Add menu’s **Ask your AI** action: the shared Queue 2.0 Quick
 * Capture sheet saving straight to canonical Queue work (what an AI reads with
 * list_queue_work), plus Watch my queue. Photo and voice capture into the
 * inventory capture inbox stays in the same Add menu.
 */
export function ShellQuickCapture({ onPickMove }: { onPickMove: () => void }) {
  const router = useRouter();
  const convex = useConvex();
  const { householdId, moveId, selectedMove, activeMoves } = useMoveWorkspace();
  const createDirective = useMutation(api.queue.createDirective);
  const prepare = useMutation(api.queuePulse.prepare);
  const startWatch = useMutation(api.queuePulse.startWatch);
  const stopWatch = useMutation(api.queuePulse.stopWatch);

  const dialog = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const busyRef = useRef(false);
  const backdropDown = useRef(false);
  const operation = useRef<{ signature: string; opKey: string } | undefined>(
    undefined,
  );
  const [minutes, setMinutes] = useState<QueueWatchMinutes>(15);
  const [options, setOptions] = useState<WatchOptions>();
  const [chosen, setChosen] = useState<Id<"aiGrants">>();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const pathname = usePathname();
  const previousPath = useRef(pathname);
  function closeForNavigation() {
    returnFocus.current = null;
    if (dialog.current?.open) dialog.current.close();
  }
  useEffect(() => {
    if (previousPath.current !== pathname) closeForNavigation();
    previousPath.current = pathname;
  }, [pathname]);

  if (!householdId || !moveId) {
    return (
      <button
        type="button"
        className="shell-queue-trigger"
        onClick={() => {
          onPickMove();
          router.push("/app/moves");
        }}
      >
        <Inbox aria-hidden="true" className="size-4" />
        <span className="shell-queue-trigger-label">Ask your AI</span>
      </button>
    );
  }

  const initialContext: Queue2RecordContext = {
    id: moveId,
    kind: "Move",
    label: selectedMove ? moveTitle(selectedMove as MoveContext) : "This move",
  };

  const save: QuickCaptureSheetProps["onSave"] = async (draft, key) => {
    const targetMoveId = (draft.context?.id ?? moveId) as Id<"moves">;
    // Guard ownership here too; the server re-checks move access on save.
    const target =
      targetMoveId === moveId
        ? { householdId }
        : (
            activeMoves as { _id: string; householdId: Id<"households"> }[]
          ).find((move) => move._id === targetMoveId);
    if (!target) throw new Error("Choose one of your active moves.");
    const directive = draft.text.trim();
    if (!directive) throw new Error("Type what you would like your AI to do.");
    await createDirective({
      householdId: target.householdId,
      moveId: targetMoveId,
      directive,
      idempotencyKey: `quick-capture-${key}`,
    });
    return "server";
  };

  function trapFocus(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== "Tab") return;
    const controls = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(
        "button:enabled, input:enabled, a[href], textarea",
      ),
    ].filter((element) => element.getClientRects().length > 0);
    if (!controls.length) return;
    const first = controls[0];
    const last = controls[controls.length - 1];
    const boundary = event.shiftKey ? first : last;
    if (
      document.activeElement === boundary ||
      !controls.includes(document.activeElement as HTMLElement)
    ) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  /** Reload the server's view so the next start or renew uses its generation. */
  async function refresh() {
    try {
      setOptions(await convex.query(api.queuePulse.watchOptions, {}));
    } catch {
      // Keep the local view; a stale generation is refused cleanly on the next start.
    }
  }

  async function begin(
    current: WatchOptions,
    duration: QueueWatchMinutes,
    grantId?: Id<"aiGrants">,
  ) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setNotice("");
    try {
      const signature = JSON.stringify([
        grantId ?? null,
        duration,
        current.generation,
        current.active?.handle ?? null,
      ]);
      if (operation.current?.signature !== signature)
        operation.current = { signature, opKey: crypto.randomUUID() };
      const result = await startWatch({
        minutes: duration,
        opKey: operation.current.opKey,
        expectedGeneration: current.generation,
        grantId,
        renewHandle: current.active?.handle,
      });
      if (result.status === "refused") {
        setNotice(REFUSALS[result.reason] ?? REFUSALS.changed);
        return;
      }
      const active = {
        handle: result.handle,
        minutes: result.minutes,
        expiresAtMs: result.expiresAtMs,
        grantId: result.grantId,
        label: result.label,
      };
      setOptions({ ...current, generation: current.generation + 1, active });
      setChosen(result.grantId);
      await refresh();
    } catch {
      setNotice("Could not start your Queue watch. Try again.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const openWatch: QuickCaptureSheetProps["onWatch"] = async (duration) => {
    setMinutes(duration);
    setOptions(undefined);
    setChosen(undefined);
    setNotice("Preparing your Queue…");
    returnFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    try {
      let ready = false;
      for (let page = 0; page < PREPARE_PAGES && !ready; page += 1)
        ready = (await prepare({})).ready;
      const loaded = await convex.query(api.queuePulse.watchOptions, {});
      setOptions(loaded);
      setNotice(ready ? "" : REFUSALS.not_ready);
      if (!ready) return;
      if (loaded.connections.length === 0) {
        setNotice(REFUSALS.no_connection);
        return;
      }
      setChosen(
        loaded.active?.grantId ??
          (loaded.connections.length === 1
            ? loaded.connections[0].grantId
            : undefined),
      );
      // Exactly one eligible connection and no running watch: bind it now.
      if (!loaded.active && loaded.connections.length === 1)
        await begin(loaded, duration);
    } catch {
      setNotice("Watch my queue is unavailable right now. Try again.");
    }
  };

  async function stop() {
    if (!options?.active || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await stopWatch({ handle: options.active.handle });
      setOptions({ ...options, active: null });
      setNotice(
        result.stopped
          ? "Queue watch stopped."
          : "That watch had already ended.",
      );
      await refresh();
    } catch {
      setNotice("Could not stop the watch. Try again.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const prompt = options?.active
    ? buildQueueWatchPrompt(QUEUE_SITE_NAME, options.active.minutes)
    : "";
  const many = (options?.connections.length ?? 0) > 1;

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      setNotice("Prompt copied.");
    } catch {
      setNotice("Select the prompt to copy it.");
    }
  }

  return (
    <div className="moving-quick-capture">
      <QuickCaptureSheet
        key={moveId}
        siteName={QUEUE_SITE_NAME}
        triggerLabel="Ask your AI"
        initialDraft={{ text: "", context: initialContext }}
        onSave={save}
        recordPicker={MovePicker}
        onRecordWalkthrough={() =>
          router.push(`/app/moves/${encodeURIComponent(moveId)}/walkthrough`)
        }
        onWatch={openWatch}
      />
      <dialog
        ref={dialog}
        className="queue2-dialog"
        aria-labelledby="moving-queue-watch-title"
        onClickCapture={(event) => {
          if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.shiftKey ||
            event.altKey ||
            event.ctrlKey
          )
            return;
          const link =
            event.target instanceof Element
              ? event.target.closest("a[href]")
              : null;
          if (
            link instanceof HTMLAnchorElement &&
            link.origin === location.origin &&
            (!link.target || link.target === "_self") &&
            !link.hasAttribute("download")
          )
            closeForNavigation();
        }}
        onKeyDown={trapFocus}
        onPointerDown={(event: PointerEvent<HTMLDialogElement>) => {
          backdropDown.current = event.target === event.currentTarget;
        }}
        onClick={(event: MouseEvent<HTMLDialogElement>) => {
          if (event.target === event.currentTarget && backdropDown.current)
            dialog.current?.close();
          backdropDown.current = false;
        }}
        onClose={() => {
          returnFocus.current?.focus({ preventScroll: true });
          returnFocus.current = null;
        }}
      >
        <div className="queue2-panel">
          <header className="queue2-row queue2-heading">
            <h2 id="moving-queue-watch-title">
              {options?.active
                ? "Watching your Queue"
                : `Watch my queue · ${minutes} min`}
            </h2>
            <button type="button" onClick={() => dialog.current?.close()}>
              Close
            </button>
          </header>
          {options?.active ? (
            <p>
              Through {options.active.label} until{" "}
              {formatTime(options.active.expiresAtMs)}.
            </p>
          ) : null}
          {options && many && !options.active ? (
            <fieldset className="shell-queue-connections" disabled={busy}>
              <legend>Which AI connection should watch?</legend>
              {options.connections.map((connection) => (
                <label key={connection.grantId}>
                  <input
                    type="radio"
                    name="moving-queue-watch-connection"
                    value={connection.grantId}
                    checked={chosen === connection.grantId}
                    onChange={() => setChosen(connection.grantId)}
                  />
                  <span>{connection.label}</span>
                </label>
              ))}
            </fieldset>
          ) : null}
          {options && options.ready && options.connections.length > 0 ? (
            <div className="queue2-row">
              {many || options.active ? (
                <button
                  className="queue2-primary"
                  type="button"
                  disabled={busy || (many && !chosen)}
                  onClick={() =>
                    begin(
                      options,
                      minutes,
                      many ? (options.active?.grantId ?? chosen) : undefined,
                    )
                  }
                >
                  {busy
                    ? "Working…"
                    : options.active
                      ? `Renew for ${minutes} min`
                      : `Start ${minutes}-minute watch`}
                </button>
              ) : null}
              {options.active ? (
                <button type="button" disabled={busy} onClick={stop}>
                  Stop watch
                </button>
              ) : null}
            </div>
          ) : null}
          {prompt ? (
            <div className="shell-queue-prompt">
              <label htmlFor="moving-queue-watch-prompt">
                Paste this into {options?.active?.label ?? "your AI"}
              </label>
              <textarea
                id="moving-queue-watch-prompt"
                value={prompt}
                readOnly
                rows={5}
              />
              <button type="button" onClick={copyPrompt}>
                Copy prompt
              </button>
            </div>
          ) : null}
          {options && options.connections.length === 0 && options.ready ? (
            <p>
              <Link className="underline" href="/settings/ai">
                Open Settings → AI connections
              </Link>
            </p>
          ) : null}
          <p className="queue2-notice" role="status">
            {notice}
          </p>
        </div>
      </dialog>
    </div>
  );
}
