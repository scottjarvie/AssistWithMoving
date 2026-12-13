"use client";
import { useEffect, useState } from "react";
import { useMutation, useQuery, usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { UrlPager } from "@/components/url-pager";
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
}: {
  loading?: boolean;
  pager?: React.ReactNode;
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
            <p role="status">
              {loading || count === null ? "Loading…" : pager
                  ? "Nothing on this page."
                  : "Nothing waiting here."}
            </p>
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
    { initialNumItems: 50 },
  );
  const counts = useQuery(api.queue.counts, { householdId, moveId });
  const review = useMutation(api.queue.reviewSuggestion);

  // Read up to this page and one row past it, so "next" is never a dead end.
  const wanted = page * SUGGESTION_PAGE_SIZE + 1;
  const { status, results, loadMore } = suggestions;
  useEffect(() => {
    if (active && status === "CanLoadMore" && results.length < wanted) {
      loadMore(50);
    }
  }, [active, status, results.length, wanted, loadMore]);

  const total =
    status === "Exhausted"
      ? results.length
      : archived
        ? undefined
        : counts?.suggestions;
  const current =
    total === undefined
      ? page
      : Math.min(page, pageCount(total, SUGGESTION_PAGE_SIZE));
  const shown = results.slice(
    (current - 1) * SUGGESTION_PAGE_SIZE,
    current * SUGGESTION_PAGE_SIZE,
  );
  return (
    <SuggestionPanel
      items={shown}
      count={counts?.suggestions ?? null}
      archived={archived}
      active={active}
      loading={status !== "Exhausted" && shown.length === 0}
      pager={
        // An emptied or out-of-range page keeps its way back to page 1.
        shown.length || current > 1 ? (
          <UrlPager
            page={current}
            pageSize={SUGGESTION_PAGE_SIZE}
            total={total}
            shown={shown.length}
            hasNext={results.length > current * SUGGESTION_PAGE_SIZE}
            label={archived ? "Archived pages" : "AI suggestion pages"}
            listId="queue-suggestion-list"
          />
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
