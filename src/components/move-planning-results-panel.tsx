"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { AiStamp } from "./ai-stamp";
import { ManifestTools, QuickLook, useManifest } from "./manifest-tools";
import { ExternalLink } from "lucide-react";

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
  const tools = useManifest();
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
    <Card id="planning-results">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Saved move work
        </CardTitle>
        <CardDescription>
          Decisions, estimates, plan results, and source checks your AI saved to
          this move remain visible here for review and correction.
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
                  className="grid size-11 place-items-center rounded-lg bg-primary text-xl text-primary-foreground"
                  aria-label="Capture quote"
                  href={`/app/moves/${moveId}/capture`}
                >
                  +
                </Link>
              }
            />
            <div
              className={
                tools.list
                  ? "manifest-list mt-3 grid gap-2"
                  : "mt-3 grid gap-3 xl:grid-cols-2"
              }
            >
              {!records.length && <p role="status">No matching records.</p>}
              {records.map((record) => (
                <article
                  key={record.planningRecordId}
                  className="min-w-0 rounded-lg border border-border bg-background p-3 wrap-anywhere"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-medium leading-5">{record.title}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {kindLabels[record.kind]}
                      </p>
                    </div>
                    <Badge
                      variant={
                        record.status === "confirmed" ? "default" : "outline"
                      }
                    >
                      {record.status}
                    </Badge>
                  </div>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    {record.summary}
                  </p>
                  {record.source?.url ? (
                    <a
                      href={record.source.url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                    >
                      {record.source.publisher ??
                        record.source.title ??
                        "Open source"}
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </a>
                  ) : null}
                  <div className="flex items-start justify-between gap-2">
                    <QuickLook>
                      <p>
                        Version {record.version} · {record.status}
                      </p>
                      <p>
                        {record.details ||
                          record.rationale ||
                          record.body ||
                          record.summary}
                      </p>
                      {record.estimate && (
                        <p>
                          {[
                            record.estimate.currency,
                            record.estimate.value ??
                              [record.estimate.low, record.estimate.high]
                                .filter((v) => v != null)
                                .join(" – "),
                            record.estimate.unit,
                          ]
                            .filter((v) => v != null)
                            .join(" ")}{" "}
                          {record.estimate.assumptions.join(" · ")}
                        </p>
                      )}
                    </QuickLook>
                    <AiStamp
                      source={`Your AI via MCP · version ${record.version}`}
                      at={record.provenance.updatedAt}
                    />
                  </div>
                </article>
              ))}
            </div>
          </>
        ) : (
          <div className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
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
