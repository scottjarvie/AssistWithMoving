"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useUser } from "@clerk/nextjs";
import { useMutation, useQuery } from "convex/react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  CloudOff,
  PackageCheck,
  RefreshCw,
  ScanLine,
  Search,
  StickyNote,
  Truck,
} from "lucide-react";

import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { PastEndNotice, UrlPager } from "@/components/url-pager";
import {
  resetUrlPage,
  usePagedRows,
  useUrlState,
} from "@/components/url-state";
import { MoveWorkspaceTabList } from "@/components/move-workspace-tab-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  createMoveDayCachePayload,
  moveDayCacheAgeLabel,
  moveDayCacheKey,
  moveDayConnectivityMessage,
  moveDayMutationFailureMessage,
  parseMoveDayCache,
  type MoveDayCachedBox,
} from "@/lib/move-day";
import { cn } from "@/lib/utils";
import { useHashTab } from "@/components/use-hash-tab";

type BoxRecord = NonNullable<
  ReturnType<typeof useQuery<typeof api.boxes.listForMove>>
>[number];
type BoxStatus = Doc<"boxes">["status"];
type ItemStatus = Doc<"items">["status"];
const BOX_PAGE_SIZE = 25;

type CrewFilter = "all" | "ready" | "staged" | "loaded" | "exceptions";
type MoveDayTask = "checklist" | "exceptions" | "progress" | "offline";
type StatusAction = {
  boxStatus: BoxStatus;
  itemStatus?: ItemStatus;
  label: string;
  variant?: "default" | "outline" | "destructive";
};
type FailedStatusAction = {
  boxId: Id<"boxes">;
  boxCode: string;
  boxStatus: BoxStatus;
  itemStatus?: ItemStatus;
  moveDayNote?: string;
};

const crewFilters: { key: CrewFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "ready", label: "Ready" },
  { key: "staged", label: "Staged" },
  { key: "loaded", label: "Loaded" },
  { key: "exceptions", label: "Exceptions" },
];

const crewFilterDescriptions: Record<CrewFilter, string> = {
  all: "All active boxes in this move.",
  ready: "Sealed or staged boxes ready for the next crew action.",
  staged: "Boxes staged and waiting to load.",
  loaded: "Boxes already loaded or delivered.",
  exceptions: "Missing, damaged, warning, or blocked boxes.",
};

const progressStatuses: BoxStatus[] = [
  "sealed",
  "staged",
  "loaded",
  "delivered",
  "missing",
  "damaged",
];

const statusActions: StatusAction[] = [
  {
    boxStatus: "sealed",
    itemStatus: "packed",
    label: "Sealed",
    variant: "outline",
  },
  {
    boxStatus: "staged",
    itemStatus: "staged",
    label: "Staged",
    variant: "outline",
  },
  { boxStatus: "loaded", itemStatus: "loaded", label: "Loaded" },
  {
    boxStatus: "delivered",
    itemStatus: "delivered",
    label: "Delivered",
    variant: "outline",
  },
  {
    boxStatus: "missing",
    itemStatus: "missing",
    label: "Missing",
    variant: "destructive",
  },
  {
    boxStatus: "damaged",
    itemStatus: "damaged",
    label: "Damaged",
    variant: "destructive",
  },
];

const moveDayTabHashes = {
  "#move-day": "checklist",
  "#move-day-checklist": "checklist",
  "#move-day-exceptions": "exceptions",
  "#move-day-progress": "progress",
  "#move-day-offline": "offline",
} as const;

const moveDayTabs: Array<{
  value: MoveDayTask;
  label: string;
  description: string;
}> = [
  {
    value: "checklist",
    label: "Checklist",
    description:
      "Scan, filter, and update ready boxes during the active crew workflow.",
  },
  {
    value: "exceptions",
    label: "Exceptions",
    description:
      "Focus only on missing, damaged, warning, and hard-blocked boxes.",
  },
  {
    value: "progress",
    label: "Progress",
    description:
      "Check loaded, delivered, and exception totals without the scan list.",
  },
  {
    value: "offline",
    label: "Offline",
    description:
      "Review safe mode, cached checklist state, and reconnect guidance.",
  },
];

export function MoveDayView({
  householdId,
  moveId,
}: {
  householdId: Id<"households"> | null;
  moveId: Id<"moves"> | null;
}) {
  const { user } = useUser();
  const userId = user?.id;
  const boxes = useQuery(
    api.boxes.listForMove,
    householdId && moveId ? { householdId, moveId } : "skip",
  );
  const resourcesWithZones = useQuery(
    api.transportResources.listForMoveWithZones,
    householdId && moveId ? { householdId, moveId } : "skip",
  );
  const updateBox = useMutation(api.boxes.update);
  const updateItem = useMutation(api.items.update);

  const lookupInputRef = useRef<HTMLInputElement | null>(null);
  const [lookup, setLookup] = useUrlState<string>("q", "");
  const [filter, setFilter] = useUrlState<CrewFilter>("show", "ready", {
    allowed: crewFilters.map((option) => option.key),
  });
  const [moveDayTask, setMoveDayTask] = useHashTab<MoveDayTask>(
    "checklist",
    moveDayTabHashes,
  );
  const [safeView, setSafeView] = useState(true);
  const [updatingBoxId, setUpdatingBoxId] = useState<Id<"boxes"> | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const online = useSyncExternalStore(
    subscribeOnlineStatus,
    readOnlineStatus,
    readServerOnlineStatus,
  );
  const [lastFailedAction, setLastFailedAction] =
    useState<FailedStatusAction | null>(null);
  const [exceptionNotes, setExceptionNotes] = useState<Record<string, string>>(
    {},
  );
  const [activeNoteBoxId, setActiveNoteBoxId] = useState<string | null>(null);

  const resourceNameById = useMemo(() => {
    const resources = new Map<string, string>();
    for (const entry of resourcesWithZones ?? []) {
      resources.set(entry.resource._id, entry.resource.name);
    }
    return resources;
  }, [resourcesWithZones]);
  const zoneNameById = useMemo(() => {
    const zones = new Map<string, string>();
    for (const entry of resourcesWithZones ?? []) {
      for (const zone of entry.zones) {
        zones.set(zone._id, zone.name);
      }
    }
    return zones;
  }, [resourcesWithZones]);

  const activeBoxes = useMemo(() => boxes ?? [], [boxes]);
  const liveChecklistBoxes = useMemo(
    () =>
      activeBoxes.map((record) =>
        toMoveDayCachedBox(
          record,
          record.box.assignedResourceId
            ? resourceNameById.get(record.box.assignedResourceId)
            : undefined,
          record.box.assignedZoneId
            ? zoneNameById.get(record.box.assignedZoneId)
            : undefined,
        ),
      ),
    [activeBoxes, resourceNameById, zoneNameById],
  );
  const liveDataReady = boxes !== undefined && resourcesWithZones !== undefined;
  const storedCachedPayload = useMemo(() => {
    if (!userId || !moveId || typeof window === "undefined") {
      return null;
    }
    try {
      return parseMoveDayCache(
        window.localStorage.getItem(moveDayCacheKey(userId, moveId)),
        userId,
        moveId,
      );
    } catch {
      return null;
    }
  }, [userId, moveId]);
  const liveCachePayload = useMemo(() => {
    if (!userId || !moveId || !liveDataReady) {
      return null;
    }
    return createMoveDayCachePayload({
      userId,
      moveId,
      boxes: liveChecklistBoxes,
    });
  }, [liveChecklistBoxes, liveDataReady, userId, moveId]);
  const usingCachedBoxes = !liveDataReady && Boolean(storedCachedPayload);
  const displayedChecklistBoxes = useMemo(
    () =>
      usingCachedBoxes
        ? (storedCachedPayload?.boxes ?? [])
        : liveChecklistBoxes,
    [liveChecklistBoxes, storedCachedPayload, usingCachedBoxes],
  );
  const activeCrewFilter: CrewFilter =
    moveDayTask === "exceptions" ? "exceptions" : filter;
  const filteredBoxes = useMemo(() => {
    const normalizedLookup = lookup.trim().toLowerCase();
    return activeBoxes.filter((record) => {
      if (
        !matchesCrewFilter(
          record.box.status,
          record.box.assignmentWarnings ?? [],
          record.box.assignmentHardBlocks ?? [],
          activeCrewFilter,
        )
      ) {
        return false;
      }
      if (!normalizedLookup) {
        return true;
      }
      const haystack = [
        record.box.code,
        record.box.label,
        record.box.room,
        record.box.destinationRoom,
        record.box.status,
      ];
      return haystack.some((value) =>
        value?.toLowerCase().includes(normalizedLookup),
      );
    });
  }, [activeBoxes, activeCrewFilter, lookup]);
  const filteredCachedBoxes = useMemo(() => {
    const normalizedLookup = lookup.trim().toLowerCase();
    return displayedChecklistBoxes.filter((box) => {
      if (
        !matchesCrewFilter(
          box.status,
          box.assignmentWarnings,
          box.assignmentHardBlocks,
          activeCrewFilter,
        )
      ) {
        return false;
      }
      if (!normalizedLookup) {
        return true;
      }
      const haystack = [
        box.code,
        box.label,
        box.room,
        box.destinationRoom,
        box.status,
        box.resourceName,
        box.zoneName,
      ];
      return haystack.some((value) =>
        value?.toLowerCase().includes(normalizedLookup),
      );
    });
  }, [activeCrewFilter, displayedChecklistBoxes, lookup]);
  const crewFilterCounts = useMemo(() => {
    const counts: Record<CrewFilter, number> = {
      all: 0,
      ready: 0,
      staged: 0,
      loaded: 0,
      exceptions: 0,
    };

    for (const box of displayedChecklistBoxes) {
      for (const option of crewFilters) {
        if (
          matchesCrewFilter(
            box.status,
            box.assignmentWarnings,
            box.assignmentHardBlocks,
            option.key,
          )
        ) {
          counts[option.key] += 1;
        }
      }
    }

    return counts;
  }, [displayedChecklistBoxes]);

  const statusCounts = useMemo(() => {
    const counts = new Map<BoxStatus, number>();
    for (const status of progressStatuses) {
      counts.set(status, 0);
    }
    for (const box of displayedChecklistBoxes) {
      if (isBoxStatus(box.status)) {
        counts.set(box.status, (counts.get(box.status) ?? 0) + 1);
      }
    }
    return counts;
  }, [displayedChecklistBoxes]);
  const completedCount =
    (statusCounts.get("loaded") ?? 0) + (statusCounts.get("delivered") ?? 0);
  const exceptionCount =
    (statusCounts.get("missing") ?? 0) + (statusCounts.get("damaged") ?? 0);
  const progressPercent = displayedChecklistBoxes.length
    ? Math.round((completedCount / displayedChecklistBoxes.length) * 100)
    : 0;
  const cacheAgeLabel = storedCachedPayload
    ? moveDayCacheAgeLabel(storedCachedPayload.cachedAt)
    : undefined;
  const connectivityMessage = moveDayConnectivityMessage({
    online,
    usingCache: usingCachedBoxes,
    cacheAgeLabel,
  });

  useEffect(() => {
    if (!liveCachePayload) {
      return;
    }
    try {
      window.localStorage.setItem(
        moveDayCacheKey(liveCachePayload.userId, liveCachePayload.moveId),
        JSON.stringify(liveCachePayload),
      );
    } catch {
      // Move Day must keep working even if browser storage is unavailable.
    }
  }, [liveCachePayload]);

  async function setBoxStatus(
    record: BoxRecord,
    boxStatus: BoxStatus,
    itemStatus?: ItemStatus,
    moveDayNote?: string,
  ) {
    if (!householdId || !moveId) {
      return;
    }

    const noteForMutation = isExceptionStatus(boxStatus)
      ? moveDayNote?.trim() || record.box.moveDayNote || ""
      : "";
    const failedAction = {
      boxId: record.box._id,
      boxCode: record.box.code,
      boxStatus,
      itemStatus,
      moveDayNote: noteForMutation,
    };

    if (!online) {
      setLastFailedAction(failedAction);
      setMessage(
        moveDayMutationFailureMessage({
          boxCode: record.box.code,
          online: false,
        }),
      );
      return;
    }

    setUpdatingBoxId(record.box._id);
    setMessage(null);
    setLastFailedAction(null);
    try {
      await updateBox({
        householdId,
        moveId,
        boxId: record.box._id,
        status: boxStatus,
        moveDayNote: noteForMutation,
      });
      if (itemStatus) {
        await Promise.all(
          record.contents
            .filter((entry): entry is NonNullable<typeof entry> =>
              Boolean(entry),
            )
            .map((entry) =>
              updateItem({
                householdId,
                moveId,
                itemId: entry.item._id,
                status: itemStatus,
              }),
            ),
        );
      }
      setExceptionNotes((current) => ({
        ...current,
        [record.box._id]: noteForMutation,
      }));
      setMessage(`${record.box.code} marked ${boxStatus}.`);
    } catch {
      setLastFailedAction(failedAction);
      setMessage(
        moveDayMutationFailureMessage({
          boxCode: record.box.code,
          online,
        }),
      );
    } finally {
      setUpdatingBoxId(null);
    }
  }

  function retryLastAction() {
    if (!lastFailedAction) return;
    const record = activeBoxes.find(
      (entry) => entry.box._id === lastFailedAction.boxId,
    );
    if (!record) {
      setMessage(
        "Reconnect and refresh the checklist before retrying that update.",
      );
      return;
    }
    const latestNote =
      exceptionNotes[lastFailedAction.boxId] ?? lastFailedAction.moveDayNote;
    void setBoxStatus(
      record,
      lastFailedAction.boxStatus,
      lastFailedAction.itemStatus,
      latestNote,
    );
  }

  const loading = boxes === undefined || resourcesWithZones === undefined;
  const boxPage = usePagedRows(filteredBoxes, BOX_PAGE_SIZE);
  const cachedPage = usePagedRows(filteredCachedBoxes, BOX_PAGE_SIZE);

  // Each tab is its own list, so its pages start over.
  function switchTask(task: string) {
    resetUrlPage();
    setMoveDayTask(task);
  }

  function renderBoxPager({ page, total }: { page: number; total: number }) {
    if (total <= BOX_PAGE_SIZE) return null;
    return (
      <UrlPager
        className="mt-3"
        page={page}
        pageSize={BOX_PAGE_SIZE}
        total={total}
        label="Box pages"
        listId="move-day-boxes"
      />
    );
  }

  function renderLookupPanel({
    showFilters,
    description,
  }: {
    showFilters: boolean;
    description?: string;
  }) {
    return (
      <div className="sticky top-2 z-20 rounded-md border border-border bg-card/95 p-3 backdrop-blur supports-[backdrop-filter]:bg-card/80">
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
          <div className="min-w-0 space-y-3">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
              <div className="relative min-w-0">
                <Search
                  className="pointer-events-none absolute left-2 top-3 size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  ref={lookupInputRef}
                  className="h-11 pl-8 text-base sm:text-sm"
                  value={lookup}
                  onChange={(event) => setLookup(event.target.value)}
                  placeholder="Scan or type a box code, room, destination, or status"
                  aria-label="Move Day box lookup"
                  inputMode="search"
                  autoCapitalize="characters"
                />
              </div>
              <Button
                type="button"
                variant="outline"
                className="h-11"
                onClick={() => {
                  lookupInputRef.current?.focus();
                  lookupInputRef.current?.select();
                }}
              >
                <ScanLine aria-hidden="true" />
                Code
              </Button>
            </div>
            {description ? (
              <p className="text-xs text-muted-foreground">{description}</p>
            ) : null}
            {showFilters ? (
              <div className="space-y-2">
                <div className="flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
                  {crewFilters.map((option) => {
                    const active = filter === option.key;

                    return (
                      <Button
                        key={option.key}
                        type="button"
                        size="sm"
                        className="h-10 shrink-0 gap-2"
                        variant={active ? "default" : "outline"}
                        aria-pressed={active}
                        aria-label={`${option.label}: ${crewFilterCounts[option.key]} boxes`}
                        onClick={() => setFilter(option.key)}
                      >
                        <span>{option.label}</span>
                        <Badge
                          variant={active ? "secondary" : "outline"}
                          className="h-5 min-w-5 px-1"
                        >
                          {crewFilterCounts[option.key]}
                        </Badge>
                      </Button>
                    );
                  })}
                </div>
                <p className="text-xs leading-5 text-muted-foreground">
                  {crewFilterDescriptions[filter]}
                </p>
              </div>
            ) : null}
          </div>

          <div className="flex min-w-44 items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium">Safe view</p>
              <p className="text-xs text-muted-foreground">
                {safeView ? "Private details hidden" : "Contents visible"}
              </p>
            </div>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={safeView}
                onChange={(event) => setSafeView(event.target.checked)}
              />
              Safe
            </label>
          </div>
        </div>
      </div>
    );
  }

  function renderConnectivityBanner({ always = false } = {}) {
    if (always || !online || usingCachedBoxes || lastFailedAction) {
      return (
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-sm text-muted-foreground",
            (!online || usingCachedBoxes) &&
              "border-amber-500/50 bg-amber-500/10 text-foreground",
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            <CloudOff className="size-4 shrink-0" aria-hidden="true" />
            {connectivityMessage}
          </span>
          {lastFailedAction ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!online || updatingBoxId !== null}
              onClick={retryLastAction}
            >
              <RefreshCw aria-hidden="true" />
              Retry {lastFailedAction.boxCode}
            </Button>
          ) : null}
        </div>
      );
    }

    return null;
  }

  function renderStatusMessage() {
    return message ? (
      <p
        className="rounded-md border border-border p-3 text-sm text-muted-foreground"
        role="status"
        aria-live="polite"
      >
        {message}
      </p>
    ) : null;
  }

  function renderMetricGrid() {
    return (
      <div className="grid grid-cols-2 gap-2 text-center text-xs sm:grid-cols-3 lg:grid-cols-6">
        {progressStatuses.map((status) => (
          <MoveDayMetric
            key={status}
            label={statusLabel(status)}
            value={statusCounts.get(status) ?? 0}
          />
        ))}
      </div>
    );
  }

  function renderBoxList(emptyMessage: string) {
    if (loading && !usingCachedBoxes) {
      return (
        <div className="space-y-2">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-5/6" />
        </div>
      );
    }

    const shownPage = usingCachedBoxes ? cachedPage : boxPage;
    if (shownPage.pastEnd) {
      return (
        <PastEndNotice
          page={shownPage.page}
          last={shownPage.last}
          total={shownPage.total}
          listId="move-day-boxes"
        />
      );
    }

    if (usingCachedBoxes && filteredCachedBoxes.length) {
      return (
        <>
        <div
          id="move-day-boxes"
          role="list"
          aria-label="Cached move day boxes"
          className="grid scroll-mt-20 gap-3 xl:grid-cols-2"
        >
          {cachedPage.rows.map((box) => (
            <CachedMoveDayBoxCard key={box.id} box={box} />
          ))}
        </div>
        {renderBoxPager(cachedPage)}
        </>
      );
    }

    if (!usingCachedBoxes && filteredBoxes.length) {
      return (
        <>
        <div
          id="move-day-boxes"
          role="list"
          aria-label="Move day boxes"
          className="grid scroll-mt-20 gap-3 xl:grid-cols-2"
        >
          {boxPage.rows.map((record) => (
            <MoveDayBoxCard
              key={record.box._id}
              record={record}
              safeView={safeView}
              resourceName={
                record.box.assignedResourceId
                  ? resourceNameById.get(record.box.assignedResourceId)
                  : undefined
              }
              zoneName={
                record.box.assignedZoneId
                  ? zoneNameById.get(record.box.assignedZoneId)
                  : undefined
              }
              updating={updatingBoxId === record.box._id}
              online={online}
              exceptionNote={
                exceptionNotes[record.box._id] ?? record.box.moveDayNote ?? ""
              }
              noteOpen={
                activeNoteBoxId === record.box._id ||
                isExceptionStatus(record.box.status) ||
                Boolean(record.box.moveDayNote)
              }
              onSetExceptionNote={(note) =>
                setExceptionNotes((current) => ({
                  ...current,
                  [record.box._id]: note,
                }))
              }
              onOpenNote={() => setActiveNoteBoxId(record.box._id)}
              onSetStatus={(boxStatus, itemStatus, note) => {
                if (isExceptionStatus(boxStatus)) {
                  setActiveNoteBoxId(record.box._id);
                }
                void setBoxStatus(record, boxStatus, itemStatus, note);
              }}
              onSaveNote={(note) =>
                void setBoxStatus(record, record.box.status, undefined, note)
              }
            />
          ))}
        </div>
        {renderBoxPager(boxPage)}
        </>
      );
    }

    return (
      <div className="py-3 text-sm text-muted-foreground">
        {emptyMessage}
      </div>
    );
  }

  return (
    <Card id="move-day">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <ClipboardCheck
                className="size-4 text-primary"
                aria-hidden="true"
              />
              Move Day
            </CardTitle>
            <CardDescription>
              Mobile-first load crew checklist with safe fields, lookup, and
              real-time status updates.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge variant="secondary">
              {progressPercent}% loaded/delivered
            </Badge>
            {exceptionCount ? (
              <Badge variant="destructive">{exceptionCount} exceptions</Badge>
            ) : (
              <Badge variant="outline">no exceptions</Badge>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <Tabs
          value={moveDayTask}
          onValueChange={switchTask}
          className="gap-4"
        >
          <MoveWorkspaceTabList tabs={moveDayTabs} activeValue={moveDayTask} />

          <TabsContent value="checklist" className="space-y-4">
            {renderLookupPanel({ showFilters: true })}
            {renderConnectivityBanner()}
            {renderStatusMessage()}
            {renderBoxList("No boxes match this move-day filter.")}
          </TabsContent>

          <TabsContent value="exceptions" className="space-y-4">
            {renderLookupPanel({
              showFilters: false,
              description:
                "Shows missing, damaged, warning, and hard-blocked boxes only.",
            })}
            {renderConnectivityBanner()}
            {renderStatusMessage()}
            {renderBoxList("No move-day exceptions match this lookup.")}
          </TabsContent>

          <TabsContent value="progress" className="space-y-4">
            <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_260px]">
              <div className="rounded-md border border-border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold">Status progress</h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Crew movement by box status without the scan checklist in
                      the way.
                    </p>
                  </div>
                  <Badge variant="secondary">
                    {displayedChecklistBoxes.length} boxes
                  </Badge>
                </div>
                <div className="mt-4">{renderMetricGrid()}</div>
              </div>
              <div className="rounded-md border border-border p-4">
                <p className="text-sm font-medium">Loaded or delivered</p>
                <p className="mt-2 font-mono text-3xl font-semibold">
                  {progressPercent}%
                </p>
                <p className="mt-2 text-sm text-muted-foreground">
                  {completedCount} of {displayedChecklistBoxes.length} boxes are
                  loaded or delivered.
                </p>
                <p className="mt-3 text-sm text-muted-foreground">
                  {exceptionCount
                    ? `${exceptionCount} boxes are currently missing or damaged.`
                    : "No missing or damaged boxes are currently flagged."}
                </p>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="offline" className="space-y-4">
            {renderConnectivityBanner({ always: true })}
            <div className="grid gap-3 lg:grid-cols-2">
              <div className="rounded-md border border-border p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold">
                      Offline and crew safety
                    </h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Safe mode hides values, serials, private notes, and photo
                      details while helpers are handling boxes.
                    </p>
                  </div>
                  <label className="flex pointer-coarse:min-h-11 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={safeView}
                      onChange={(event) => setSafeView(event.target.checked)}
                    />
                    Safe
                  </label>
                </div>
              </div>
              <div className="rounded-md border border-border p-4">
                <h3 className="text-base font-semibold">Cached checklist</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  {cacheAgeLabel
                    ? `Last saved ${cacheAgeLabel}.`
                    : "A cached checklist will appear here after this move loads once in the browser."}
                </p>
                <p className="mt-3 text-sm text-muted-foreground">
                  Reconnect before changing status; cached cards are read-only.
                </p>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}

function MoveDayBoxCard({
  record,
  safeView,
  resourceName,
  zoneName,
  updating,
  online,
  exceptionNote,
  noteOpen,
  onSetExceptionNote,
  onOpenNote,
  onSetStatus,
  onSaveNote,
}: {
  record: BoxRecord;
  safeView: boolean;
  resourceName?: string;
  zoneName?: string;
  updating: boolean;
  online: boolean;
  exceptionNote: string;
  noteOpen: boolean;
  onSetExceptionNote: (note: string) => void;
  onOpenNote: () => void;
  onSetStatus: (
    boxStatus: BoxStatus,
    itemStatus?: ItemStatus,
    moveDayNote?: string,
  ) => void;
  onSaveNote: (moveDayNote: string) => void;
}) {
  const { box, contents, itemCount } = record;
  const hasException = box.status === "missing" || box.status === "damaged";
  const hasWarnings =
    (box.assignmentWarnings?.length ?? 0) > 0 ||
    (box.assignmentHardBlocks?.length ?? 0) > 0;
  const primaryAction = primaryStatusActionFor(box.status);
  const exceptionActions = statusActions.filter((action) =>
    isExceptionStatus(action.boxStatus),
  );
  const correctionActions = statusActions.filter(
    (action) =>
      action.boxStatus !== box.status &&
      action.boxStatus !== primaryAction?.boxStatus &&
      !isExceptionStatus(action.boxStatus),
  );

  return (
    <div
      role="listitem"
      aria-label={`Move day box ${box.code}`}
      className={cn(
        "rounded-md border border-border p-3",
        hasException && "border-destructive/50 bg-destructive/5",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <PackageCheck className="size-4 text-primary" aria-hidden="true" />
            <p className="font-medium">{box.code}</p>
            <Badge variant={hasException ? "destructive" : "outline"}>
              {box.status}
            </Badge>
            {hasWarnings ? (
              <AlertTriangle
                className="size-4 text-destructive"
                aria-hidden="true"
              />
            ) : null}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {box.label ?? box.room ?? "Unlabeled box"}
          </p>
        </div>
        <Badge variant="secondary">{itemCount} items</Badge>
      </div>

      <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
        <MoveDayField label="From" value={box.room ?? "unset"} />
        <MoveDayField label="To" value={box.destinationRoom ?? "unset"} />
        <MoveDayField
          label="Load"
          value={
            [resourceName, zoneName].filter(Boolean).join(" / ") || "unset"
          }
        />
      </div>

      <div className="mt-3 flex flex-wrap gap-1">
        {box.assignmentWarnings?.map((warning) => (
          <Badge key={warning} variant="secondary">
            {warning}
          </Badge>
        ))}
        {box.assignmentHardBlocks?.map((block) => (
          <Badge key={block} variant="destructive">
            {block}
          </Badge>
        ))}
        {box.assignmentLocked ? <Badge variant="outline">locked</Badge> : null}
      </div>

      {!safeView && contents.length ? (
        <div className="mt-3 border-t border-border">
          {contents.slice(0, 6).map((entry) =>
            entry ? (
              <div
                key={entry.membership._id}
                className="flex items-center justify-between gap-3 border-b border-border px-3 py-2 text-sm last:border-b-0"
              >
                <span className="min-w-0 truncate">{entry.item.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  x{entry.membership.quantity}
                </span>
              </div>
            ) : null,
          )}
          {contents.length > 6 ? (
            <div className="px-3 py-2 text-xs text-muted-foreground">
              {contents.length - 6} more contents hidden.
            </div>
          ) : null}
        </div>
      ) : null}

      {noteOpen ? (
        <div className="mt-3 rounded-md bg-muted/40 p-3">
          <div className="mb-2 flex items-center gap-2 text-sm font-medium">
            <StickyNote className="size-4 text-primary" aria-hidden="true" />
            Exception note
          </div>
          <Textarea
            value={exceptionNote}
            disabled={updating}
            onChange={(event) => onSetExceptionNote(event.target.value)}
            placeholder="Damage, missing item context, customer instruction, or mover note"
            aria-label={`Exception note for ${box.code}`}
          />
          <div className="mt-2 flex justify-end">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={updating || !online || !hasException}
              onClick={() => onSaveNote(exceptionNote)}
            >
              Save note
            </Button>
          </div>
        </div>
      ) : null}

      <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(13rem,0.6fr)]">
        {primaryAction ? (
          <MoveDayStatusButton
            action={primaryAction}
            disabled={updating || box.status === primaryAction.boxStatus}
            labelPrefix="Next"
            onClick={() =>
              onSetStatus(
                primaryAction.boxStatus,
                primaryAction.itemStatus,
                exceptionNote,
              )
            }
          />
        ) : (
          <div className="flex h-11 items-center rounded-md border border-border px-3 text-sm text-muted-foreground">
            No next status
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          {exceptionActions.map((action) => (
            <MoveDayStatusButton
              key={action.boxStatus}
              action={action}
              disabled={updating || box.status === action.boxStatus}
              onClick={() => {
                onOpenNote();
                onSetStatus(action.boxStatus, action.itemStatus, exceptionNote);
              }}
            />
          ))}
        </div>
      </div>

      {correctionActions.length ? (
        <details className="mt-2 border-t border-border">
          <summary className="cursor-pointer text-sm font-medium">
            Other statuses
          </summary>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {correctionActions.map((action) => (
              <MoveDayStatusButton
                key={action.boxStatus}
                action={action}
                compact
                disabled={updating || box.status === action.boxStatus}
                onClick={() =>
                  onSetStatus(
                    action.boxStatus,
                    action.itemStatus,
                    exceptionNote,
                  )
                }
              />
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

function CachedMoveDayBoxCard({ box }: { box: MoveDayCachedBox }) {
  const hasException = box.status === "missing" || box.status === "damaged";
  const hasWarnings =
    box.assignmentWarnings.length > 0 || box.assignmentHardBlocks.length > 0;

  return (
    <div
      role="listitem"
      aria-label={`Cached move day box ${box.code}`}
      className={cn(
        "rounded-md bg-muted/40 p-3",
        hasException && "border-destructive/50 bg-destructive/5",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <PackageCheck className="size-4 text-primary" aria-hidden="true" />
            <p className="font-medium">{box.code}</p>
            <Badge variant={hasException ? "destructive" : "outline"}>
              {box.status}
            </Badge>
            {hasWarnings ? (
              <AlertTriangle
                className="size-4 text-destructive"
                aria-hidden="true"
              />
            ) : null}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {box.label ?? box.room ?? "Unlabeled box"}
          </p>
        </div>
        <Badge variant="secondary">{box.itemCount} items</Badge>
      </div>

      <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
        <MoveDayField label="From" value={box.room ?? "unset"} />
        <MoveDayField label="To" value={box.destinationRoom ?? "unset"} />
        <MoveDayField
          label="Load"
          value={
            [box.resourceName, box.zoneName].filter(Boolean).join(" / ") ||
            "unset"
          }
        />
      </div>

      {box.moveDayNote ? (
        <p className="mt-3 rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">
          {box.moveDayNote}
        </p>
      ) : null}

      <div className="mt-3 rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">
        Cached checklist only. Reconnect before changing status.
      </div>
    </div>
  );
}

function MoveDayStatusButton({
  action,
  compact = false,
  disabled,
  labelPrefix,
  onClick,
}: {
  action: StatusAction;
  compact?: boolean;
  disabled: boolean;
  labelPrefix?: string;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      size="sm"
      aria-label={labelPrefix ? `${labelPrefix} ${action.label}` : action.label}
      className={cn("h-11 justify-start", compact && "h-9")}
      variant={action.variant ?? "default"}
      disabled={disabled}
      onClick={onClick}
    >
      {statusActionIcon(action.boxStatus)}
      {labelPrefix ? (
        <span className="grid min-w-0 text-left leading-tight">
          <span className="text-xs font-normal text-current/70">
            {labelPrefix}
          </span>
          <span className="truncate">{action.label}</span>
        </span>
      ) : (
        action.label
      )}
    </Button>
  );
}

function MoveDayField({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 truncate font-medium">{value}</p>
    </div>
  );
}

function MoveDayMetric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border border-border p-2">
      <div className="font-mono text-lg font-semibold">{value}</div>
      <div className="mt-0.5 text-muted-foreground">{label}</div>
    </div>
  );
}

function toMoveDayCachedBox(
  record: BoxRecord,
  resourceName?: string,
  zoneName?: string,
): MoveDayCachedBox {
  return {
    id: record.box._id,
    code: record.box.code,
    label: record.box.label,
    room: record.box.room,
    destinationRoom: record.box.destinationRoom,
    status: record.box.status,
    itemCount: record.itemCount,
    resourceName,
    zoneName,
    assignmentWarnings: record.box.assignmentWarnings ?? [],
    assignmentHardBlocks: record.box.assignmentHardBlocks ?? [],
    assignmentLocked: record.box.assignmentLocked ?? false,
    moveDayNote: record.box.moveDayNote,
  };
}

function isBoxStatus(status: string): status is BoxStatus {
  return progressStatuses.includes(status as BoxStatus);
}

function isExceptionStatus(status: BoxStatus) {
  return status === "missing" || status === "damaged";
}

function primaryStatusActionFor(status: BoxStatus) {
  switch (status) {
    case "open":
    case "packing":
      return statusActions.find((action) => action.boxStatus === "sealed");
    case "sealed":
      return statusActions.find((action) => action.boxStatus === "staged");
    case "staged":
      return statusActions.find((action) => action.boxStatus === "loaded");
    case "loaded":
      return statusActions.find((action) => action.boxStatus === "delivered");
    default:
      return undefined;
  }
}

function statusActionIcon(status: BoxStatus) {
  if (status === "loaded") {
    return <Truck aria-hidden="true" />;
  }

  if (status === "delivered") {
    return <CheckCircle2 aria-hidden="true" />;
  }

  if (isExceptionStatus(status)) {
    return <AlertTriangle aria-hidden="true" />;
  }

  return <ScanLine aria-hidden="true" />;
}

function statusLabel(status: BoxStatus) {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function matchesCrewFilter(
  status: string,
  assignmentWarnings: string[],
  assignmentHardBlocks: string[],
  filter: CrewFilter,
) {
  switch (filter) {
    case "all":
      return true;
    case "ready":
      return ["sealed", "staged"].includes(status);
    case "staged":
      return status === "staged";
    case "loaded":
      return ["loaded", "delivered"].includes(status);
    case "exceptions":
      return (
        ["missing", "damaged"].includes(status) ||
        Boolean(assignmentWarnings.length || assignmentHardBlocks.length)
      );
  }
}

function subscribeOnlineStatus(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

function readOnlineStatus() {
  return navigator.onLine;
}

function readServerOnlineStatus() {
  return true;
}
