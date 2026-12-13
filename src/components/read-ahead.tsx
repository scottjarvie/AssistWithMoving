"use client";

import { useEffect, useReducer, type ReactNode } from "react";

import { PastEndNotice } from "@/components/url-pager";
import { Button } from "@/components/ui/button";

export const READ_BATCH = 50;
/** Batches read without being asked, for one view of one list. */
export const READ_BUDGET = 4;

type CursorList = {
  status: "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted";
  results: readonly unknown[];
  loadMore: (count: number) => void;
};

type ReadState = {
  view: string;
  /** Batches asked for in this view. */
  rounds: number;
  /** Batches "Keep looking" has allowed, when more than the budget. */
  allowed: number;
  /** Rows "Keep looking" is after, when more than the page needs. */
  reach: number;
};

function readReducer(
  state: ReadState,
  action:
    | { type: "read"; view: string }
    | { type: "keepLooking"; view: string; reach: number },
): ReadState {
  const now =
    state.view === action.view
      ? state
      : { view: action.view, rounds: 0, allowed: 0, reach: 0 };
  return action.type === "read"
    ? { ...now, rounds: now.rounds + 1 }
    : { ...now, allowed: now.rounds + READ_BUDGET, reach: action.reach };
}

/**
 * Reads a cursor list far enough to cover `wanted` rows, then stops. A batch
 * can come back short or empty, so the budget counts batches rather than rows:
 * an address asking for page 9,000 cannot pull in a whole account. After that
 * the list is `paused` until `keepLooking`.
 */
export function useReadAhead(
  { status, results, loadMore }: CursorList,
  /** Changes whenever the list is a different one; each view has its own budget. */
  view: string,
  wanted: number,
  budget = READ_BUDGET,
) {
  const [held, dispatch] = useReducer(readReducer, {
    view,
    rounds: 0,
    allowed: 0,
    reach: 0,
  });
  const { rounds, allowed, reach } =
    held.view === view ? held : { rounds: 0, allowed: 0, reach: 0 };
  const count = results.length;
  const short = count < Math.max(wanted, reach);
  const spent = rounds >= Math.max(budget, allowed);

  useEffect(() => {
    if (status !== "CanLoadMore" || !short || spent) return;
    loadMore(READ_BATCH);
    dispatch({ type: "read", view });
  }, [status, count, short, spent, rounds, loadMore, view]);

  return {
    reading:
      status === "LoadingFirstPage" ||
      (status !== "Exhausted" && short && !(status === "CanLoadMore" && spent)),
    more: status !== "Exhausted",
    keepLooking: () => {
      if (status === "Exhausted") return;
      dispatch({
        type: "keepLooking",
        view,
        reach: count + READ_BATCH * READ_BUDGET,
      });
    },
  };
}

/**
 * Stands where rows would be when reading stopped before the end, so nothing
 * here may claim a range, a total or a last page.
 */
export function KeepLookingNotice({
  page,
  lastFound,
  listId,
  onKeepLooking,
  children,
}: {
  page: number;
  /** The last page the rows read so far fill. */
  lastFound: number;
  listId: string;
  onKeepLooking: () => void;
  children: ReactNode;
}) {
  return (
    <PastEndNotice
      page={page}
      last={Math.min(lastFound, page)}
      listId={listId}
      action={
        <Button
          type="button"
          variant="outline"
          size="touch"
          onClick={onKeepLooking}
        >
          Keep looking
        </Button>
      }
    >
      {children}
    </PastEndNotice>
  );
}
