"use client";

import { ManifestTools, useManifest } from "./manifest-tools";
import { RecordRow } from "./record-row";
import { useState } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import {
  AlertTriangle,
  CircleHelp,
  ListChecks,
  ShieldQuestion,
} from "lucide-react";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { moveWorkspaceAnchorPath } from "@/lib/move-links";
import { cn } from "@/lib/utils";

type MoveQuestionsPanelProps = {
  householdId: Id<"households"> | null;
  moveId: Id<"moves"> | null;
};

type MoveQuestionSeverity = "critical" | "warning" | "info";
type MoveQuestionCategory =
  | "setup"
  | "pcs"
  | "resources"
  | "inventory"
  | "evidence"
  | "load"
  | "packets";

type MoveQuestionPrompt = {
  key: string;
  category: MoveQuestionCategory;
  severity: MoveQuestionSeverity;
  title: string;
  question: string;
  detail: string;
  count: number;
  anchor: string;
  actionLabel: string;
};

type MoveQuestionsSummary = {
  prompts: MoveQuestionPrompt[];
  topPrompts: MoveQuestionPrompt[];
  counts: {
    totalPrompts: number;
    openPrompts: number;
    critical: number;
    warning: number;
    info: number;
    totalOpenItems: number;
  };
  categories: Partial<Record<MoveQuestionCategory, number>>;
};

const severityClasses: Record<MoveQuestionSeverity, string> = {
  critical: "border-destructive/40 bg-destructive/10 text-status-critical",
  warning: "border-amber-500/35 bg-amber-500/10 text-status-warn",
  info: "border-sky-500/30 bg-sky-500/5 text-status-info",
};

const categoryLabels: Record<MoveQuestionCategory, string> = {
  setup: "Setup",
  pcs: "PCS",
  resources: "Resources",
  inventory: "Inventory",
  evidence: "Evidence",
  load: "Load",
  packets: "Packets",
};

type QuestionTask = "priority" | "areas" | "shortcuts";

const questionTasks: Array<{
  value: QuestionTask;
  label: string;
  description: string;
}> = [
  {
    value: "priority",
    label: "Priority",
    description:
      "Review the highest-risk missing details before they block planning or packets.",
  },
  {
    value: "areas",
    label: "Areas",
    description:
      "See which workspace areas are creating the most open questions.",
  },
  {
    value: "shortcuts",
    label: "Shortcuts",
    description:
      "Jump to the source records that need cleanup, then return here to verify the count drops.",
  },
];

const questionShortcutLinks = [
  { label: "Resources", anchor: "#transport-resources" },
  { label: "Inventory", anchor: "#inventory" },
  { label: "Photos", anchor: "#photos" },
  { label: "Load planner", anchor: "#load-plan" },
  { label: "Packets", anchor: "#documentation-packets" },
] as const;

function formatQuestionTaskCount(task: QuestionTask, count: number) {
  if (task === "areas") {
    return `${count} ${count === 1 ? "area" : "areas"}`;
  }
  if (task === "shortcuts") {
    return `${count} ${count === 1 ? "link" : "links"}`;
  }
  return `${count} ${count === 1 ? "prompt" : "prompts"}`;
}

export function MoveQuestionsPanel({
  householdId,
  moveId,
}: MoveQuestionsPanelProps) {
  const tools = useManifest("question-");
  const [activeTask, setActiveTask] = useState<QuestionTask>("priority");
  const summary = useQuery(
    api.moveQuestions.summaryForMove,
    householdId && moveId ? { householdId, moveId } : "skip",
  ) as MoveQuestionsSummary | undefined;
  const priority = summary?.topPrompts ?? [];
  const otherOpen =
    summary?.prompts.filter(
      (prompt) =>
        prompt.count > 0 && !priority.some((top) => top.key === prompt.key),
    ) ?? [];
  const prompts = tools.filter(
    [...priority, ...otherOpen],
    (p) => [p.title, p.question, p.detail].join(" "),
    (p) => categoryLabels[p.category],
  );
  const openAreaCount = summary
    ? Object.values(summary.categories).filter((count) => (count ?? 0) > 0)
        .length
    : 0;
  const questionTaskCounts: Record<QuestionTask, number> = {
    priority: summary?.counts.openPrompts ?? 0,
    areas: openAreaCount,
    shortcuts: questionShortcutLinks.length,
  };
  const activeQuestionTask =
    questionTasks.find((task) => task.value === activeTask) ?? questionTasks[0];

  return (
    <Card id="move-questions" className="min-w-0">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <CircleHelp className="size-4 text-primary" aria-hidden="true" />
              Questions to resolve
            </CardTitle>
          </div>
          {summary ? (
            <Badge
              variant={summary.counts.openPrompts ? "secondary" : "outline"}
            >
              {summary.counts.openPrompts
                ? `${summary.counts.totalOpenItems} open items`
                : "clear"}
            </Badge>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {summary === undefined ? (
          <LoadingState />
        ) : summary.counts.openPrompts === 0 ? (
          <div className="flex items-start gap-3 rounded-md border border-emerald-500/30 bg-emerald-500/5 p-4 text-sm">
            <ListChecks
              className="mt-0.5 size-4 text-emerald-600"
              aria-hidden="true"
            />
            <div>
              <div className="font-medium text-foreground">
                No unresolved questions detected.
              </div>
              <p className="mt-1 text-muted-foreground">
                Core move, inventory, evidence, load, and packet fields have
                enough detail for the current records.
              </p>
            </div>
          </div>
        ) : (
          <Tabs
            value={activeTask}
            onValueChange={(value) => setActiveTask(value as QuestionTask)}
            className="gap-4"
          >
            <div className="overflow-x-auto pb-1">
              <TabsList
                className="h-auto min-h-[50px] min-w-max"
                aria-label="Question review tasks"
              >
                {questionTasks.map((task) => {
                  const count = questionTaskCounts[task.value];
                  return (
                    <TabsTrigger
                      key={task.value}
                      value={task.value}
                      className="min-h-11 gap-2 px-3 text-muted-foreground"
                      aria-label={`${task.label}: ${formatQuestionTaskCount(task.value, count)}`}
                    >
                      {task.label}
                      <Badge
                        variant={
                          activeTask === task.value ? "secondary" : "outline"
                        }
                        className="h-5 min-w-5 px-1"
                      >
                        {count}
                      </Badge>
                    </TabsTrigger>
                  );
                })}
              </TabsList>
            </div>
            <p className="sr-only">
              {activeQuestionTask.description}
            </p>

            <TabsContent value="priority" className="space-y-4">
              <div className="grid grid-cols-3 gap-1">
                <QuestionMetric
                  label="Critical"
                  value={summary.counts.critical}
                  severity="critical"
                />
                <QuestionMetric
                  label="Warning"
                  value={summary.counts.warning}
                  severity="warning"
                />
                <QuestionMetric
                  label="Info"
                  value={summary.counts.info}
                  severity="info"
                />
              </div>

              <ManifestTools
                state={tools}
                label="questions"
                facets={Object.values(categoryLabels)}
                facetLabel="Areas"
                extra={
                  <Button asChild variant="outline" className="min-h-11 min-w-11">
                    <Link
                      href={`/app/moves/${moveId}/queue`}
                      aria-label="Add handoff"
                    >
                      +
                    </Link>
                  </Button>
                }
              />
              {!prompts.length && <p role="status">No matching questions.</p>}
              <div
                role="list"
                aria-label="Questions"
                className={
                  tools.list ? "grid" : "grid lg:grid-cols-2 lg:gap-x-4"
                }
              >
                {prompts.map((prompt) => (
                  <QuestionPromptCard
                    key={prompt.key}
                    prompt={prompt}
                    href={moveWorkspaceAnchorPath(moveId, prompt.anchor)}
                  />
                ))}
              </div>
            </TabsContent>

            <TabsContent value="areas" className="space-y-4">
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {Object.entries(categoryLabels).map(([category, label]) => (
                  <div
                    key={category}
                    className="rounded-md border border-border p-3"
                  >
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <p className="mt-1 font-mono text-xl font-semibold">
                      {summary.categories[category as MoveQuestionCategory] ??
                        0}
                    </p>
                  </div>
                ))}
              </div>
            </TabsContent>

            <TabsContent value="shortcuts" className="space-y-4">
              <div className="rounded-md border border-border p-3">
                <p className="text-sm font-medium">Go fix the source</p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  Jump to the workspace area that owns the missing detail, then
                  return here to confirm the prompt count drops.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {questionShortcutLinks.map((shortcut) => (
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

              {summary.counts.critical ? (
                <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm">
                  <ShieldQuestion
                    className="mt-0.5 size-4 text-destructive"
                    aria-hidden="true"
                  />
                  <p className="text-muted-foreground">
                    Template- and claim-related prompts use user-entered fields
                    and should be verified against current official guidance
                    before documents are relied on.
                  </p>
                </div>
              ) : null}
            </TabsContent>
          </Tabs>
        )}
      </CardContent>
    </Card>
  );
}

const severityLabels: Record<MoveQuestionSeverity, string> = {
  critical: "Critical level",
  warning: "Warning level",
  info: "Info level",
};

function QuestionPromptCard({
  prompt,
  href,
}: {
  prompt: MoveQuestionPrompt;
  href: string;
}) {
  const SeverityIcon = prompt.severity === "info" ? CircleHelp : AlertTriangle;
  return (
    <RecordRow
      title={prompt.title}
      icon={
        <span
          className={cn(
            "grid size-8 place-items-center rounded-md border",
            severityClasses[prompt.severity],
          )}
        >
          <SeverityIcon className="size-4" aria-hidden="true" />
          <span className="sr-only">{severityLabels[prompt.severity]}</span>
        </span>
      }
      primary={prompt.count.toLocaleString("en-US")}
      secondary={[categoryLabels[prompt.category], prompt.question]}
      open={{ href }}
      fields={[
        { label: "Area", value: categoryLabels[prompt.category] },
        { label: "Records", value: prompt.count.toLocaleString("en-US") },
        { label: "Level", value: severityLabels[prompt.severity] },
      ]}
      peek={
        <>
          <p className="text-foreground">{prompt.question}</p>
          {prompt.detail ? <p>{prompt.detail}</p> : null}
        </>
      }
    />
  );
}

function LoadingState() {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-1">
        {Array.from({ length: 3 }).map((_, index) => (
          <Skeleton key={index} className="h-20 rounded-md" />
        ))}
      </div>
      <Skeleton className="h-44 rounded-md" />
    </div>
  );
}

function QuestionMetric({
  label,
  value,
  severity,
}: {
  label: string;
  value: number;
  severity: MoveQuestionSeverity;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-md border px-2 py-2 sm:p-3",
        value && severityClasses[severity],
      )}
    >
      <div className="flex items-center gap-1 text-xs font-medium text-foreground">
        {value ? (
          <AlertTriangle className="size-3.5" aria-hidden="true" />
        ) : null}
        {label}
      </div>
      <div className="mt-2 font-mono text-2xl font-semibold leading-none">
        {value}
      </div>
    </div>
  );
}
