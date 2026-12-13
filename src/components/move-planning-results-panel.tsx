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
    <Card id="planning-results">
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
                  : "mt-2 grid sm:gap-3 xl:grid-cols-2"
              }
            >
              {!records.length && <p role="status">No matching records.</p>}
              {records.map((record) => (
                <article
                  key={record.planningRecordId}
                  className="relative min-w-0 border-b border-border py-3 pr-12 wrap-anywhere sm:rounded-lg sm:border sm:pl-3"
                >
                  <p className="font-medium leading-5">{record.title}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    <span>{kindLabels[record.kind]}</span>
                    <Badge
                      variant={
                        record.status === "confirmed" ? "default" : "outline"
                      }
                    >
                      {record.status}
                    </Badge>
                    <AiStamp
                      source={`Your AI via MCP · version ${record.version}`}
                      at={record.provenance.updatedAt}
                    />
                  </div>
                  <p className="text-sm leading-6 text-muted-foreground">
                    {record.summary}
                  </p>
                  {record.source?.url ? (
                    <a
                      href={record.source.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline"
                    >
                      {record.source.publisher ??
                        record.source.title ??
                        "Open source"}
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </a>
                  ) : null}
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
                </article>
              ))}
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
