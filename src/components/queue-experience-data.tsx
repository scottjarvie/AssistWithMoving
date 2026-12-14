"use client";
import { movingParts } from "./landing/moving-content";
import { movingPrompts, moreMovingPrompts } from "./landing/moving-prompts";
import { QueueSuggestions } from "@/components/queue-suggestions";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { filterRows, type ManifestState } from "@/components/manifest-tools";
import { useUrlPage } from "@/components/url-pager";
import { READ_BATCH, READ_BUDGET, useReadAhead } from "@/components/read-ahead";
import { pageCount } from "@/components/tasteKit/contract";
import {
  QUEUE_PAGE_SIZE,
  QueueDesk,
  queueOrderTime,
  type QueueDeskActivity,
  type QueueDeskItem,
  type QueueView,
} from "@/components/queue-experience";
import { describeMutationError } from "@/lib/mutation-error";
import { defaultQueueOwnerScope } from "@/lib/queue-owner-scope";
import { toast, toastError, toastSaved } from "@/lib/toast";

type QueueListResult = FunctionReturnType<typeof api.queue.listForMove>;
type CaptureListResult = FunctionReturnType<
  typeof api.queue.listCaptureAdapter
>;
type ActivityResult = FunctionReturnType<typeof api.queue.listActivity>;

const ARCHIVE_UNDO_MS = 6000;

function mapCanonicalItem(
  item: QueueListResult["page"][number],
  ownerLabel: string | null,
): QueueDeskItem {
  return {
    id: item.queueItemId,
    source: "handoff",
    ownerUserId: item.ownerUserId,
    ownerLabel,
    directive: item.directive,
    summary: item.summary,
    state: item.state,
    needsInput: item.needsInput,
    addedBy: item.addedBy,
    addedByLabel: item.addedByLabel,
    stateLabel: item.stateLabel,
    requiredAction: item.requiredAction,
    nextStep: item.nextStep,
    waitingReason: item.waitingReason,
    resultSummary: item.resultSummary,
    resultRefs: item.resultRefs,
    claimLabel: item.claim?.label ?? null,
    claimExpiresAt: item.claim?.expiresAt ?? null,
    fromRecord: item.fromRecord,
    fromRecordHref: item.fromRecordHref,
    terminalReason: item.terminalReason,
    failure: item.failure,
    version: item.version,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

function mapCaptureItem(
  item: CaptureListResult["page"][number],
  ownerLabel: string | null,
): QueueDeskItem {
  return {
    id: item.domainRef.refId,
    source: "capture",
    ownerUserId: item.ownerUserId,
    ownerLabel,
    directive: item.directive,
    summary: "Capture from the move notebook",
    state: item.state,
    needsInput: item.needsInput,
    addedBy: item.addedBy,
    addedByLabel: item.addedByLabel,
    stateLabel: item.stateLabel,
    requiredAction: item.requiredAction,
    nextStep: item.nextStep,
    waitingReason: item.state === "waitingForAi" ? "connectionUnknown" : null,
    resultSummary: item.resultSummary,
    resultRefs: item.resultRefs,
    claimLabel: item.claim?.label ?? null,
    claimExpiresAt: item.claim?.expiresAt ?? null,
    terminalReason: null,
    failure: null,
    version: null,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

function mapActivity(
  activity: ActivityResult["page"][number],
): QueueDeskActivity {
  return {
    id: activity.activityId,
    type: activity.type,
    actorLabel: activity.actor.label ?? activity.actor.type,
    fromState: activity.fromState,
    toState: activity.toState,
    message: activity.message,
    createdAt: activity.createdAt,
  };
}

export function QueueExperience({
  householdId,
  moveId,
}: {
  householdId: Id<"households">;
  moveId: Id<"moves">;
}) {
  const [selectedCanonicalId, setSelectedCanonicalId] = useState<string | null>(
    null,
  );
  const params = useSearchParams();
  const page = useUrlPage();
  // Accept only a known starter. The person can edit it and check the move
  // and Queue owner before saving with the normal submit button.
  const idea = params?.get("idea");
  const starter = idea && [...movingPrompts, ...moreMovingPrompts, ...movingParts]
    .find(entry => entry.title === idea)?.prompt;
  const suggestionsVisible = params?.get("suggestions") === "1";
  const archivedVisible = suggestionsVisible && params?.get("archived") === "1";
  const activeState = readQueueView(params?.get("state"));
  const manifest = useQueueManifest();

  const currentUser = useQuery(api.users.current);
  const scopes = useQuery(api.moveParticipants.queueScopes, {
    householdId,
    moveId,
  });
  const requestedOwner = params?.get("owner") ?? null;
  const requestedOwnerAllowed =
    requestedOwner === null
      ? false
      : requestedOwner === "all"
        ? Boolean(scopes?.canManage)
        : requestedOwner === currentUser?._id ||
          Boolean(
            scopes?.delegatedOwners.some(
              (owner) => owner.userId === requestedOwner,
            ),
          );
  // An owner in the address is only used once this person is known to be
  // allowed to see it; a stale or foreign one falls back to the default.
  const effectiveOwnerScope =
    requestedOwner !== null && (!currentUser || scopes === undefined)
      ? "loading"
      : requestedOwner !== null && requestedOwnerAllowed
        ? requestedOwner
        : defaultQueueOwnerScope({
            currentUserId: currentUser?._id,
            canManage: scopes?.canManage,
            delegatedOwnerCount: scopes?.delegatedOwners.length,
          });
  const ownerLabels = new Map<string, string>([
    ...(currentUser ? [[currentUser._id, "My Queue"] as const] : []),
    ...(scopes?.delegatedOwners.map(
      (owner) => [owner.userId, `${owner.name}'s Queue`] as const,
    ) ?? []),
  ]);

  const selectedOwnerUserId =
    effectiveOwnerScope === "all" || effectiveOwnerScope === "loading"
      ? undefined
      : (effectiveOwnerScope as Id<"users">);
  const counts = useQuery(
    api.queue.counts,
    currentUser && selectedOwnerUserId === currentUser._id ? { householdId, moveId } : "skip",
  );
  const paginationReady = effectiveOwnerScope !== "loading";
  const handoffs = usePaginatedQuery(
    api.queue.listForMove,
    paginationReady
      ? {
          householdId,
          moveId,
          ownerUserId: selectedOwnerUserId,
          state: activeState === "everything" ? undefined : activeState,
        }
      : "skip",
    { initialNumItems: READ_BATCH },
  );
  const captures = usePaginatedQuery(
    api.queue.listCaptureAdapter,
    paginationReady
      ? {
          householdId,
          moveId,
          ownerUserId: selectedOwnerUserId,
          state: activeState === "everything" ? undefined : activeState,
        }
      : "skip",
    { initialNumItems: READ_BATCH },
  );
  const legacyCaptures = usePaginatedQuery(
    api.queue.listLegacyCaptureAdapter,
    paginationReady && selectedOwnerUserId
      ? {
          householdId,
          moveId,
          ownerUserId: selectedOwnerUserId,
          state: activeState === "everything" ? undefined : activeState,
        }
      : "skip",
    { initialNumItems: READ_BATCH },
  );
  const connectionStatus = useQuery(
    api.queue.connectionStatus,
    paginationReady
      ? { householdId, moveId, ownerUserId: selectedOwnerUserId }
      : "skip",
  );
  const activities = usePaginatedQuery(
    api.queue.listActivity,
    selectedCanonicalId
      ? {
          householdId,
          moveId,
          queueItemId: selectedCanonicalId as Id<"queueItems">,
        }
      : "skip",
    { initialNumItems: READ_BATCH },
  );
  const createDirective = useMutation(api.queue.createDirective);
  const provideInput = useMutation(api.queue.provideInput);
  const reviewSuggestion = useMutation(api.queue.reviewSuggestion);
  const pendingArchives = useRef(new Map<string, () => void>());
  const archiving = useRef(new Set<string>());

  useEffect(() => {
    const pending = pendingArchives.current;
    function flush() {
      for (const commit of pending.values()) commit();
    }
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [householdId, moveId]);

  // State is worked out after the indexed read (an expired lease changes it
  // without a write), so a batch can come back short. Every source reads until
  // it covers this page and one row past it; search, a source filter and
  // oldest-first need the whole Queue to be honest.
  const narrowed = Boolean(manifest.query.trim() || manifest.facet);
  const counted = narrowed ? undefined : counts?.[activeState];
  const beyondTheEnd =
    counted !== undefined && page > pageCount(counted, QUEUE_PAGE_SIZE);
  const wantedPerSource = beyondTheEnd
    ? 0
    : narrowed || manifest.reverse
      ? Infinity
      : page * QUEUE_PAGE_SIZE + 1;
  // A counted page really exists, so it is read in full. Any other page number
  // is only a guess: read a little, then ask.
  const readBudget = counted === undefined ? READ_BUDGET : Infinity;
  const view = [
    selectedOwnerUserId ?? effectiveOwnerScope,
    activeState,
    page,
    manifest.facet,
    manifest.reverse,
    manifest.query.trim(),
  ].join("|");
  const handoffRead = useReadAhead(handoffs, view, wantedPerSource, readBudget);
  const captureRead = useReadAhead(captures, view, wantedPerSource, readBudget);
  const legacyRead = useReadAhead(
    legacyCaptures,
    view,
    wantedPerSource,
    readBudget,
  );
  const reads = [
    handoffRead,
    captureRead,
    // Skipped when every owner is shown: the capture list already covers it.
    ...(selectedOwnerUserId ? [legacyRead] : []),
  ];
  const moreOnServer = reads.some((read) => read.more);
  const readingThisPage = reads.some((read) => read.reading);

  const currentHandoffs = handoffs.results.map((item) =>
    mapCanonicalItem(
      item,
      effectiveOwnerScope === "all"
        ? (ownerLabels.get(item.ownerUserId) ?? "Move participant")
        : null,
    ),
  );
  const currentCaptures = [...captures.results, ...legacyCaptures.results].map(
    (item) =>
      mapCaptureItem(
        item,
        effectiveOwnerScope === "all"
          ? (ownerLabels.get(item.ownerUserId) ?? "Move participant")
          : null,
      ),
  );
  const ownerOptions = [
    { value: currentUser?._id ?? "mine", label: "My Queue" },
    ...(scopes?.delegatedOwners.map((owner) => ({
      value: owner.userId,
      label: `${owner.name}'s Queue`,
    })) ?? []),
    ...(scopes?.canManage ? [{ value: "all", label: "Everyone's Queue" }] : []),
  ].filter(
    (option, index, all) =>
      all.findIndex((candidate) => candidate.value === option.value) === index,
  );
  const items = [...currentHandoffs, ...currentCaptures]
    .filter(
      (item, index, all) =>
        all.findIndex(
          (candidate) =>
            candidate.source === item.source && candidate.id === item.id,
        ) === index,
    )
    .sort((a, b) => queueOrderTime(b) - queueOrderTime(a));
  async function handleCreateDirective(directive: string) {
    if (!selectedOwnerUserId) {
      toastError("Choose one person's Queue before saving a handoff.");
      return false;
    }
    try {
      await createDirective({
        householdId,
        moveId,
        ownerUserId: selectedOwnerUserId,
        directive,
        idempotencyKey: crypto.randomUUID(),
      });
      if (idea) updateQueueUrl(url => url.searchParams.delete("idea"), "replace");
      toastSaved("Handoff saved for your AI");
      return true;
    } catch (error) {
      toastError(describeMutationError(error, "Could not save the handoff."));
      return false;
    }
  }

  async function handleProvideInput(item: QueueDeskItem, response: string) {
    try {
      await provideInput({
        householdId,
        moveId,
        queueItemId: item.id as Id<"queueItems">,
        response,
        clearOnly: response === "",
        expectedVersion: item.version ?? undefined,
        idempotencyKey: crypto.randomUUID(),
      });
      toastSaved("Answer added to the handoff");
      return true;
    } catch (error) {
      toastError(describeMutationError(error, "Could not add your answer."));
      return false;
    }
  }

  async function handleCancel(item: QueueDeskItem) {
    // A manager may archive another person's handoff, but only its owner
    // can restore it. In that case let Undo cancel before the write.
    if (item.ownerUserId === currentUser?._id) return archive(item, true);
    const pending = pendingArchives.current;
    const inFlight = archiving.current;
    if (pending.has(item.id) || inFlight.has(item.id)) return true;

    let undone = false;
    let settled = false;
    function clearPending() {
      window.clearTimeout(timer);
      pending.delete(item.id);
      toast.dismiss(toastId);
    }
    function commit() {
      if (undone || settled) return;
      settled = true;
      inFlight.add(item.id);
      clearPending();
      void archive(item, false).finally(() => inFlight.delete(item.id));
    }

    // Sonner pauses its own countdown in hidden tabs and on hover.
    const timer = window.setTimeout(commit, ARCHIVE_UNDO_MS);
    const toastId = toast("Archiving handoff in 6 seconds", {
      duration: ARCHIVE_UNDO_MS,
      closeButton: false,
      actionButtonStyle: { minWidth: 44, minHeight: 44 },
      action: {
        label: "Undo",
        onClick: () => {
          if (undone || settled) return;
          undone = true;
          clearPending();
          toastSaved("Handoff kept");
        },
      },
      onAutoClose: commit,
      onDismiss: commit,
    });
    pending.set(item.id, commit);
    return true;
  }

  async function archive(item: QueueDeskItem, canRestore: boolean) {
    try {
      const archived = await reviewSuggestion({
        householdId,
        moveId,
        queueItemId: item.id as Id<"queueItems">,
        action: "archive",
        expectedVersion: item.version ?? 1,
        operationId: crypto.randomUUID(),
      });
      if (!canRestore) {
        toastSaved("Handoff archived");
        return true;
      }
      toast("Handoff archived", {
        duration: ARCHIVE_UNDO_MS,
        closeButton: false,
        actionButtonStyle: { minWidth: 44, minHeight: 44 },
        action: {
          label: "Undo",
          onClick: async () => {
            try {
              await reviewSuggestion({
                householdId, moveId,
                queueItemId: item.id as Id<"queueItems">,
                action: "restore",
                expectedVersion: archived.version,
                operationId: crypto.randomUUID(),
              });
              toastSaved("Handoff restored");
            } catch (error) {
              toastError(describeMutationError(error, "Could not restore the handoff."));
            }
          },
        },
      });
      return true;
    } catch (error) {
      toastError(
        describeMutationError(error, "Could not archive the handoff."),
      );
      return false;
    }
  }

  return (
    <QueueDesk
      initialDirective={starter || ""}
      items={items}
      selectedState={activeState}
      onStateChange={(state) =>
        updateQueueUrl((url) => setOrClear(url, "state", state, "waitingForAi"))
      }
      manifest={manifest}
      page={page}
      total={counts?.[activeState]}
      moreOnServer={moreOnServer}
      onKeepLooking={() => reads.forEach((read) => read.keepLooking())}
      canCreateDirective={selectedOwnerUserId !== undefined}
      directiveTargetLabel={
        selectedOwnerUserId
          ? (ownerLabels.get(selectedOwnerUserId) ?? "Selected person's Queue")
          : "Choose one person's Queue"
      }
      activeApiKeyCount={connectionStatus?.queueCapableApiKeyCount ?? null}
      loading={readingThisPage}
      counts={counts}
      suggestionsVisible={suggestionsVisible}
      suggestionPanel={
        <QueueSuggestions
          householdId={householdId}
          moveId={moveId}
          active={suggestionsVisible}
          archived={archivedVisible}
          page={page}
          onViewChange={({ active, archived }) =>
            updateQueueUrl((url) => {
              setOrClear(url, "suggestions", active ? "1" : "", "");
              setOrClear(url, "archived", active && archived ? "1" : "", "");
            })
          }
        />
      }
      onCreateDirective={handleCreateDirective}
      onSelectItem={(item) =>
        setSelectedCanonicalId(item?.source === "handoff" ? item.id : null)
      }
      ownerScope={effectiveOwnerScope === "all" ? "all" : effectiveOwnerScope}
      ownerOptions={ownerOptions}
      onOwnerScopeChange={(value) =>
        updateQueueUrl((url) => url.searchParams.set("owner", value))
      }
      activities={activities.results.map(mapActivity)}
      activitiesLoading={
        selectedCanonicalId !== null && activities.status === "LoadingFirstPage"
      }
      hasMoreActivities={
        activities.status === "CanLoadMore" ||
        activities.status === "LoadingMore"
      }
      onLoadMoreActivities={() => activities.loadMore(50)}
      onProvideInput={handleProvideInput}
      onCancel={handleCancel}
      captureWorkspacePath={`/app/moves/${encodeURIComponent(moveId)}/capture`}
      savedWorkPath={`/app/moves/${encodeURIComponent(moveId)}/overview#planning-results`}
    />
  );
}

function readQueueView(value: string | null | undefined): QueueView {
  return value === "working" ||
    value === "needsYou" ||
    value === "done" ||
    value === "everything"
    ? value
    : "waitingForAi";
}

function setOrClear(url: URL, name: string, value: string, fallback: string) {
  if (value === fallback) url.searchParams.delete(name);
  else url.searchParams.set(name, value);
}

/** Every view of the Queue has an address; changing the view starts at page 1. */
function updateQueueUrl(
  change: (url: URL) => void,
  history: "push" | "replace" = "push",
) {
  const url = new URL(window.location.href);
  const before = url.search;
  change(url);
  url.searchParams.delete("page");
  if (url.search === before) return;
  try {
    if (history === "push") window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  } catch {
    // Some browsers limit how often an address may change; the view still works.
  }
}

/** The Queue's search, source, order and layout, held in the address. */
function useQueueManifest(): ManifestState {
  const params = useSearchParams();
  const [query, setDraft] = useState(params?.get("q") ?? "");
  useEffect(() => {
    const readBack = () =>
      setDraft(new URLSearchParams(window.location.search).get("q") ?? "");
    window.addEventListener("popstate", readBack);
    return () => window.removeEventListener("popstate", readBack);
  }, []);
  const source = params?.get("source");
  const facet = source === "Handoff" || source === "Capture" ? source : "";
  const reverse = params?.get("order") === "oldest";
  const list = params?.get("layout") === "list";
  return {
    query,
    setQuery: (value) => {
      setDraft(value);
      updateQueueUrl((url) => setOrClear(url, "q", value, ""), "replace");
    },
    facet,
    setFacet: (value) =>
      updateQueueUrl((url) =>
        setOrClear(url, "source", typeof value === "string" ? value : "", ""),
      ),
    reverse,
    setReverse: (value) =>
      updateQueueUrl((url) => setOrClear(url, "order", value ? "oldest" : "", "")),
    list,
    setList: (value) =>
      updateQueueUrl((url) => setOrClear(url, "layout", value ? "list" : "", "")),
    filter: (rows, describe, group) =>
      filterRows(rows, { query, facet, reverse }, describe, group),
  };
}
