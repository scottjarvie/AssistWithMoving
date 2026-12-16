"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { AiStamp } from "./ai-stamp";
import { ManifestTools, useManifest } from "./manifest-tools";
import { RecordRow } from "./record-row";
import { ExternalLink, FileText } from "lucide-react";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { safeIsoTimestamp, safeLocaleTimestamp } from "@/lib/safe-timestamp";

const kindLabels = {
  decision: "Decision",
  estimate: "Estimate",
  planResult: "Plan result",
  sourceCheck: "Source check",
} as const;

export function MovePlanningResultsPanel({
  householdId,
  moveId,
}: {
  householdId: Id<"households"> | null;
  moveId: Id<"moves"> | null;
}) {
  const tools = useManifest("plan-");
  const result = useQuery(
    api.mcpPlanning.listForMove,
    householdId && moveId ? { householdId, moveId, limit: 100 } : "skip",
  );

  const records = tools.filter(
    result?.records ?? [],
    (r) => [r.title, r.summary, r.status].join(" "),
    (r) => kindLabels[r.kind],
  );
  return (
    <Card id="planning-results" className="min-w-0">
      <CardHeader>
        <CardTitle>Saved move work</CardTitle>
        <CardDescription>
          Decisions, estimates, plans, and source checks your AI saved.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!moveId || result === undefined ? (
          <div className="space-y-3" aria-label="Loading saved move work">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-5/6" />
          </div>
        ) : result.records.length ? (
          <>
            <ManifestTools
              state={tools}
              label="saved work"
              facetLabel="Record types"
              facets={Object.values(kindLabels)}
              extra={
                <Link
                  className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary text-xl text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  aria-label="Capture quote"
                  href={`/app/moves/${moveId}/capture`}
                >
                  +
                </Link>
              }
            />
            {!records.length && (
              <p role="status" className="mt-3">
                No matching records.
              </p>
            )}
            <div
              role="list"
              aria-label="Saved move work"
              className={
                tools.list
                  ? "mt-3 grid min-w-0"
                  : "mt-2 grid min-w-0 sm:gap-x-4 xl:grid-cols-2"
              }
            >
              {records.map((record) => {
                const stampSource = `Your AI via MCP · version ${record.version}`;
                const estimate = record.estimate
                  ? `${[
                      record.estimate.currency,
                      record.estimate.value ??
                        [record.estimate.low, record.estimate.high]
                          .filter((v) => v != null)
                          .join(" – "),
                      record.estimate.unit,
                    ]
                      .filter((v) => v != null)
                      .join(" ")} ${record.estimate.assumptions.join(" · ")}`
                  : null;
                return (
                  <RecordRow
                    key={record.planningRecordId}
                    title={record.title}
                    icon={<FileText className="size-4" aria-hidden="true" />}
                    primary={record.status}
                    secondary={[
                      kindLabels[record.kind],
                      record.source?.url ? (
                        <a
                          href={record.source.url}
                          target="_blank"
                          rel="noreferrer"
                          className="font-medium text-primary hover:underline"
                        >
                          {record.source.publisher ??
                            record.source.title ??
                            "Open source"}
                          <ExternalLink
                            className="ml-1 inline size-3"
                            aria-hidden="true"
                          />
                        </a>
                      ) : null,
                    ]}
                    trailing={
                      <AiStamp
                        source={stampSource}
                        at={record.provenance.updatedAt}
                      />
                    }
                    fields={[
                      { label: "Kind", value: kindLabels[record.kind] },
                      {
                        label: "Status",
                        value: (
                          <Badge
                            variant={
                              record.status === "confirmed"
                                ? "default"
                                : "outline"
                            }
                          >
                            {record.status}
                          </Badge>
                        ),
                      },
                      { label: "Version", value: String(record.version) },
                      ...(estimate
                        ? [{ label: "Estimate", value: estimate }]
                        : []),
                    ]}
                    peek={
                      <>
                        <p>{record.summary}</p>
                        {record.details || record.rationale || record.body ? (
                          <p>
                            {record.details || record.rationale || record.body}
                          </p>
                        ) : null}
                        {record.source?.url ? (
                          <a
                            href={record.source.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex min-h-11 items-center gap-1 font-medium text-primary hover:underline"
                          >
                            {record.source.title ??
                              record.source.publisher ??
                              "Open source"}
                            <ExternalLink className="size-3" aria-hidden="true" />
                          </a>
                        ) : null}
                      </>
                    }
                    provenance={
                      <p className="text-xs">
                        Saved by {stampSource} ·{" "}
                        {safeIsoTimestamp(record.provenance.updatedAt) ? (
                          <time
                            dateTime={safeIsoTimestamp(
                              record.provenance.updatedAt,
                            )}
                          >
                            {safeLocaleTimestamp(record.provenance.updatedAt)}
                          </time>
                        ) : (
                          <span>—</span>
                        )}
                      </p>
                    }
                  />
                );
              })}
            </div>
          </>
        ) : (
          <div className="text-sm leading-6 text-muted-foreground">
            No AI planning results have been saved for this move yet. Connect a
            supported AI from the MCP guide, then ask it to save the finished
            decision, estimate, plan, or source check here.
          </div>
        )}
        {result?.hasMore ? (
          <p className="mt-3 text-xs text-muted-foreground">
            Showing the 100 most recently updated records.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
