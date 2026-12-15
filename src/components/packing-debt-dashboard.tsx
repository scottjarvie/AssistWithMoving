"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ClipboardList,
  ImagePlus,
  PackageOpen,
} from "lucide-react";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { moveWorkspaceAnchorPath } from "@/lib/move-links";
import { cn } from "@/lib/utils";

type PackingDebtDashboardProps = {
  householdId: Id<"households"> | null;
  moveId: Id<"moves"> | null;
};

// Semantic status inks from globals.css (--status-*): one class per severity,
// no raw palette or light/dark pairs. Text reads at >= 4.5:1 in both themes.
const severityClasses = {
  ok: "border-status-ok/40 bg-status-ok/10 text-status-ok",
  info: "border-status-info/40 bg-status-info/10 text-status-info",
  warning: "border-status-warn/45 bg-status-warn/10 text-status-warn",
  critical: "border-status-critical/45 bg-status-critical/10 text-status-critical",
};

type ReadinessTask = "actions" | "areas" | "shortcuts";

const readinessTasks: Array<{
  value: ReadinessTask;
  label: string;
  description: string;
}> = [
  {
    value: "actions",
    label: "Actions",
    description:
      "Start with the highest-impact readiness signals before move day.",
  },
  {
    value: "areas",
    label: "Areas",
    description:
      "Group unfinished work by the part of the move that owns the cleanup.",
  },
  {
    value: "shortcuts",
    label: "Shortcuts",
    description:
      "Jump to the source workspace and fix the data that creates readiness debt.",
  },
];

const readinessShortcutLinks = [
  { label: "Inventory", anchor: "#inventory" },
  { label: "Load planner", anchor: "#load-plan" },
  { label: "Photos", anchor: "#photos" },
  { label: "AI review", anchor: "#ai-review-queue" },
] as const;

function formatReadinessTaskCount(task: ReadinessTask, count: number) {
  if (task === "areas") {
    return `${count} ${count === 1 ? "group" : "groups"}`;
  }
  if (task === "shortcuts") {
    return `${count} ${count === 1 ? "link" : "links"}`;
  }
  return `${count} ${count === 1 ? "signal" : "signals"}`;
}

export function PackingDebtDashboard({
  householdId,
  moveId,
}: PackingDebtDashboardProps) {
  const [activeTask, setActiveTask] = useState<ReadinessTask>("actions");
  const summary = useQuery(
    api.packingDebt.summaryForMove,
    householdId && moveId ? { householdId, moveId } : "skip",
  );
  const readinessTaskCounts: Record<ReadinessTask, number> = {
    actions:
      summary?.topActions.reduce((total, metric) => total + metric.count, 0) ??
      0,
    areas: 3,
    shortcuts: readinessShortcutLinks.length,
  };
  const activeReadinessTask =
    readinessTasks.find((task) => task.value === activeTask) ??
    readinessTasks[0];

  return (
    <Card id="packing-debt" className="min-w-0">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <ClipboardList
                className="size-4 text-primary"
                aria-hidden="true"
              />
              Packing debt
            </CardTitle>
            <CardDescription>
              Unfinished decisions across inventory, photos, boxes, AI review,
              and Move Day.
            </CardDescription>
          </div>
          {summary ? (
            <Badge
              variant={summary.counts.openMetricCount ? "secondary" : "outline"}
              className="tabular-nums"
            >
              {summary.counts.openMetricCount
                ? `${summary.counts.totalOpenSignals} open signals`
                : "clear"}
            </Badge>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {summary === undefined ? (
          <LoadingState />
        ) : summary.counts.openMetricCount === 0 ? (
          <div className="flex items-start gap-3 rounded-md border border-status-ok/40 bg-status-ok/10 p-4 text-sm">
            <CheckCircle2
              className="mt-0.5 size-4 text-status-ok"
              aria-hidden="true"
            />
            <div>
              <div className="font-medium text-foreground">
                No packing debt detected.
              </div>
              <p className="mt-1 text-muted-foreground">
                Current move records have reviewed items, assigned boxes, photo
                evidence, and no pending AI review.
              </p>
            </div>
          </div>
        ) : (
          <Tabs
            value={activeTask}
            onValueChange={(value) => setActiveTask(value as ReadinessTask)}
            className="gap-4"
          >
            <div className="overflow-x-auto pb-1 [scroll-padding-inline:12px]">
              <TabsList
                className="h-auto min-h-[50px] min-w-max"
                aria-label="Readiness review tasks"
              >
                {readinessTasks.map((task) => {
                  const count = readinessTaskCounts[task.value];
                  return (
                    <TabsTrigger
                      key={task.value}
                      value={task.value}
                      className="min-h-11 gap-2 px-3 focus-visible:-outline-offset-3"
                      onFocus={(event) =>
                        event.currentTarget.scrollIntoView?.({
                          block: "nearest",
                          inline: "nearest",
                        })
                      }
                      aria-label={`${task.label}: ${formatReadinessTaskCount(task.value, count)}`}
                    >
                      {task.label}
                      <Badge
                        variant={
                          activeTask === task.value ? "secondary" : "outline"
                        }
                        className="h-5 min-w-5 px-1 tabular-nums"
                      >
                        {count}
                      </Badge>
                    </TabsTrigger>
                  );
                })}
              </TabsList>
            </div>
            <p className="text-sm text-muted-foreground">
              {activeReadinessTask.description}
            </p>

            <TabsContent value="actions" className="min-w-0">
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
                {summary.topActions.map((metric) => (
                  <Link
                    key={metric.key}
                    href={moveWorkspaceAnchorPath(moveId, metric.anchor)}
                    className={cn(
                      "flex min-h-24 min-w-0 flex-col justify-between rounded-md border p-3 transition-colors hover:bg-muted/70 focus-visible:-outline-offset-2",
                      severityClasses[metric.severity],
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 break-words text-sm font-medium text-foreground">
                        {metric.label}
                      </span>
                      <span className="shrink-0 text-3xl font-bold leading-none tabular-nums">
                        {metric.count}
                      </span>
                    </div>
                    <div className="mt-2 flex items-end justify-between gap-2">
                      <p className="min-w-0 line-clamp-2 text-xs text-muted-foreground">
                        {metric.help}
                      </p>
                      <ArrowUpRight
                        className="size-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    </div>
                  </Link>
                ))}
              </div>
            </TabsContent>

            <TabsContent value="areas">
              <div className="grid gap-2 lg:grid-cols-3">
                <SignalGroup
                  title="Inventory"
                  icon={PackageOpen}
                  metrics={summary.metrics.filter((metric) =>
                    [
                      "needsReview",
                      "undecidedDisposition",
                      "unboxedItems",
                    ].includes(metric.key),
                  )}
                  moveId={moveId}
                />
                <SignalGroup
                  title="Evidence"
                  icon={ImagePlus}
                  metrics={summary.metrics.filter((metric) =>
                    [
                      "highValueWithoutPhotos",
                      "photosNeedingReview",
                      "pendingAiSuggestions",
                    ].includes(metric.key),
                  )}
                  moveId={moveId}
                />
                <SignalGroup
                  title="Load readiness"
                  icon={AlertTriangle}
                  metrics={summary.metrics.filter((metric) =>
                    [
                      "boxesMissingDestination",
                      "boxesUnassigned",
                      "boxesNotLoaded",
                      "boxWarnings",
                    ].includes(metric.key),
                  )}
                  moveId={moveId}
                />
              </div>
            </TabsContent>

            <TabsContent value="shortcuts" className="min-w-0">
              <div className="rounded-md border border-border p-3">
                <p className="text-sm font-medium">Go fix readiness inputs</p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  Packing debt drops when inventory decisions, load assignments,
                  photos, and AI review are completed.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {readinessShortcutLinks.map((shortcut) => (
                    <Button
                      key={shortcut.anchor}
                      asChild
                      size="touch"
                      variant="outline"
                    >
                      <Link
                        href={moveWorkspaceAnchorPath(moveId, shortcut.anchor)}
                      >
                        {shortcut.label}
                      </Link>
                    </Button>
                  ))}
                </div>
              </div>
            </TabsContent>
          </Tabs>
        )}
      </CardContent>
    </Card>
  );
}

function LoadingState() {
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
        {Array.from({ length: 5 }).map((_, index) => (
          <Skeleton key={index} className="h-24 rounded-md" />
        ))}
      </div>
      <Skeleton className="h-28 rounded-md" />
    </div>
  );
}

function SignalGroup({
  title,
  icon: Icon,
  metrics,
  moveId,
}: {
  title: string;
  icon: typeof AlertTriangle;
  metrics: Array<{
    key: string;
    label: string;
    count: number;
    severity: keyof typeof severityClasses;
    anchor: string;
  }>;
  moveId: Id<"moves"> | null;
}) {
  return (
    <div className="rounded-md border border-border p-3">
      <div className="mb-2 flex items-center gap-2 text-sm font-medium">
        <Icon className="size-4 text-primary" aria-hidden="true" />
        {title}
      </div>
      <div className="space-y-1.5">
        {metrics.map((metric) => (
          <Link
            key={metric.key}
            href={moveWorkspaceAnchorPath(moveId, metric.anchor)}
            className="flex min-h-11 items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted focus-visible:-outline-offset-2"
          >
            <span className="min-w-0 leading-snug text-muted-foreground">
              {metric.label}
            </span>
            <Badge
              variant={metric.count ? "secondary" : "outline"}
              className={cn(
                "shrink-0 tabular-nums",
                metric.count ? severityClasses[metric.severity] : "",
              )}
            >
              {metric.count}
            </Badge>
          </Link>
        ))}
      </div>
    </div>
  );
}
