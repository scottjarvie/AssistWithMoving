"use client";

import { AiStamp } from "./ai-stamp";
import {
  ManifestTools,
  useManifest,
  type ManifestState,
} from "./manifest-tools";
import { RecordRow } from "./record-row";
import { StepPager } from "./step-pager";
import { KeepLookingNotice } from "./read-ahead";
import { PastEndNotice, UrlPager } from "./url-pager";
import { When } from "./when";
import { pageCount } from "./tasteKit/contract";
import Link from "next/link";
import { useState } from "react";
import {
  KeyRound,
  Check,
  ChevronDown,
  CircleDot,
  ArrowUp,
  ClipboardList,
  Clock3,
  History,
  LoaderCircle,
  MessageCircleQuestion,
  PackageOpen,
  Send,
  ShieldCheck,
  Archive,
  Ellipsis,
} from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export type QueueState = "needsYou" | "working" | "waitingForAi" | "done";

export type QueueView = QueueState | "everything";
export type QueueDeskItem = {
  needsInput?: boolean;
  addedBy?: string;
  addedByLabel?: string | null;
  fromRecordHref?: string | null;
  fromRecord?: { type: string; id: string; label?: string } | null;
  id: string;
  source: "handoff" | "capture";
  ownerUserId: string;
  ownerLabel: string | null;
  directive: string;
  summary: string | null;
  state: QueueState;
  stateLabel: string;
  requiredAction: string | null;
  nextStep: string | null;
  waitingReason: string | null;
  resultSummary: string | null;
  resultRefs: Array<{ type?: string; id?: string; label?: string }>;
  claimLabel: string | null;
  claimExpiresAt: number | null;
  terminalReason: string | null;
  failure: {
    message: string;
    retryable: boolean;
    attemptCount: number;
    maxAttempts: number;
    nextAttemptAt?: number | null;
  } | null;
  version: number | null;
  createdAt: number;
  updatedAt: number;
};

export type QueueDeskActivity = {
  id: string;
  type: string;
  actorLabel: string;
  fromState: QueueState | null;
  toState: QueueState;
  message: string;
  createdAt: number;
};

const stateOrder: QueueView[] = [
  "waitingForAi",
  "working",
  "needsYou",
  "done",
  "everything",
];

const statePresentation: Record<
  QueueView,
  {
    label: string;
    shortDescription: string;
    emptyTitle: string;
    emptyBody: string;
    icon: typeof Clock3;
    panelClass: string;
  }
> = {
  everything: {
    label: "Everything",
    shortDescription: "All ordinary handoffs.",
    emptyTitle: "No handoffs yet",
    emptyBody: "Leave a directive for your AI.",
    icon: ClipboardList,
    panelClass: "border-border",
  },
  needsYou: {
    label: "Needs your input",
    shortDescription: "A fact, file, or decision is blocking the handoff.",
    emptyTitle: "Nothing needs you",
    emptyBody: "When your AI needs one exact answer, it will wait here.",
    icon: MessageCircleQuestion,
    panelClass: "border-orange-500/35 bg-orange-500/5",
  },
  working: {
    label: "AI working",
    shortDescription:
      "Work has started; a question can pause the AI without changing the state.",
    emptyTitle: "Nothing is being worked",
    emptyBody: "A handoff appears here only after an AI claims it.",
    icon: LoaderCircle,
    panelClass: "border-sky-600/30 bg-sky-600/5",
  },
  waitingForAi: {
    label: "Waiting on AI",
    shortDescription: "Saved and ready; no AI is running yet.",
    emptyTitle: "No handoffs are waiting",
    emptyBody:
      "Leave a route note when you want your chosen AI to pick up work.",
    icon: Clock3,
    panelClass: "border-amber-500/35 bg-amber-500/5",
  },
  done: {
    label: "Answered",
    shortDescription: "A result or terminal outcome is recorded.",
    emptyTitle: "No completed handoffs yet",
    emptyBody: "Finished work remains readable as part of the move record.",
    icon: Check,
    panelClass: "border-emerald-700/25 bg-emerald-700/5",
  },
};

function formatWhen(value: number) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(value);
}

function waitingReasonLabel(reason: string | null) {
  switch (reason) {
    case "aiConnectionRequired":
      return "An AI connection must be set up before this can be claimed.";
    case "retryScheduled":
      return "Your AI can try again later.";
    case "released":
      return "The previous claim was released and the handoff is ready again.";
    default:
      return "Ready for your chosen AI to claim.";
  }
}

function activityTypeLabel(type: string) {
  return type
    .replaceAll("_", " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function stateLabel(state: QueueState | null) {
  return state ? statePresentation[state].label : null;
}

/** Handoffs on one Queue page, and steps on one page of a handoff's history. */
export const QUEUE_PAGE_SIZE = 25;
const ACTIVITY_PAGE_SIZE = 25;

/** The time each source is ordered by on the server, so merged pages never reshuffle. */
export function queueOrderTime(
  item: Pick<QueueDeskItem, "source" | "createdAt" | "updatedAt">,
) {
  return item.source === "capture" ? item.createdAt : item.updatedAt;
}

function QueueConnectionNote({
  activeApiKeyCount,
}: {
  activeApiKeyCount: number | null;
}) {
  const loading = activeApiKeyCount === null;
  const hasKey = (activeApiKeyCount ?? 0) > 0;

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="flex shrink-0 text-primary">
          {hasKey ? (
            <ShieldCheck className="size-5" aria-hidden="true" />
          ) : (
            <KeyRound className="size-5" aria-hidden="true" />
          )}
        </span>
        <div className="min-w-0">
          <p className="font-medium">
            {loading
              ? "Checking AI access"
              : hasKey
                ? "A Queue API key is set up"
                : "No Queue API key is set up"}
          </p>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            {loading
              ? "Connection status will appear here when it is known."
              : hasKey
                ? "An AI using that key can pick up these handoffs."
                : "You can still leave handoffs. An AI you connect with Queue access, or a Queue API key, can pick them up."}
          </p>
          {loading ? null : (
            <details className="group mt-1 text-sm">
              <summary
                data-marker="own"
                className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 font-medium text-foreground [&::-webkit-details-marker]:hidden"
              >
                How Queue access works
                <ChevronDown
                  className="size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
                  aria-hidden="true"
                />
              </summary>
              <p className="text-xs leading-5 text-muted-foreground sm:text-sm">
                {hasKey
                  ? `Queue-capable API-key access is available: ${activeApiKeyCount} active key${activeApiKeyCount === 1 ? "" : "s"} can reach scoped Queue tools, and a connected AI can work this Queue under a grant that includes Queue work. Assist With Moving cannot tell whether an AI client is currently online.`
                  : "A connected AI can claim and finish handoffs once you approve a grant that includes Queue work; a scoped API key is the other way in."}
              </p>
            </details>
          )}
        </div>
      </div>
      <Button
        asChild
        variant="outline"
        size="touch"
        className="self-start sm:self-center"
      >
        <Link href="/settings/ai">Manage AI access</Link>
      </Button>
    </div>
  );
}

function QueueItemCard({
  item,
  view,
  onOpen,
}: {
  item: QueueDeskItem;
  /** What the open tab already says is not repeated on every row. */
  view: QueueView;
  onOpen: (item: QueueDeskItem) => void;
}) {
  const presentation =
    statePresentation[item.state === "needsYou" ? "waitingForAi" : item.state];
  const Icon = presentation.icon;
  const primaryDetail =
    (item.needsInput ?? item.state === "needsYou")
      ? item.requiredAction
      : item.state === "working"
        ? item.nextStep
        : item.state === "waitingForAi"
          ? waitingReasonLabel(item.waitingReason)
          : item.resultSummary;

  const needsInput = item.needsInput ?? item.state === "needsYou";
  const byAi = item.addedBy && item.addedBy !== "person";

  return (
    <RecordRow
      title={item.directive}
      icon={
        <span
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-lg border",
            presentation.panelClass,
          )}
          title={presentation.label}
        >
          <Icon
            className={cn(
              "size-4",
              item.state === "working" &&
                item.claimExpiresAt !== null &&
                !item.needsInput &&
                "animate-spin motion-reduce:animate-none",
            )}
            aria-hidden="true"
          />
          <span className="sr-only">{presentation.label}</span>
        </span>
      }
      primary={byAi ? undefined : <When at={queueOrderTime(item)} />}
      secondary={[
        item.failure ? (
          <span className="font-medium text-destructive">
            {item.failure.message}
          </span>
        ) : (
          primaryDetail
        ),
        view === "everything" ? (
          <span className="font-medium text-foreground">
            {presentation.label}
          </span>
        ) : null,
        needsInput && view !== "needsYou" ? (
          <Badge variant="secondary">Needs your input</Badge>
        ) : null,
        item.source === "capture" ? "Capture" : "Handoff",
        item.ownerLabel,
        item.state === "working" && item.claimLabel ? (
          <span className="font-medium text-sky-700 dark:text-sky-300">
            Claimed by {item.claimLabel}
          </span>
        ) : null,
      ]}
      trailing={
        byAi ? (
          <AiStamp
            at={item.createdAt}
            source={`${item.addedBy === "ai_suggestion" ? "From AI suggestion" : "Added by your AI"} · ${item.addedByLabel ?? "Your AI"}`}
          />
        ) : undefined
      }
      // The directive alone names the button, as it always has.
      open={{ onOpen: () => onOpen(item), label: item.directive }}
      fields={[
        { label: "State", value: presentation.label },
        {
          label: "Source",
          value: item.source === "capture" ? "Capture" : "Handoff",
        },
        ...(item.ownerLabel ? [{ label: "Owner", value: item.ownerLabel }] : []),
        ...(item.fromRecord
          ? [
              {
                label: "From",
                value: item.fromRecord.label ?? item.fromRecord.type,
              },
            ]
          : []),
        { label: "Saved", value: formatWhen(item.createdAt) },
      ]}
      peek={
        <>
          {primaryDetail ? (
            <p className="text-foreground">{primaryDetail}</p>
          ) : null}
          {item.failure ? (
            <p className="font-medium text-destructive">
              {item.failure.message}
              {item.failure.retryable ? " Your AI may try again." : ""}
            </p>
          ) : null}
          {item.summary && item.summary !== item.directive ? (
            <p>{item.summary}</p>
          ) : null}
        </>
      }
      provenance={
        byAi ? (
          <p className="text-xs">
            {item.addedBy === "ai_suggestion"
              ? "From AI suggestion"
              : "Added by your AI"}{" "}
            · {item.addedByLabel ?? "Your AI"} · {formatWhen(item.createdAt)}
          </p>
        ) : undefined
      }
    />
  );
}

function QueueDetailSheet({
  item,
  activities,
  activitiesLoading,
  hasMoreActivities,
  onLoadMoreActivities,
  response,
  onResponseChange,
  onProvideInput,
  onClearInput,
  onCancel,
  busy,
  captureWorkspacePath,
  savedWorkPath,
  onClose,
}: {
  item: QueueDeskItem | null;
  activities: QueueDeskActivity[];
  activitiesLoading: boolean;
  hasMoreActivities: boolean;
  onLoadMoreActivities: () => void;
  response: string;
  onResponseChange: (value: string) => void;
  onProvideInput: () => void;
  onClearInput?: () => void;
  onCancel: () => void;
  busy: boolean;
  captureWorkspacePath: string | null;
  savedWorkPath: string | null;
  onClose: () => void;
}) {
  const [activityView, setActivityView] = useState({ itemId: "", page: 1 });
  if (!item) return null;
  const presentation =
    statePresentation[item.state === "needsYou" ? "waitingForAi" : item.state];
  const wantedActivityPage =
    activityView.itemId === item.id ? activityView.page : 1;
  const activityPage = hasMoreActivities
    ? wantedActivityPage
    : Math.min(
        wantedActivityPage,
        pageCount(activities.length, ACTIVITY_PAGE_SIZE),
      );
  const activityStart = (activityPage - 1) * ACTIVITY_PAGE_SIZE;
  const shownActivities = activities.slice(
    activityStart,
    activityStart + ACTIVITY_PAGE_SIZE,
  );
  const olderLoaded = activities.length > activityStart + ACTIVITY_PAGE_SIZE;
  function turnActivityPage(page: number) {
    setActivityView({ itemId: item?.id ?? "", page });
    // Fetch the next batch before it is needed, so "Older" never lands on nothing.
    if (hasMoreActivities && activities.length <= page * ACTIVITY_PAGE_SIZE) {
      onLoadMoreActivities();
    }
  }

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="overflow-y-auto data-[side=right]:sm:max-w-xl">
        <SheetHeader className="border-b pr-24">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Badge variant="outline">{presentation.label}</Badge>
            {(item.needsInput ?? item.state === "needsYou") ? (
              <Badge variant="secondary">Needs your input</Badge>
            ) : null}
            <span className="text-xs text-muted-foreground">
              {item.source === "capture" ? "Capture note" : "Queue handoff"}
            </span>
          </div>
          {item.source === "handoff" && item.state !== "done" && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  className="absolute right-12 top-1.5"
                  variant="ghost"
                  size="icon-touch"
                  aria-label="Handoff actions"
                  disabled={busy}
                >
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem
                  className="min-h-11 text-foreground"
                  onSelect={onCancel}
                >
                  <Archive className="text-foreground" aria-hidden="true" />
                  Archive
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <SheetTitle className="text-lg leading-7">
            {item.directive}
          </SheetTitle>
          <QueueOrigin item={item} link />
          <SheetDescription>
            <When at={item.createdAt} prefix="Saved" /> ·{" "}
            <When at={item.updatedAt} prefix="updated" />
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-5 px-4 pb-6">
          {item.summary ? (
            <section>
              <p className="text-xs font-semibold text-muted-foreground">
                Context
              </p>
              <p className="mt-2 leading-6">{item.summary}</p>
            </section>
          ) : null}

          {(item.needsInput ?? item.state === "needsYou") ? (
            <section
              className={cn("rounded-lg border-0 p-4", presentation.panelClass)}
            >
              <p className="text-xs font-semibold">Exact next step</p>
              <p className="mt-2 leading-6">
                {item.requiredAction ??
                  "Review this handoff and provide the missing detail."}
              </p>
              {item.source === "handoff" ? (
                <div className="mt-4 space-y-2">
                  <label
                    htmlFor="queue-response"
                    className="text-sm font-medium"
                  >
                    Your answer
                  </label>
                  <Textarea
                    id="queue-response"
                    value={response}
                    onChange={(event) => onResponseChange(event.target.value)}
                    placeholder="Give the smallest answer your AI needs…"
                    maxLength={4000}
                  />
                  <Button
                    onClick={onProvideInput}
                    disabled={busy || !response.trim()}
                  >
                    {busy ? (
                      <LoaderCircle
                        className="animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Send aria-hidden="true" />
                    )}
                    Send answer
                  </Button>
                  {onClearInput ? (
                    <Button
                      variant="ghost"
                      onClick={onClearInput}
                      disabled={busy}
                    >
                      Clear flag
                    </Button>
                  ) : null}
                </div>
              ) : (
                <p className="mt-3 text-xs text-muted-foreground">
                  This older capture uses the capture review flow for responses.
                </p>
              )}
            </section>
          ) : null}

          {item.state === "working" ? (
            <section
              className={cn("rounded-lg border-0 p-4", presentation.panelClass)}
            >
              <p className="text-xs font-semibold">Current step</p>
              <p className="mt-2 leading-6">
                {item.nextStep ??
                  (item.claimExpiresAt
                    ? "The claimed work is in progress."
                    : item.needsInput
                      ? "Work is paused for your answer."
                      : "Ready for your AI to resume.")}
              </p>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>
                  {item.claimLabel
                    ? `Claimed by ${item.claimLabel}`
                    : item.needsInput
                      ? "Waiting for your answer; no AI holds a claim."
                      : "Ready for your AI to resume; no active claim."}
                </span>
                {item.claimExpiresAt ? (
                  <span>Reserved until {formatWhen(item.claimExpiresAt)}</span>
                ) : null}
              </div>
            </section>
          ) : null}

          {item.state === "waitingForAi" ? (
            <section
              className={cn("rounded-lg border-0 p-4", presentation.panelClass)}
            >
              <p className="text-xs font-semibold">Handoff status</p>
              <p className="mt-2 leading-6">
                {item.needsInput
                  ? "Waiting for your answer; your AI cannot start."
                  : waitingReasonLabel(item.waitingReason)}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                Nothing starts merely because this note was saved.
              </p>
            </section>
          ) : null}

          {item.state === "done" ? (
            <section
              className={cn("rounded-lg border-0 p-4", presentation.panelClass)}
            >
              <p className="text-xs font-semibold">Recorded result</p>
              <p className="mt-2 leading-6">
                {item.resultSummary ??
                  (item.terminalReason === "canceled"
                    ? "This handoff was canceled."
                    : item.terminalReason === "expired"
                      ? "This handoff expired before completion."
                      : "The handoff is complete.")}
              </p>
              {item.resultRefs.length ? (
                <ul className="mt-3 space-y-2">
                  {item.resultRefs.map((ref, index) => (
                    <li
                      key={`${ref.type ?? "result"}:${ref.id ?? index}`}
                      className="flex items-center gap-2 text-sm"
                    >
                      <PackageOpen
                        className="size-4 text-primary"
                        aria-hidden="true"
                      />
                      {ref.label ?? ref.type ?? "Move record"}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}

          {item.state !== "done" &&
          (item.resultSummary || item.resultRefs.length) ? (
            <section className="rounded-lg bg-primary/[0.045] p-4">
              <p className="text-xs font-semibold text-primary">
                Linked move work
              </p>
              <p className="mt-2 leading-6">
                {item.resultSummary ??
                  "Your AI saved move work for this handoff."}
              </p>
              {item.resultRefs.length ? (
                <ul className="mt-3 space-y-2">
                  {item.resultRefs.map((ref, index) => (
                    <li
                      key={`${ref.type ?? "result"}:${ref.id ?? index}`}
                      className="flex items-center gap-2 text-sm"
                    >
                      <PackageOpen
                        className="size-4 text-primary"
                        aria-hidden="true"
                      />
                      {ref.label ?? ref.type ?? "Move record"}
                    </li>
                  ))}
                </ul>
              ) : null}
              {savedWorkPath ? (
                <Button asChild variant="outline" size="sm" className="mt-4">
                  <Link href={savedWorkPath}>Open saved work</Link>
                </Button>
              ) : null}
              <p className="mt-3 text-xs text-muted-foreground">
                This link records useful work without claiming or completing the
                handoff.
              </p>
            </section>
          ) : null}

          {item.failure ? (
            <section className="rounded-lg bg-destructive/5 p-4">
              <p className="font-medium text-destructive">
                Work did not finish cleanly
              </p>
              <p className="mt-1 text-sm leading-6">{item.failure.message}</p>
              <p className="mt-2 text-xs text-muted-foreground">
                Attempt {item.failure.attemptCount} of{" "}
                {item.failure.maxAttempts}
                {item.failure.nextAttemptAt
                  ? ` · next try ${formatWhen(item.failure.nextAttemptAt)}`
                  : ""}
              </p>
            </section>
          ) : null}

          <section>
            <div className="flex items-center gap-2">
              <History
                className="size-4 text-muted-foreground"
                aria-hidden="true"
              />
              <h3 className="font-semibold">Activity</h3>
            </div>
            {item.source === "capture" ? (
              <div className="mt-3 space-y-3">
                <p className="text-sm leading-6 text-muted-foreground">
                  This capture is shown through the compatibility view. Its
                  detailed evidence and capture-specific actions remain attached
                  to the capture record.
                </p>
                {captureWorkspacePath ? (
                  <Button asChild variant="outline" size="sm">
                    <Link href={captureWorkspacePath}>
                      Open capture workspace
                    </Link>
                  </Button>
                ) : null}
              </div>
            ) : activitiesLoading ? (
              <div className="mt-3 space-y-2" aria-label="Loading activity">
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
              </div>
            ) : activities.length ? (
              <div className="mt-3 space-y-3">
                <ol className="space-y-3 border-l border-border pl-4">
                  {shownActivities.map((activity) => (
                    <li key={activity.id} className="relative">
                      <CircleDot
                        className="absolute -left-[1.35rem] top-0.5 size-3.5 bg-popover text-primary"
                        aria-hidden="true"
                      />
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <p className="text-sm font-medium">
                          {activityTypeLabel(activity.type)}
                        </p>
                        <When
                          at={activity.createdAt}
                          className="text-xs text-muted-foreground"
                        />
                      </div>
                      <p className="mt-1 text-sm leading-5 text-muted-foreground">
                        {activity.message}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {activity.actorLabel}
                        {activity.fromState
                          ? ` · ${stateLabel(activity.fromState)} → ${stateLabel(activity.toState)}`
                          : ` · ${stateLabel(activity.toState)}`}
                      </p>
                    </li>
                  ))}
                </ol>
                {shownActivities.length === 0 ? (
                  <Skeleton className="h-16" aria-label="Loading activity" />
                ) : null}
                <StepPager
                  noun="activity"
                  position={`${activityStart + 1}–${activityStart + shownActivities.length} of ${activities.length}${hasMoreActivities ? "+" : ""}`}
                  hasNewer={activityPage > 1}
                  hasOlder={olderLoaded || hasMoreActivities}
                  onNewer={() => turnActivityPage(activityPage - 1)}
                  onOlder={() => turnActivityPage(activityPage + 1)}
                />
              </div>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">
                No activity is recorded yet.
              </p>
            )}
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function QueueDesk({
  items,
  selectedState,
  onStateChange,
  canCreateDirective = true,
  directiveTargetLabel = "My Queue",
  activeApiKeyCount,
  loading,
  page = 1,
  total,
  moreOnServer = false,
  onKeepLooking,
  manifest,
  onCreateDirective,
  onSelectItem,
  ownerScope,
  ownerOptions,
  onOwnerScopeChange,
  activities,
  activitiesLoading,
  hasMoreActivities,
  onLoadMoreActivities,
  onProvideInput,
  onCancel,
  captureWorkspacePath,
  savedWorkPath,
  counts,
  suggestionPanel,
  suggestionsVisible = false,
  initialDirective = "",
}: {
  items: QueueDeskItem[];
  counts?: Partial<Record<QueueView | "suggestions", number>>;
  suggestionPanel?: React.ReactNode;
  suggestionsVisible?: boolean;
  initialDirective?: string;
  selectedState?: QueueView;
  onStateChange?: (state: QueueView) => void;
  canCreateDirective?: boolean;
  directiveTargetLabel?: string;
  activeApiKeyCount: number | null;
  loading: boolean;
  /** The page in the address, from 1. */
  page?: number;
  /** Every handoff in this view, when the server can count it. */
  total?: number;
  /** True while older handoffs are still unread, so nothing claims to be everything. */
  moreOnServer?: boolean;
  /** Reads more handoffs when reading stopped before the end. */
  onKeepLooking?: () => void;
  /** Search, source, order and layout, when the address holds them. */
  manifest?: ManifestState;
  onCreateDirective: (directive: string) => Promise<boolean>;
  onSelectItem: (item: QueueDeskItem | null) => void;
  ownerScope: string;
  ownerOptions: Array<{ value: string; label: string }>;
  onOwnerScopeChange: (value: string) => void;
  activities: QueueDeskActivity[];
  activitiesLoading: boolean;
  hasMoreActivities: boolean;
  onLoadMoreActivities: () => void;
  onProvideInput: (item: QueueDeskItem, response: string) => Promise<boolean>;
  onCancel: (item: QueueDeskItem) => Promise<boolean>;
  captureWorkspacePath: string | null;
  savedWorkPath: string | null;
}) {
  const [internalActiveState, setInternalActiveState] =
    useState<QueueView>("waitingForAi");
  const activeState = selectedState ?? internalActiveState;
  const [directive, setDirective] = useState(initialDirective);
  const [selectedItemKey, setSelectedItemKey] = useState<{
    source: QueueDeskItem["source"];
    id: string;
  } | null>(null);
  const [response, setResponse] = useState("");
  const [busy, setBusy] = useState(false);

  function selectState(state: QueueView) {
    setInternalActiveState(state);
    onStateChange?.(state);
  }

  const ownTools = useManifest();
  const tools = manifest ?? ownTools;
  const stateItems = items.filter(
    (item) =>
      activeState === "everything" ||
      (activeState === "needsYou"
        ? (item.needsInput ?? item.state === "needsYou")
        : (item.state === "needsYou" ? "waitingForAi" : item.state) ===
          activeState),
  );
  const visibleItems = tools.filter(
    stateItems,
    (item) =>
      [
        item.directive,
        item.summary,
        item.resultSummary,
        item.ownerLabel,
        item.requiredAction,
      ].join(" "),
    (item) => (item.source === "capture" ? "Capture" : "Handoff"),
  );
  const narrowed = Boolean(tools.query.trim() || tools.facet);
  const knownTotal = !moreOnServer
    ? visibleItems.length
    : narrowed
      ? undefined
      : total === undefined
        ? undefined
        : Math.max(total, visibleItems.length);
  const lastPage =
    knownTotal === undefined
      ? undefined
      : pageCount(knownTotal, QUEUE_PAGE_SIZE);
  const pastEnd = lastPage !== undefined && page > lastPage;
  const pageItems = visibleItems.slice(
    (page - 1) * QUEUE_PAGE_SIZE,
    page * QUEUE_PAGE_SIZE,
  );
  const reading =
    loading ||
    (moreOnServer && pageItems.length === 0 && !pastEnd && !onKeepLooking);
  // Reading stopped at its budget: say so instead of calling this the end.
  const stopped =
    !reading &&
    moreOnServer &&
    !pastEnd &&
    onKeepLooking !== undefined &&
    visibleItems.length < (knownTotal ?? Infinity) &&
    (tools.reverse || visibleItems.length <= page * QUEUE_PAGE_SIZE);
  const selectedItem = selectedItemKey
    ? (items.find(
        (item) =>
          item.source === selectedItemKey.source &&
          item.id === selectedItemKey.id,
      ) ?? null)
    : null;

  async function createDirective() {
    if (!canCreateDirective || !directive.trim() || busy) return;
    setBusy(true);
    const saved = await onCreateDirective(directive.trim());
    setBusy(false);
    if (saved) {
      setDirective("");
      selectState("waitingForAi");
    }
  }

  async function provideInput() {
    if (!selectedItem || !response.trim() || busy) return;
    setBusy(true);
    const saved = await onProvideInput(selectedItem, response.trim());
    setBusy(false);
    if (saved) {
      setResponse("");
      setSelectedItemKey(null);
      onSelectItem(null);
    }
  }

  async function cancel() {
    if (!selectedItem || busy) return;
    setBusy(true);
    const saved = await onCancel(selectedItem);
    setBusy(false);
    if (saved) {
      setSelectedItemKey(null);
      onSelectItem(null);
    }
  }

  return (
    <div className="space-y-2">
      <div className="relative">
        <label htmlFor="queue-directive" className="sr-only">
          What should your AI pick up next?
        </label>
        <Textarea
          id="queue-directive"
          rows={2}
          value={directive}
          onChange={(event) => setDirective(event.target.value)}
          placeholder="Ask your AI to compare quotes…"
          maxLength={4000}
          className="max-h-44 resize-none bg-background pr-14"
          disabled={!canCreateDirective}
          aria-describedby="queue-target"
        />
        <Button
          onClick={createDirective}
          disabled={!canCreateDirective || busy || !directive.trim()}
          size="icon-touch"
          aria-label="Save handoff"
          title="Save to Queue"
          className="absolute right-2 bottom-2 rounded-full disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
        >
          {busy ? (
            <LoaderCircle className="animate-spin" aria-hidden="true" />
          ) : (
            <ArrowUp aria-hidden="true" />
          )}
        </Button>
      </div>
      <p
        id="queue-target"
        className="text-xs leading-5 text-muted-foreground wrap-anywhere"
      >
        {canCreateDirective ? (
          <>
            Saves to <strong>{directiveTargetLabel}</strong> for your AI to pick
            up later.
          </>
        ) : (
          <>Choose one person&apos;s Queue in Filter first.</>
        )}
      </p>

      {suggestionsVisible && suggestionPanel}
      <div
        hidden={suggestionsVisible}
        className={cn(
          !suggestionsVisible &&
            "grid gap-2 lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start",
        )}
      >
        <nav
          aria-label="Queue states"
          className="flex min-w-0 gap-1 lg:sticky lg:top-20 lg:grid lg:gap-0.5"
        >
          {stateOrder.map((state) => {
            const stateMeta = statePresentation[state];
            const Icon = stateMeta.icon;
            const active = activeState === state;
            return (
              <button
                key={state}
                type="button"
                aria-current={active ? "page" : undefined}
                title={stateMeta.label}
                onClick={() => selectState(state)}
                className={cn(
                  "flex min-h-11 min-w-11 items-center justify-center gap-0.5 rounded-lg px-1 text-center text-xs font-semibold lg:flex-row lg:gap-2 lg:px-3 lg:text-left lg:text-sm transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50",
                  active
                    ? "flex-1 bg-primary/10 text-foreground"
                    : "flex-col text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon
                  className={cn(
                    "size-4 shrink-0",
                    state === "working" &&
                      active &&
                      "animate-spin motion-reduce:animate-none",
                  )}
                  aria-hidden="true"
                />
                <span
                  className={
                    active
                      ? "min-w-0 lg:flex-1"
                      : "sr-only lg:not-sr-only lg:flex-1"
                  }
                >
                  {stateMeta.label}
                </span>
                {counts?.[state] !== undefined ? (
                  <span className="max-w-full truncate rounded-full px-0.5 text-xs tabular-nums text-muted-foreground lg:bg-muted lg:px-2">
                    {counts[state]?.toLocaleString("en-US")}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <section aria-labelledby="queue-state-heading" className="min-w-0">
          <h2 id="queue-state-heading" className="sr-only">
            {statePresentation[activeState].label}
          </h2>
          <ManifestTools
            state={tools}
            label="handoffs"
            facets={["Handoff", "Capture"]}
            facetLabel="Sources"
            extra={
              counts?.suggestions ? (
                <span className="text-xs text-muted-foreground">
                  {counts.suggestions} AI{" "}
                  {counts.suggestions === 1 ? "suggestion" : "suggestions"}
                </span>
              ) : null
            }
            filters={
              <>
                {!suggestionsVisible && suggestionPanel}
                {ownerOptions.length > 1 ? (
                  <select
                    aria-label="Queue owner"
                    value={ownerScope}
                    onChange={(event) => onOwnerScopeChange(event.target.value)}
                    className="h-11 max-w-full min-w-0 rounded-lg border border-input bg-background px-2 text-base font-medium text-foreground md:text-sm"
                  >
                    {ownerOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                ) : null}
              </>
            }
          />
          <div id="queue-list" className="mt-2 scroll-mt-20">
            {reading ? (
              <div className="space-y-3" aria-label="Loading Queue">
                <Skeleton className="h-20 rounded-xl" />
                <Skeleton className="h-20 rounded-xl" />
                <Skeleton className="h-20 rounded-xl" />
              </div>
            ) : pageItems.length ? (
              <div
                role="list"
                aria-label="Queue items"
                className={
                  tools.list ? "grid" : "grid sm:gap-x-4 xl:grid-cols-2"
                }
              >
                {pageItems.map((item) => (
                  <QueueItemCard
                    key={`${item.source}:${item.id}`}
                    item={item}
                    view={activeState}
                    onOpen={(nextItem) => {
                      setResponse("");
                      setSelectedItemKey({
                        source: nextItem.source,
                        id: nextItem.id,
                      });
                      onSelectItem(nextItem);
                    }}
                  />
                ))}
              </div>
            ) : pastEnd ? (
              <PastEndNotice
                page={page}
                last={lastPage}
                total={knownTotal}
                listId="queue-list"
              />
            ) : stopped ? null : stateItems.length || narrowed ? (
              <p role="status" className="py-4">
                No matching handoffs.
              </p>
            ) : (
              <div className="py-6">
                <h3 className="font-semibold">
                  {statePresentation[activeState].emptyTitle}
                </h3>
                <p className="mt-1 max-w-md text-sm leading-6 text-muted-foreground">
                  {statePresentation[activeState].emptyBody}
                </p>
              </div>
            )}
          </div>
          {!reading && pageItems.length ? (
            <UrlPager
              className="mt-3"
              page={page}
              pageSize={QUEUE_PAGE_SIZE}
              total={knownTotal}
              shown={pageItems.length}
              hasNext={visibleItems.length > page * QUEUE_PAGE_SIZE}
              label="Queue pages"
              listId="queue-list"
            />
          ) : null}
          {stopped ? (
            <KeepLookingNotice
              page={pageItems.length ? 1 : page}
              lastFound={pageCount(visibleItems.length, QUEUE_PAGE_SIZE)}
              listId="queue-list"
              onKeepLooking={onKeepLooking}
            >
              {pageItems.length
                ? null
                : `${narrowed ? "No matches" : "Nothing"} on page ${page.toLocaleString("en-US")} so far. `}
              {tools.reverse
                ? "Some handoffs have not been read yet, so the oldest may be missing."
                : "Older handoffs have not been read yet."}
            </KeepLookingNotice>
          ) : null}
        </section>
      </div>

      {/* Connection status sits after the handoffs: useful, but not what
          people open the Queue to see. */}
      <QueueConnectionNote activeApiKeyCount={activeApiKeyCount} />

      <QueueDetailSheet
        item={selectedItem}
        activities={activities}
        activitiesLoading={activitiesLoading}
        hasMoreActivities={hasMoreActivities}
        onLoadMoreActivities={onLoadMoreActivities}
        response={response}
        onResponseChange={setResponse}
        onClearInput={() => {
          if (selectedItem) void onProvideInput(selectedItem, "");
        }}
        onProvideInput={provideInput}
        onCancel={cancel}
        busy={busy}
        captureWorkspacePath={captureWorkspacePath}
        savedWorkPath={savedWorkPath}
        onClose={() => {
          setResponse("");
          setSelectedItemKey(null);
          onSelectItem(null);
        }}
      />
    </div>
  );
}

function QueueOrigin({
  item,
  link = false,
}: {
  item: QueueDeskItem;
  link?: boolean;
}) {
  return (
    <>
      {item.addedBy && item.addedBy !== "person" ? (
        <p className="text-xs text-muted-foreground">
          {item.addedBy === "ai_suggestion"
            ? "From AI suggestion"
            : "Added by your AI"}{" "}
          · {item.addedByLabel ?? "Your AI"}
        </p>
      ) : null}
      {item.fromRecord ? (
        <p className="text-xs">
          From:{" "}
          {link ? (
            <a className="underline" href={item.fromRecordHref ?? "/app/queue"}>
              {item.fromRecord.label ?? item.fromRecord.type}
            </a>
          ) : (
            <span>{item.fromRecord.label ?? item.fromRecord.type}</span>
          )}
        </p>
      ) : null}
    </>
  );
}
