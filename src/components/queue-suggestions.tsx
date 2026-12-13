"use client";
import { useState } from "react";
import { useMutation, useQuery, usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  KeepLookingNotice,
  READ_BATCH,
  READ_BUDGET,
  useReadAhead,
} from "@/components/read-ahead";
import { PastEndNotice, UrlPager } from "@/components/url-pager";
import { When } from "@/components/when";
import { pageCount } from "@/components/tasteKit/contract";
import { toastError } from "@/lib/toast";

const SUGGESTION_PAGE_SIZE = 25;

type Suggestion = FunctionReturnType<
  typeof api.queue.suggestionView
>["items"][number];
type Decision = "accept" | "dismiss" | "restore" | "archive";
export function SuggestionPanel({
  items,
  count,
  archived,
  active,
  onActive,
  onArchived,
  onReview,
  loading = false,
  pager,
  notice,
}: {
  loading?: boolean;
  pager?: React.ReactNode;
  /** Says why rows are missing, with a way on. Takes the empty text's place. */
  notice?: React.ReactNode;
  items: Suggestion[];
  count: number | null;
  archived: boolean;
  active: boolean;
  onActive: (active: boolean) => void;
  onArchived: (archived: boolean) => void;
  onReview: (
    item: Suggestion,
    action: Decision,
    directive?: string,
    reason?: string,
  ) => Promise<void>;
}) {
  const [editId, setEditId] = useState<string | null>(null);
  const [wording, setWording] = useState("");
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  async function decide(
    item: Suggestion,
    action: Decision,
    directive?: string,
  ) {
    setBusy(true);
    try {
      await onReview(
        item,
        action,
        directive,
        (action === "dismiss" && reasons[item.queueItemId]) || undefined,
      );
      setEditId(null);
      setReasons((all) => ({ ...all, [item.queueItemId]: "" }));
    } catch (e) {
      toastError(
        e instanceof Error ? e.message : "Could not save your decision.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="Queue filters" className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button
          variant={active && !archived ? "secondary" : "outline"}
          size="touch"
          aria-pressed={active && !archived}
          onClick={() => onActive(archived || !active)}
        >
          AI suggestions{" "}
          <span className="text-muted-foreground tabular-nums">
            {count === null ? "…" : count.toLocaleString("en-US")}
          </span>
        </Button>
        <Button
          variant={archived ? "secondary" : "outline"}
          size="touch"
          aria-pressed={archived}
          onClick={() => onArchived(!archived)}
        >
          Show archived
        </Button>
      </div>
      {active ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {archived
              ? "Archived Queue items and decisions. Restore brings unaccepted ideas back for your review."
              : "Your AI’s own work ideas. Only you can accept or dismiss them; nothing starts until you accept."}
          </p>
          <div id="queue-suggestion-list" className="scroll-mt-20">
          {!items.length ? (
            loading || count === null ? (
              <p role="status">Loading…</p>
            ) : notice ? null : (
              <p role="status">Nothing waiting here.</p>
            )
          ) : (
            items.map((item) => (
              <article
                key={item.queueItemId}
                className="space-y-2 border-b border-border py-4 wrap-anywhere"
              >
                <p className="text-xs font-medium text-muted-foreground">
                  {item.addedBy === "ai_suggestion"
                    ? `AI suggestion · ${item.addedByLabel ?? "Your AI"}`
                    : "Queue item"}
                  {item.suggestionStatus && item.suggestionStatus !== "open"
                    ? ` · ${item.suggestionStatus}`
                    : ""}
                  {item.createdAt ? (
                    <>
                      {" · "}
                      <When at={item.createdAt} />
                    </>
                  ) : null}
                </p>
                <h3 className="font-semibold">{item.directive}</h3>
                <p className="whitespace-pre-wrap text-sm">
                  {item.suggestionReason}
                </p>
                {item.fromRecord ? (
                  <p className="text-sm">
                    From:{" "}
                    <a
                      className="inline-flex min-h-11 items-center underline"
                      href={item.fromRecordHref ?? "/app/queue"}
                    >
                      {item.fromRecord.label ?? item.fromRecord.type}
                    </a>
                  </p>
                ) : null}
                {item.suggestionOptions.length ? (
                  <ol className="space-y-2">
                    {item.suggestionOptions.map((option, i) => (
                      <li key={i} className="flex items-center justify-between gap-2">
                        <span>
                          {String.fromCharCode(97 + i)}) {option}
                        </span>
                        {!archived ? (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => {
                              setEditId(item.queueItemId);
                              setWording(option);
                            }}
                          >
                            Choose {String.fromCharCode(97 + i)}
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                ) : null}
                {item.suggestionEvidence ? (
                  <details>
                    <summary className="flex min-h-11 items-center text-sm">
                      Evidence
                    </summary>
                    <p className="whitespace-pre-wrap text-sm">
                      {item.suggestionEvidence}
                    </p>
                  </details>
                ) : null}
                {item.dismissReason !== null ? (
                  <p className="text-sm whitespace-pre-wrap">
                    Reason: {item.dismissReason}
                  </p>
                ) : null}
                {editId === item.queueItemId ? (
                  <div className="space-y-2">
                    <label className="block text-sm">
                      Edit first
                      <Textarea
                        aria-label="Edit suggestion wording"
                        value={wording}
                        onChange={(e) => setWording(e.target.value)}
                        maxLength={4000}
                      />
                    </label>
                    <Button
                      disabled={busy || !wording.trim()}
                      onClick={() => decide(item, "accept", wording)}
                    >
                      Accept edited work
                    </Button>
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  {archived ? (
                    <Button
                      disabled={busy}
                      onClick={() => decide(item, "restore")}
                    >
                      Restore
                    </Button>
                  ) : (
                    <>
                      <Button
                        disabled={busy}
                        onClick={() => decide(item, "accept")}
                      >
                        Accept
                      </Button>
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          setEditId(item.queueItemId);
                          setWording(item.directive);
                        }}
                      >
                        Edit first
                      </Button>
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => decide(item, "dismiss")}
                      >
                        Dismiss
                      </Button>
                      <details>
                        <summary className="flex min-h-11 items-center text-sm text-muted-foreground">
                          Add a reason
                        </summary>
                        <input
                          aria-label="Dismiss reason (optional)"
                          className="min-h-11 w-full rounded-md border border-edge bg-background px-2 text-base md:text-sm"
                          value={reasons[item.queueItemId] ?? ""}
                          maxLength={4000}
                          onChange={(e) =>
                            setReasons((all) => ({
                              ...all,
                              [item.queueItemId]: e.target.value,
                            }))
                          }
                        />
                      </details>
                    </>
                  )}
                </div>
              </article>
            ))
          )}
          </div>
          {loading ? null : pager}
          {loading || count === null ? null : notice}
        </div>
      ) : null}
    </section>
  );
}
export function QueueSuggestions({
  householdId,
  moveId,
  onViewChange,
  active,
  archived,
  page,
}: {
  householdId: Id<"households">;
  moveId: Id<"moves">;
  /** The view and its page live in the address. */
  onViewChange: (view: { active: boolean; archived: boolean }) => void;
  active: boolean;
  archived: boolean;
  page: number;
}) {
  const suggestions = usePaginatedQuery(
    api.queue.suggestionPage,
    { householdId, moveId, archived },
    { initialNumItems: READ_BATCH },
  );
  const counts = useQuery(api.queue.counts, { householdId, moveId });
  const review = useMutation(api.queue.reviewSuggestion);

  const { status, results } = suggestions;
  // The server counts open suggestions, not archived ones.
  const counted = archived ? undefined : counts?.suggestions;
  const total =
    status === "Exhausted"
      ? results.length
      : counted === undefined
        ? undefined
        : Math.max(counted, results.length);
  const last =
    total === undefined ? undefined : pageCount(total, SUGGESTION_PAGE_SIZE);
  const pastEnd = last !== undefined && page > last;
  // Read up to this page and one row past it, so "next" is never a dead end.
  const read = useReadAhead(
    suggestions,
    `${archived}|${page}`,
    active && !pastEnd ? page * SUGGESTION_PAGE_SIZE + 1 : 0,
    counted === undefined ? READ_BUDGET : Infinity,
  );
  const shown = results.slice(
    (page - 1) * SUGGESTION_PAGE_SIZE,
    page * SUGGESTION_PAGE_SIZE,
  );
  const stopped =
    !read.reading &&
    read.more &&
    !pastEnd &&
    results.length <= page * SUGGESTION_PAGE_SIZE;
  return (
    <SuggestionPanel
      items={shown}
      count={counts?.suggestions ?? null}
      archived={archived}
      active={active}
      loading={read.reading && shown.length === 0}
      pager={
        shown.length ? (
          <UrlPager
            page={page}
            pageSize={SUGGESTION_PAGE_SIZE}
            total={total}
            shown={shown.length}
            hasNext={results.length > page * SUGGESTION_PAGE_SIZE}
            label={archived ? "Archived pages" : "AI suggestion pages"}
            listId="queue-suggestion-list"
          />
        ) : null
      }
      notice={
        pastEnd ? (
          <PastEndNotice
            page={page}
            last={last}
            total={total}
            listId="queue-suggestion-list"
          />
        ) : stopped ? (
          <KeepLookingNotice
            page={shown.length ? 1 : page}
            lastFound={pageCount(results.length, SUGGESTION_PAGE_SIZE)}
            listId="queue-suggestion-list"
            onKeepLooking={read.keepLooking}
          >
            {shown.length
              ? null
              : `Nothing on page ${page.toLocaleString("en-US")} so far. `}
            Older ones have not been read yet.
          </KeepLookingNotice>
        ) : null
      }
      onArchived={(next) => onViewChange({ active: true, archived: next })}
      onActive={(next) => onViewChange({ active: next, archived: false })}
      onReview={async (item, action, directive, reason) => {
        await review({
          householdId,
          moveId,
          queueItemId: item.queueItemId,
          expectedVersion: item.version,
          operationId: crypto.randomUUID(),
          action,
          directive,
          reason,
        });
      }}
    />
  );
}
