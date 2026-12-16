"use client";

import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useEffect, useId, useState } from "react";
import { ChevronDown, KeyRound, Plug } from "lucide-react";
import Link from "next/link";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import policy from "../../shared/ai-connection-policy.json";
import { ApiKeyManager } from "./api-key-manager";
import { CopyTextButton } from "./copy-text-button";
import { StepPager } from "./step-pager";
import { Button } from "./ui/button";
import { parseWhenMs, safeIsoTimestamp, When } from "./when";

const labels: Record<string, string> = {
  "moving.suggestions.propose": "Propose suggestions",
  "moving.context.read": "Read move context",
  "moving.evidence.read": "Read private photos and files",
  "moving.work.write": "Save move work",
  "moving.queue.work": "Work Queue handoffs",
  "moving.archive": "Archive and restore",
  "moves/read": "Read moves",
  "moves/write": "Organise moves",
  "inventory/read": "Read inventory",
  "inventory/write": "Save inventory and archive",
  "queue/read": "Read Queue",
  "queue/write": "Work Queue",
  "plans/read": "Read plans",
  "plans/write": "Save plans",
  "photos/write": "Upload photos",
  "exports/read": "Read packets",
  "exports/create": "Prepare packets",
  "members/manage": "Read household members",
};
/** Where a page of connections starts, and the list version that cursor belongs to. */
type PageMark = { cursor: string; cursorGeneration: number };
type Row = FunctionReturnType<
  typeof api.connectionSettings.list
>["connections"][number];
function moment(value: number | null) {
  return value === null
    ? "Never"
    : Number.isFinite(new Date(value).getTime())
      ? new Date(value).toLocaleString()
      : "Saved date is outside the supported range";
}
function dateInput(value: number | null) {
  const safe = parseWhenMs(value);
  if (safe === null) return "";
  const iso = safeIsoTimestamp(safe - new Date(safe).getTimezoneOffset() * 60000);
  return iso ? iso.slice(0, 16) : "";
}
export function buildManualQueueBrief(moveTitle: string | null) {
  return `Assist With Moving — manual Queue brief\nMove: ${moveTitle ?? "(name the move)"}\nYou are not connected. Work only from what I paste below.\nWhat I need: (one piece of work)\nWhat I already know: (notes and evidence)\nAsk the smallest necessary question. Return Summary, Result, Assumptions, Sources with links and dates, and Next step. I will save the result myself.`;
}
function ConnectionHistory({ id }: { id: Id<"aiAccessConnections"> }) {
  // The server hands out history by cursor; keeping the trail makes "newer" work.
  const [trail, setTrail] = useState<string[]>([]);
  const cursor = trail.at(-1);
  const data = useQuery(api.connectionSettings.history, {
    connectionId: id,
    ...(cursor ? { cursor } : {}),
  });
  return (
    <div className="space-y-2 py-3 text-sm">
      {!data ? (
        <p>Loading history…</p>
      ) : !data.history.length ? (
        <p>No changes recorded yet.</p>
      ) : (
        <ul className="space-y-2">
          {data.history.map((entry) => (
            <li key={entry._id}>
              <When at={entry.createdAt} /> ·{" "}
              {entry.actor === "person"
                ? "by you"
                : entry.actor === "ai"
                  ? "by your AI"
                  : "by the system"}
              : {entry.message}
            </li>
          ))}
        </ul>
      )}
      <StepPager
        noun="changes"
        position={`Page ${trail.length + 1}`}
        hasNewer={trail.length > 0}
        hasOlder={Boolean(data?.nextCursor)}
        onNewer={() => setTrail(trail.slice(0, -1))}
        onOlder={() => setTrail([...trail, data!.nextCursor!])}
      />
    </div>
  );
}
function ConnectionCard({
  row,
  open,
  onToggle,
}: {
  row: Row;
  open: boolean;
  onToggle: () => void;
}) {
  const panelId = useId();
  const Mark = row.kind === "oauth" ? Plug : KeyRound;
  const status = row.retired
    ? "Retired key"
    : row.status.charAt(0).toUpperCase() + row.status.slice(1);
  const change = useMutation(api.connectionSettings.change);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  async function apply(
    action:
      | "pause"
      | "resume"
      | "revoke"
      | "restore"
      | "full"
      | "limits"
      | "forget",
    scopes?: string[],
    expiresAt?: number | null,
    moveIds?: null,
  ) {
    setBusy(true);
    setError("");
    try {
      await change({
        connectionId: row.id,
        expectedVersion: row.version,
        opId: crypto.randomUUID(),
        action,
        scopes,
        expiresAt,
        moveIds,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not change this connection.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="border-t border-border wrap-anywhere">
      <h2 className="min-w-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className="flex min-h-12 w-full items-center gap-2 rounded-md px-1 text-left hover:bg-muted"
        >
          <Mark className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1 truncate font-medium">
            {row.label}
          </span>
          <span className="max-w-[45%] truncate text-xs text-muted-foreground">
            {row.status !== "active" || row.retired ? (
              status
            ) : row.lastUsedAt !== null &&
              Number.isFinite(new Date(row.lastUsedAt).getTime()) ? (
              <When at={row.lastUsedAt} prefix="Used" interactive={false} />
            ) : (
              "Never used"
            )}
          </span>
          <ChevronDown
            aria-hidden
            className={open ? "size-4 rotate-180" : "size-4"}
          />
        </button>
      </h2>
      <div id={panelId} hidden={!open} className="min-w-0 space-y-2 pb-3">
        <p className="font-medium">
          {row.label} · {status} · {row.kind === "oauth" ? "OAuth" : "API key"}
        </p>
        <p className="text-sm text-muted-foreground">
          Last used:{" "}
          {typeof row.lastUsedAt === "number" &&
          Number.isFinite(new Date(row.lastUsedAt).getTime()) ? (
            <When at={row.lastUsedAt} />
          ) : (
            moment(row.lastUsedAt)
          )}
        </p>
        {row.narrowedBy === "ai" && (
          <p>Narrowed by your AI on {moment(row.narrowedAt)}</p>
        )}
        {row.inherited && (
          <p>Started with the limits of your most limited AI</p>
        )}
        {row.inherited && !row.retired && (
          <Button
            type="button"
            variant="outline"
            size="touch"
            disabled={busy}
            onClick={() => void apply("restore")}
          >
            Restore
          </Button>
        )}
        {row.status === "revoked" && (
          <Button
            type="button"
            variant="outline"
            size="touch"
            disabled={busy}
            onClick={() => void apply("forget")}
          >
            Forget
          </Button>
        )}
        {error && <p role="alert">{error}</p>}
        {row.isCurrent && !row.retired && (
          <>
            <div className="flex flex-wrap gap-2">
              {row.status !== "revoked" && (
                <Button
                  type="button"
                  variant="outline"
                  size="touch"
                  disabled={busy}
                  onClick={() =>
                    void apply(row.pausedAt === null ? "pause" : "resume")
                  }
                >
                  {row.pausedAt === null ? "Pause" : "Resume"}
                </Button>
              )}
              {row.status !== "revoked" && (
                <Button
                  type="button"
                  variant="outline"
                  size="touch"
                  disabled={busy}
                  onClick={() => void apply("revoke")}
                >
                  Revoke
                </Button>
              )}
            </div>
            <details>
              <summary className="min-h-11 cursor-pointer py-3 font-medium">
                Limit what it can do
              </summary>
              <fieldset className="min-w-0" disabled={busy}>
                <legend className="font-medium">What it can do</legend>
                {row.catalog.map((scope) => (
                  <label
                    key={scope}
                    className="flex min-h-11 items-center gap-2"
                  >
                    <input
                      type="checkbox"
                      checked={(row.scopes as string[]).includes(scope)}
                      onChange={(event) =>
                        void apply(
                          "limits",
                          event.target.checked
                            ? [...row.scopes, scope]
                            : row.scopes.filter((value) => value !== scope),
                        )
                      }
                    />
                    {labels[scope] ?? scope}
                  </label>
                ))}
              </fieldset>
              <p>
                {row.expiresAt === null
                  ? "No end date"
                  : `Ends ${moment(row.expiresAt)}`}
              </p>
              <label className="block">
                End date{" "}
                <input
                  className="block min-h-11 w-full min-w-0 max-w-full rounded-md border bg-background px-2"
                  type="datetime-local"
                  disabled={busy}
                  value={dateInput(row.expiresAt)}
                  onChange={(event) => {
                    if (event.target.value)
                      void apply(
                        "limits",
                        undefined,
                        new Date(event.target.value).getTime(),
                      );
                  }}
                />
              </label>
              <div className="flex flex-wrap gap-3">
                {row.expiresAt !== null && (
                  <Button
                    type="button"
                    variant="outline"
                    size="touch"
                    disabled={busy}
                    onClick={() => void apply("limits", undefined, null)}
                  >
                    Remove end date
                  </Button>
                )}
                {row.moveCount !== null && (
                  <Button
                    type="button"
                    variant="outline"
                    size="touch"
                    disabled={busy}
                    onClick={() =>
                      void apply("limits", undefined, undefined, null)
                    }
                  >
                    Restore access to all my moves
                  </Button>
                )}
                {(row.scopes.length < row.catalog.length || row.inherited) && (
                  <Button
                    type="button"
                    variant="outline"
                    size="touch"
                    disabled={busy}
                    onClick={() => void apply("full")}
                  >
                    Restore full powers
                  </Button>
                )}
              </div>
            </details>
          </>
        )}
        {(!row.isCurrent || row.status === "revoked") && !row.retired && (
          <Button
            type="button"
            variant="outline"
            size="touch"
            disabled={busy}
            onClick={() => void apply("restore")}
          >
            Restore previous access
          </Button>
        )}
        <details onToggle={(event) => setHistoryOpen(event.currentTarget.open)}>
          <summary className="flex min-h-11 items-center">
            Connection history
          </summary>
          {open && historyOpen && <ConnectionHistory id={row.id} />}
        </details>
      </div>
    </section>
  );
}
function ConnectionList({
  rows,
  paged,
  expanded,
  onExpand,
}: {
  rows: Row[];
  paged: boolean;
  expanded: Row["id"] | null;
  onExpand: (id: Row["id"] | null) => void;
}) {
  const [query, setQuery] = useState("");
  const matches = rows.filter((row) =>
    row.label.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div>
      <p role="status" className="py-2 text-sm text-muted-foreground">
        {matches.length} {matches.length === 1 ? "connection" : "connections"}
        {paged && " on this page"}
      </p>
      {(rows.length > 8 || query) && (
        <input
          type="search"
          value={query}
          aria-label="Find a connection on this page"
          placeholder="Find a connection on this page"
          className="mb-2 h-11 w-full rounded-md border border-input px-3"
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      {matches.map((row) => (
        <ConnectionCard
          key={row.id}
          row={row}
          open={expanded === row.id}
          onToggle={() => onExpand(expanded === row.id ? null : row.id)}
        />
      ))}
    </div>
  );
}

export function AiConnectionManager() {
  const [expanded, setExpanded] = useState<Row["id"] | null>(null);
  const { isAuthenticated } = useConvexAuth();
  const [trail, setTrail] = useState<PageMark[]>([]);
  const { cursor, cursorGeneration } = trail.at(-1) ?? {};
  const [oldTrail, setOldTrail] = useState<PageMark[]>([]);
  const [showOld, setShowOld] = useState(false);
  const [error, setError] = useState("");
  // The server requires a website session. Wait for Convex to confirm the
  // Clerk token before subscribing, including on a fresh page navigation.
  const data = useQuery(
    api.connectionSettings.list,
    isAuthenticated ? { cursor, cursorGeneration } : "skip",
  );
  const old = useQuery(
    api.connectionSettings.list,
    isAuthenticated && showOld
      ? { superseded: true, ...oldTrail.at(-1) }
      : "skip",
  );
  const initialize = useMutation(api.connectionSettings.initialize);
  const needsInitialization = isAuthenticated && data?.initialized === false;
  useEffect(() => {
    if (needsInitialization)
      void initialize({}).catch((err) =>
        setError(
          err instanceof Error
            ? err.message
            : "Could not check earlier connections.",
        ),
      );
  }, [needsInitialization, initialize]);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-base leading-7">{policy.settings}</p>
        <Button asChild size="touch" variant="outline">
          <Link href="/ai">Add a connection</Link>
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Connect your AI to https://movingmanifest.com/mcp and sign in. New AI
        sign-ins start with your most limited AI’s limits. Invitations stay on
        the website; your AI can create share links after checking for sensitive
        information.
      </p>
      {error && <p role="alert">{error}</p>}
      {!data?.ready ? (
        <p>
          Checking earlier connection limits… Access stays stopped until the
          check is complete.
        </p>
      ) : (
        <>
          {!data.connections.length ? (
            <p>
              No AI has connected yet. New connections get full access with no
              end date; any earlier limits are retained.
            </p>
          ) : (
            <ConnectionList
              rows={data.connections}
              paged={Boolean(cursor || data.nextCursor)}
              expanded={expanded}
              onExpand={setExpanded}
            />
          )}
          <StepPager
            noun="connections"
            position={`Page ${trail.length + 1}`}
            hasNewer={trail.length > 0}
            hasOlder={Boolean(data.nextCursor)}
            onNewer={() => setTrail(trail.slice(0, -1))}
            onOlder={() =>
              setTrail([
                ...trail,
                { cursor: data.nextCursor!, cursorGeneration: data.generation },
              ])
            }
          />
          <details
            className="border-t border-border"
            onToggle={(event) => setShowOld(event.currentTarget.open)}
          >
            <summary className="flex min-h-11 items-center">
              Earlier registrations
            </summary>
            {showOld && (
              <div className="space-y-3 py-3">
                {old && (
                  <ConnectionList
                    rows={old.connections}
                    paged={Boolean(oldTrail.length || old.nextCursor)}
                    expanded={expanded}
                    onExpand={setExpanded}
                  />
                )}
                <StepPager
                  noun="registrations"
                  position={`Page ${oldTrail.length + 1}`}
                  hasNewer={oldTrail.length > 0}
                  hasOlder={Boolean(old?.nextCursor)}
                  onNewer={() => setOldTrail(oldTrail.slice(0, -1))}
                  onOlder={() =>
                    setOldTrail([
                      ...oldTrail,
                      {
                        cursor: old!.nextCursor!,
                        cursorGeneration: old!.generation,
                      },
                    ])
                  }
                />
              </div>
            )}
          </details>
        </>
      )}
      <details className="border-t border-border">
        <summary className="flex min-h-11 items-center">
          No connection? Copy a manual Queue brief
        </summary>
        <pre className="whitespace-pre-wrap py-3">
          {buildManualQueueBrief(null)}
        </pre>
        <CopyTextButton
          text={buildManualQueueBrief(null)}
          label="Copy manual Queue brief"
        />
      </details>
      <details className="border-t border-border">
        <summary className="flex min-h-11 items-center">
          API keys for tools that cannot sign in
        </summary>
        <ApiKeyManager enabled={data?.ready ?? false} mode="setup" />
      </details>
    </div>
  );
}
