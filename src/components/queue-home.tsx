"use client";

import Link from "next/link";

import { useMoveWorkspace } from "@/components/move-workspace-context";
import { QueueExperience } from "@/components/queue-experience-data";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

// Top-level Queue surface: durable person-to-AI handoffs for the selected move.
// Captures coexist through the compatibility adapter, but every person-facing
// status uses the canonical four-state Queue language.
export function QueueHome() {
  const { householdId, moveId, selectedMove, loadingMoves } =
    useMoveWorkspace();

  if (loadingMoves) {
    return (
      <div className="space-y-4 p-3 sm:p-6">
        <Skeleton className="h-44 rounded-md" />
      </div>
    );
  }

  if (!moveId) {
    return (
      <div className="space-y-4 p-3 sm:p-6">
        <Card>
          <CardHeader>
            <CardTitle>No active move</CardTitle>
            <CardDescription>
              Select or create a move to leave and follow AI handoffs.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild size="sm">
              <Link href="/app/moves">Go to moves</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-2 p-3 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
            Queue for <em>this move</em>
            {selectedMove ? (
              <span className="ml-2 text-sm wrap-anywhere font-normal text-muted-foreground">
                {selectedMove.title}
              </span>
            ) : null}
          </h1>
        </div>
      </header>

      {householdId ? (
        <QueueExperience
          key={`${householdId}:${moveId}`}
          householdId={householdId}
          moveId={moveId}
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Queue access is still loading</CardTitle>
            <CardDescription>
              The move is selected, but its household access has not resolved yet.
            </CardDescription>
          </CardHeader>
        </Card>
      )}
    </div>
  );
}
