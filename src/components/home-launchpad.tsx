"use client";

import Link from "next/link";
import { useUser } from "@clerk/nextjs";
import {
  ChevronRight,
  ClipboardList,
  Inbox,
  PackageCheck,
  Plug,
  Plus,
  Truck,
  Warehouse,
  type LucideIcon,
} from "lucide-react";

import { SectionHeader } from "@/components/ledger/section-header";
import { useMoveWorkspace } from "@/components/move-workspace-context";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { MoveCapture } from "@/components/workspace-capture";
import { moveWhenLine } from "@/lib/move-timing";
import { globalNavItems, type GlobalNavItem } from "@/lib/workspace-nav-items";

// The logged-in home is a focused launchpad: the main destinations, the
// intake Queue, and a standing "connect your AI assistant" entry point for
// first-timers or anyone who forgot the steps. Deliberately no fabricated
// stats — only real, in-context data (the active move name).
const destinationMeta: Record<
  GlobalNavItem["iconKey"],
  { icon: LucideIcon; description: string }
> = {
  moves: { icon: Truck, description: "Set up and manage each move." },
  movableUnits: {
    icon: PackageCheck,
    description: "Boxes and what they hold.",
  },
  items: { icon: ClipboardList, description: "Everything you are tracking." },
  spacesTransport: {
    icon: Warehouse,
    description: "What's in each space and truck.",
  },
  queue: {
    icon: Inbox,
    description: "Handoffs for your AI.",
  },
};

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

const rowClass =
  "group flex min-h-14 items-center gap-3 py-2 transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:rounded-lg sm:px-2";

export function HomeLaunchpad() {
  const { activeMoves, selectedMove, loadingMoves } = useMoveWorkspace();

  const continueMove = selectedMove ?? activeMoves[0];
  const continueRoute = continueMove
    ? [continueMove.origin, continueMove.destination].filter(Boolean).join(" → ")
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

      <MoveCapture />

      <nav aria-label="Main destinations">
        <div className="grid divide-y divide-border sm:grid-cols-2 sm:gap-x-6 sm:divide-y-0 lg:grid-cols-3">
          {globalNavItems.map((item) => {
            const meta = destinationMeta[item.iconKey];
            const Icon = meta.icon;
            return (
              <Link key={item.href} href={item.href} className={rowClass}>
                <Icon
                  className="size-5 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-semibold leading-6 tracking-tight">
                    {item.label}
                  </span>
                  <span className="block text-sm leading-5 text-muted-foreground">
                    {meta.description}
                  </span>
                </span>
                <ChevronRight
                  className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
                  aria-hidden="true"
                />
              </Link>
            );
          })}
        </div>
      </nav>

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
