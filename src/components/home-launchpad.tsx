"use client";

import Link from "next/link";
import { useUser } from "@clerk/nextjs";
import { ChevronRight, Plug, Plus, PackageOpen, Inbox } from "lucide-react";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { buildBoxLookupPath } from "@/lib/box-labels";
import { SectionHeader } from "@/components/ledger/section-header";
import { useMoveWorkspace } from "@/components/move-workspace-context";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { MoveCapture } from "@/components/workspace-capture";
import { MoveManifestPanel } from "@/components/packing-manifest/move-manifest-panel";
import { moveWhenLine } from "@/lib/move-timing";
/** "Assisting Scott with moving": the person's first name, when there is one. */
function Greeting() {
  const { user } = useUser();
  const name = user?.firstName?.trim();
  return (
    <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere sm:text-3xl">
      Assisting <em>{name || "you"}</em> with moving
    </h1>
  );
}

/** The current move's rooms and boxes: the first thing a signed-in person sees. */
function MoveManifest() {
  const { householdId, moveId } = useMoveWorkspace();
  const boxes = useQuery(
    api.boxes.listForMove,
    householdId && moveId ? { householdId, moveId } : "skip",
  );
  if (!householdId || !moveId) return null;
  return (
    <MoveManifestPanel
      householdId={householdId}
      moveId={moveId}
      boxes={boxes}
      headingId="home-manifest"
    />
  );
}

function MoveNews() {
  const { householdId, moveId } = useMoveWorkspace();
  const args = householdId && moveId ? { householdId, moveId } : "skip";
  const boxes = useQuery(api.boxes.listForMove, args);
  const questions = useQuery(api.moveQuestions.summaryForMove, args);
  const queue = useQuery(api.queue.counts, args);
  const user = useQuery(api.users.current);
  if (!moveId || !householdId) return null;
  if (!boxes || !questions || !queue || !user)
    return <Skeleton className="h-40" aria-label="Loading move activity" />;
  const newest = [...boxes]
    .sort((a, b) => b.box.createdAt - a.box.createdAt)
    .slice(0, 3);
  const queuePath = `/app/moves/${moveId}/queue?owner=${user._id}`;
  const row =
    "flex min-h-12 items-center justify-between gap-4 py-2 text-sm hover:bg-muted";
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <section>
        <SectionHeader
          id="move-activity"
          title="What’s waiting"
          glyph={<Inbox />}
        />
        <div className="divide-y">
          {questions.counts.openPrompts > 0 && (
            <Link href={`/app/moves/${moveId}/overview`} className={row}>
              <span>
                Move questions
                <span className="block text-muted-foreground">
                  {questions.topPrompts[0]?.question}
                </span>
              </span>
              <strong>{questions.counts.openPrompts}</strong>
            </Link>
          )}
          {queue.needsYou > 0 && (
            <Link className={row} href={`${queuePath}&state=needsYou`}>
              Needs your input <strong>{queue.needsYou}</strong>
            </Link>
          )}
          {queue.done > 0 && (
            <Link className={row} href={`${queuePath}&state=done`}>
              Queue answers <strong>{queue.done}</strong>
            </Link>
          )}
          {!questions.counts.openPrompts && !queue.needsYou && !queue.done && (
            <p className="text-sm text-muted-foreground">
              No questions or answers waiting.
            </p>
          )}
        </div>
      </section>
      <section>
        <SectionHeader
          id="latest-boxes"
          title="Newest boxes"
          glyph={<PackageOpen />}
        />
        <div className="divide-y">
          {newest.map(({ box }) => (
            <Link
              key={box._id}
              className={row}
              href={buildBoxLookupPath({ boxId: box._id, moveId, householdId })}
            >
              <span className="wrap-anywhere">
                {box.nickname || box.label || box.room || "Box"}
              </span>
              <span className="shrink-0 font-mono text-muted-foreground">
                {box.code}
              </span>
            </Link>
          ))}
          {!newest.length && (
            <p className="text-sm text-muted-foreground">
              No boxes packed yet.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

export function HomeLaunchpad() {
  const { activeMoves, selectedMove, loadingMoves } = useMoveWorkspace();

  const continueMove = selectedMove ?? activeMoves[0];
  const continueRoute = continueMove
    ? [continueMove.origin, continueMove.destination]
        .filter(Boolean)
        .join(" → ")
    : "";
  const continueWhen = continueMove
    ? moveWhenLine(continueMove.dateStart, continueMove.dateEnd)
    : undefined;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 p-4 sm:p-6">
      <header>
        <Greeting />
      </header>

      {/* Continue / first-move context — real data only, shown once it loads. */}
      {loadingMoves ? (
        // One banner-shaped skeleton: the loaded state is a single
        // "Continue where you left off" strip, not a card grid.
        <div aria-label="Loading move shortcuts">
          <Skeleton className="h-16 w-full rounded-lg" />
        </div>
      ) : continueMove ? (
        <Link
          href={`/app/moves/${continueMove._id}`}
          aria-label={`Continue ${continueMove.title}`}
          className="group flex items-center justify-between gap-3 rounded-lg bg-primary/8 p-3 transition-colors hover:bg-primary/12 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <div className="min-w-0">
            <p className="text-base font-semibold wrap-anywhere">
              {continueMove.title}
            </p>
            {continueRoute || continueWhen ? (
              <p className="mt-0.5 text-sm text-muted-foreground wrap-anywhere">
                {[continueRoute, continueWhen].filter(Boolean).join(" · ")}
              </p>
            ) : null}
          </div>
          <ChevronRight
            className="size-5 shrink-0 text-primary transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
            aria-hidden="true"
          />
        </Link>
      ) : (
        <Link
          href="/app/moves"
          className="group flex items-center gap-3 rounded-lg bg-primary/8 p-3 transition-colors hover:bg-primary/12 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Plus className="size-5" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold">
              Create your first move
            </span>
            <span className="block text-sm text-muted-foreground">
              A name is enough to start. It stays private.
            </span>
          </span>
          <ChevronRight
            className="size-5 shrink-0 text-primary"
            aria-hidden="true"
          />
        </Link>
      )}

      {continueMove && <MoveManifest />}

      <MoveCapture />

      {continueMove && <MoveNews />}

      {/* Standing entry point to connect an AI assistant. */}
      <section aria-labelledby="launchpad-ai">
        <SectionHeader
          id="launchpad-ai"
          glyph={<Plug />}
          title="Bring your own AI"
          sub="ChatGPT, Claude, Gemini or Grok can read your move and save plans here. You stay in charge and can disconnect any time."
        />
        <div className="flex flex-wrap gap-2">
          <Button asChild size="touch">
            <Link href="/settings/ai">Connect your AI</Link>
          </Button>
          <Button asChild variant="outline" size="touch">
            <Link href="/ai">See what it can do</Link>
          </Button>
        </div>
      </section>
    </div>
  );
}
