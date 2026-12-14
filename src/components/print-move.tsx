"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useMoveWorkspace } from "./move-workspace-context";

export function usePrintMove(householdId?: string, moveId?: string) {
  const workspace = useMoveWorkspace();
  const linked = useQuery(api.moves.getForLink, moveId ? { moveId } : "skip");
  const move = moveId ? linked : workspace.selectedMove;
  // Never print a different move while resolving a link or on an invalid link.
  const matches = move && (!householdId || householdId === move.householdId);
  const { selectHousehold, selectMove } = workspace;
  useEffect(() => {
    if (matches && linked) {
      selectHousehold(linked.householdId);
      selectMove(linked._id);
    }
  }, [linked, matches, selectHousehold, selectMove]);
  return {
    moveId: matches ? move._id : undefined,
    householdId: matches ? move.householdId : undefined,
    loading: moveId ? linked === undefined : workspace.loadingMoves,
  };
}

export function PrintMovePicker({ loading }: { loading: boolean }) {
  const { activeMoves } = useMoveWorkspace();
  if (loading)
    return (
      <p className="p-4" role="status">
        Loading move…
      </p>
    );
  return (
    <section className="grid gap-2 p-4">
      <h1 className="text-xl font-semibold">Choose a move to print</h1>
      {activeMoves.map((move) => (
        <button
          key={move._id}
          type="button"
          className="min-h-11 border-b text-left"
          onClick={() => {
            const url = new URL(window.location.href);
            url.searchParams.set("moveId", move._id);
            url.searchParams.set("householdId", move.householdId);
            window.location.assign(url);
          }}
        >
          {move.title}
        </button>
      ))}
      <Link
        className="flex min-h-11 items-center text-primary underline"
        href="/app/moves"
      >
        Your moves
      </Link>
    </section>
  );
}
