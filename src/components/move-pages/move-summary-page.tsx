"use client";

// The move detail landing (MOVE-307/308/309/310): a results-first summary of
// what's actually configured — route, distance, dates, transportation, and
// household size — instead of a stack of empty Configure forms. Each fact has a
// gear that jumps to its Configure sub-tab. Configure stays one click away in
// the operations nav.

import type { ComponentType } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import {
  PackageOpen,
  ListChecks,
  CircleHelp,
  Inbox,
  ChevronRight,
  CalendarClock,
  ChevronDown,
  Gauge,
  HeartPulse,
  Route,
  Settings2,
  Truck,
  Users,
} from "lucide-react";

import { api } from "../../../convex/_generated/api";
import { SectionHeader } from "@/components/ledger/section-header";
import { FirstMoveJourney } from "@/components/first-move-journey";
import { MoveManifestPanel } from "@/components/packing-manifest/move-manifest-panel";
import { MoveOperationsNav } from "@/components/move-operations-nav";
import { MoveWorkspaceHeader } from "@/components/move-workspace-header";
import { useMoveWorkspace } from "@/components/move-workspace-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import { moveWorkspacePath } from "@/lib/move-links";
import { describeMoveWhen, formatMoveDay } from "@/lib/move-timing";

// One agreed vocabulary for a move's lifecycle stage (MOVE-299): Planning →
// Active → Completed, each with a hover explanation. "Archived" is here only so
// an archived move opened by deep link still reads sensibly.
const STAGE_META: Record<string, { label: string; hint: string }> = {
  planning: {
    label: "Planning",
    hint: "Setting up the move's details, spaces, and transport — getting ready to pack.",
  },
  active: {
    label: "Active",
    hint: "Packing — adding units, items, and photos. Where most of the move happens.",
  },
  completed: {
    label: "Completed",
    hint: "The move is finished.",
  },
  archived: {
    label: "Archived",
    hint: "Kept out of the active moves list.",
  },
};

function FactRow({
  icon: Icon,
  label,
  value,
  configHref,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  value: string;
  configHref: string;
}) {
  return (
    <div className="flex min-h-14 items-center gap-3 border-b border-border py-1">
      <Icon className="size-5 shrink-0 text-primary" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-sm font-medium wrap-anywhere">{value}</div>
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button asChild size="icon-touch" variant="ghost">
            <Link href={configHref} aria-label={`Configure ${label}`}>
              <Settings2 className="size-4" aria-hidden="true" />
            </Link>
          </Button>
        </TooltipTrigger>
        <TooltipContent>Configure {label.toLowerCase()}</TooltipContent>
      </Tooltip>
    </div>
  );
}

export function MoveSummaryPage() {
  const { householdId, moveId, selectedMove } = useMoveWorkspace();

  const args = householdId && moveId ? { householdId, moveId } : "skip";
  const boxes = useQuery(api.boxes.listForMove, args);
  const items = useQuery(api.items.listForMove, args);
  const questions = useQuery(api.moveQuestions.summaryForMove, args);
  const queue = useQuery(api.queue.counts, args);
  const user = useQuery(api.users.current);
  const loaded = boxes?.filter(
    ({ box }) => box.status === "loaded" || box.status === "delivered",
  ).length;
  const transport = useQuery(
    api.transportResources.listForMove,
    householdId && moveId ? { householdId, moveId } : "skip",
  );
  const memberCount = useQuery(
    api.moves.householdMemberCount,
    householdId && moveId ? { householdId, moveId } : "skip",
  );

  const configBase = moveId ? `/app/moves/${moveId}/configure` : "#";

  const routeValue =
    [selectedMove?.origin, selectedMove?.destination]
      .filter(Boolean)
      .join(" → ") || undefined;

  const distanceValue =
    selectedMove?.distanceMiles != null
      ? `${selectedMove.distanceMiles} mi`
      : undefined;

  const startDate = formatMoveDay(selectedMove?.dateStart);
  const endDate = formatMoveDay(selectedMove?.dateEnd);
  const datesValue =
    startDate && endDate ? `${startDate} → ${endDate}` : (startDate ?? endDate);

  const activeTransport = (transport ?? []).filter(
    (resource) => !resource.archivedAt,
  );
  const visibleTransportNames = activeTransport
    .slice(0, 3)
    .map((resource) => resource.name);
  const transportValue = activeTransport.length
    ? `${activeTransport.length} ${
        activeTransport.length === 1 ? "method" : "methods"
      } · ${visibleTransportNames.join(", ")}${
        activeTransport.length > visibleTransportNames.length
          ? ` + ${activeTransport.length - visibleTransportNames.length} more`
          : ""
      }`
    : undefined;

  // Only surface household size once it's been set up beyond the lone default
  // member (MOVE-310).
  const householdValue =
    typeof memberCount === "number" && memberCount > 1
      ? `${memberCount} members`
      : undefined;

  const facts: Array<{
    icon: ComponentType<{ className?: string }>;
    label: string;
    value: string;
    hash: string;
  }> = [];
  if (routeValue)
    facts.push({
      icon: Route,
      label: "Route",
      value: routeValue,
      hash: "#start",
    });
  if (distanceValue)
    facts.push({
      icon: Gauge,
      label: "Distance",
      value: distanceValue,
      hash: "#details",
    });
  if (datesValue)
    facts.push({
      icon: CalendarClock,
      label: "Dates",
      value: datesValue,
      hash: "#details",
    });
  if (transportValue)
    facts.push({
      icon: Truck,
      label: "Transportation",
      value: transportValue,
      hash: "#transport",
    });
  if (householdValue)
    facts.push({
      icon: Users,
      label: "Household",
      value: householdValue,
      hash: "#household",
    });

  const stage = selectedMove
    ? (STAGE_META[selectedMove.status] ?? {
        label: selectedMove.status,
        hint: "",
      })
    : null;

  const when = describeMoveWhen(selectedMove?.dateStart, selectedMove?.dateEnd);
  const whenHeadline = !when
    ? undefined
    : when.phase === "underWay"
      ? `Under way until ${when.day}`
      : when.phase === "past"
        ? `Moved ${when.day}`
        : `Moving ${when.day}`;

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <MoveWorkspaceHeader
        title={selectedMove?.title ?? "Move"}
        description="Where this move stands. Open Configure to change anything."
      />

      <MoveOperationsNav />

      {/* The answer first: stage and when, in plain words (MOVE wakeup). */}
      {stage ? (
        <section
          aria-label="Where this move stands"
          className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-primary/8 px-4 py-3"
        >
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">Stage</span>
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge variant="secondary" className="cursor-help">
                  {stage.label}
                </Badge>
              </TooltipTrigger>
              {stage.hint ? (
                <TooltipContent>{stage.hint}</TooltipContent>
              ) : null}
            </Tooltip>
          </div>
          <p className="min-w-0 text-base font-semibold text-foreground">
            {whenHeadline ? (
              <>
                {whenHeadline}
                {when?.relative ? (
                  <span className="font-normal text-muted-foreground">
                    {" "}
                    · {when.relative}
                  </span>
                ) : null}
              </>
            ) : (
              <span className="font-normal text-muted-foreground">
                No move date yet
              </span>
            )}
          </p>
        </section>
      ) : null}

      {householdId && moveId ? (
        <MoveManifestPanel
          householdId={householdId}
          moveId={moveId}
          boxes={boxes}
          headingId="move-manifest"
        />
      ) : null}

      {moveId && (
        <nav aria-label="Move totals" className="divide-y border-y">
          {[
            {
              label: "Boxes",
              icon: PackageOpen,
              href: moveWorkspacePath(moveId, "load-plan"),
              value: boxes && `${boxes.length} · ${loaded} loaded`,
            },
            {
              label: "Items",
              icon: ListChecks,
              href: `/app/items/${moveId}`,
              value: items?.filter((item) => item.status !== "archived").length,
            },
            {
              label: "Questions",
              icon: CircleHelp,
              href: moveWorkspacePath(moveId, "overview"),
              value:
                questions &&
                `${questions.counts.openPrompts} · ${questions.counts.critical} critical`,
            },
            {
              label: "Queue",
              icon: Inbox,
              href:
                moveWorkspacePath(moveId, "queue") +
                (user ? `?owner=${user._id}&state=everything` : ""),
              value:
                queue &&
                `${queue.waitingForAi} waiting · ${queue.working} working`,
            },
          ].map(({ label, icon: Icon, href, value }) => (
            <Link
              key={label}
              href={href}
              className="flex min-h-12 items-center gap-2 py-2 text-sm hover:bg-muted"
            >
              <Icon
                aria-hidden="true"
                className="size-4 shrink-0 text-primary"
              />
              <span className="font-medium">{label}</span>
              <span className="ml-auto text-right tabular-nums">
                {value ?? <Skeleton className="h-4 w-16" />}
              </span>
              <ChevronRight
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
            </Link>
          ))}
        </nav>
      )}
      {transport === undefined || !boxes || memberCount === undefined ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Skeleton className="h-16 rounded-md" />
          <Skeleton className="h-16 rounded-md" />
        </div>
      ) : facts.length ? (
        <section aria-labelledby="move-facts">
          <SectionHeader
            id="move-facts"
            title="The move so far"
            glyph={<Truck />}
            action={{ href: configBase, label: "Configure" }}
          />
          <div className="grid sm:grid-cols-2 sm:gap-x-8">
            {facts.map((fact) => (
              <FactRow
                key={fact.label}
                icon={fact.icon}
                label={fact.label}
                value={fact.value}
                configHref={`${configBase}${fact.hash}`}
              />
            ))}
          </div>
        </section>
      ) : selectedMove && !boxes.length ? (
        <div className="text-sm leading-6 text-muted-foreground">
          <p className="font-medium text-foreground">
            Let&apos;s set up this move.
          </p>
          <p className="mt-1">
            Add the route, dates, distance, transportation, and who&apos;s
            helping — then this page shows it all at a glance.
          </p>
          <Button asChild size="touch" className="mt-3">
            <Link href={configBase}>
              <Settings2 className="size-4" aria-hidden="true" />
              Configure the move
            </Link>
          </Button>
        </div>
      ) : null}

      {moveId ? (
        <section aria-labelledby="move-health">
          <SectionHeader
            id="move-health"
            title="Move health"
            glyph={<HeartPulse />}
            action={{
              href: moveWorkspacePath(moveId, "overview"),
              label: "Questions",
            }}
            sub={
              questions ? (
                (questions.topPrompts[0]?.question ?? "No open questions.")
              ) : (
                <Skeleton className="h-5 w-40" />
              )
            }
          />
        </section>
      ) : null}

      {/* The first-move guide stays one tap away; it opens by itself only
          while the move has nothing set up yet. */}
      {moveId &&
      selectedMove &&
      transport &&
      boxes &&
      memberCount !== undefined ? (
        <details
          className="group border-t border-border"
          open={facts.length === 0 && !boxes.length}
        >
          <summary
            data-marker="own"
            className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 py-2 text-sm font-medium [&::-webkit-details-marker]:hidden"
          >
            Getting started: three small steps
            <ChevronDown
              className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
              aria-hidden="true"
            />
          </summary>
          <div className="pb-3">
            <FirstMoveJourney moveId={moveId} hasRoute={Boolean(routeValue)} />
          </div>
        </details>
      ) : null}
    </div>
  );
}
