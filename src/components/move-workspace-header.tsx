"use client";

import { EditorialTitle } from "./editorial-title";
import { usePathname, useRouter } from "next/navigation";

import type { Id } from "../../convex/_generated/dataModel";
import { useMoveWorkspace } from "@/components/move-workspace-context";
import { clearMoveUrlState } from "@/components/url-state";
import { Badge } from "@/components/ui/badge";
import { buildMoveSwitchTarget } from "@/lib/move-links";
import { cn } from "@/lib/utils";

// Shared header for every move workspace page: names the section, shows the
// move's route, and lets the user switch moves while staying on this section.
export function MoveWorkspaceHeader({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { activeMoves, moveId, selectMove, selectedMove, moveLinkMessage } =
    useMoveWorkspace();

  function handleMoveChange(nextMoveId: Id<"moves">) {
    const target = buildMoveSwitchTarget(pathname, nextMoveId);
    if (!target && nextMoveId !== moveId) clearMoveUrlState();
    selectMove(nextMoveId);
    if (target) {
      router.replace(target);
    }
  }

  const routeLabel =
    [selectedMove?.origin, selectedMove?.destination].filter(Boolean).join(" → ") ||
    "route not set";

  return (
    <section>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
              <EditorialTitle title={title}/>
            </h1>
            {selectedMove ? (
              <Badge variant="outline" className="shrink-0">
                {selectedMove.type}
              </Badge>
            ) : null}
          </div>
          {description ? (
            <p className="mt-1 hidden max-w-4xl text-sm leading-6 text-muted-foreground md:block">
              {description}
            </p>
          ) : null}
          {selectedMove ? (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground wrap-anywhere">
              {/* The move name is said once: skip it when it is the title. */}
              {selectedMove.title !== title ? (
                <>
                  <span className="font-medium text-foreground">
                    {selectedMove.title}
                  </span>
                  <span aria-hidden="true">/</span>
                </>
              ) : null}
              <span className="break-words">{routeLabel}</span>
            </div>
          ) : null}
        </div>
        <div
          className={cn(
            // Phones already have the move switcher in the top bar, so this
            // second picker only shows on wide screens.
            "hidden min-w-0 items-center gap-2 lg:flex",
            activeMoves.length > 1 && "lg:justify-end",
          )}
        >
          {activeMoves.length > 1 ? (
            <select
              className="h-11 max-w-full rounded-md border border-input bg-background px-3 text-sm"
              value={moveId ?? ""}
              aria-label="Selected move"
              onChange={(event) =>
                handleMoveChange(event.target.value as Id<"moves">)
              }
            >
              {activeMoves.map((move) => (
                <option key={move._id} value={move._id}>
                  {move.title}
                </option>
              ))}
            </select>
          ) : selectedMove ? (
            <Badge variant="secondary" className="max-w-full truncate">
              current move
            </Badge>
          ) : null}
        </div>
      </div>
      {moveLinkMessage ? (
        <p className="mt-3 text-xs text-muted-foreground" role="status">
          {moveLinkMessage}
        </p>
      ) : null}
    </section>
  );
}
