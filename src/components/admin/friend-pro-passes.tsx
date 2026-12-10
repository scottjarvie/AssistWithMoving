"use client";

import { useEffect, useState } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";

import { useOperationsAccess } from "./operations-access";
import { api } from "../../../convex/_generated/api";
import { ProPassAdminPanel } from "@/components/admin/proPasses/ProPassAdminPanel";
import type { ProPassAdminRow, ProPassFilter } from "@/components/admin/proPasses/pro-pass-admin";

const PAGE_SIZE = 50;
/** The server's largest list page (PRO_PASS_LIST_MAX_PAGE). */
const MAX_FIRST_PAGE = 200;
/** Refresh at most this long after a boundary, and at least this often while the card is open. */
const BOUNDARY_GRACE_MS = 1000;
const MAX_REFRESH_WAIT_MS = 6 * 60 * 60 * 1000;

type Refresh = {
  /** Bumped at each boundary so the server re-reads its clock. */
  asOf: number;
  /** How many rows were loaded when the refresh started: the refreshed list loads back to this. */
  restoreTo: number;
};

/**
 * "Give 1 year of Pro" for friends and testers on /admin. Render it only for a signed-in admin;
 * the server refuses everyone else anyway. Filter and search run on the server, so every pass is
 * reachable and the chips count the same rows the list shows. The list and the counts share one
 * argument object, so a filter change never shows one filter's rows under another's counts, and one
 * boundary timer refreshes both. A boundary refresh keeps the pages already loaded: the new list
 * asks for as many rows at once (up to the server's page limit) and loads the rest back, and the
 * old rows stay on screen until the new first page arrives.
 */
export function FriendProPasses() {
  const access = useOperationsAccess();
  const [filter, setFilterState] = useState<ProPassFilter>("all");
  const [search, setSearchState] = useState("");
  // Server queries read the clock once per run, so the card re-asks when a pass turns "Expiring
  // soon" or ends. Bumping `asOf` re-runs the list and the counts together.
  const [refresh, setRefresh] = useState<Refresh>({ asOf: 0, restoreTo: 0 });
  const [loadedCount, setLoadedCount] = useState(0);
  const query = { adminProof: access?.proof, status: filter, search, asOf: refresh.asOf };
  const [proof, setProof] = useState(access?.proof);
  if (proof !== access?.proof) {
    setProof(access?.proof);
    setRefresh((current) => ({ ...current, restoreTo: loadedCount }));
  }
  const firstPage = Math.min(MAX_FIRST_PAGE, Math.max(PAGE_SIZE, refresh.restoreTo));
  const { results, status, loadMore } = usePaginatedQuery(api.proPasses.listProPasses, query, { initialNumItems: firstPage });
  const counts = useQuery(api.proPasses.countProPasses, query);

  // The rows last shown for this filter and search, kept on screen while a refresh reloads.
  const key = `${filter}\u0000${search}`;
  const loaded: readonly ProPassAdminRow[] | null = status === "LoadingFirstPage" ? null : results;
  const [shown, setShown] = useState<{ key: string; rows: readonly ProPassAdminRow[] } | null>(null);
  if (loaded && (shown?.rows !== loaded || shown.key !== key)) setShown({ key, rows: loaded });
  const passes = loaded ?? (shown?.key === key ? shown.rows : undefined);
  if (loaded && loaded.length !== loadedCount) setLoadedCount(loaded.length);

  const nextBoundaryAt = counts?.nextBoundaryAt ?? null;
  useEffect(() => {
    if (counts === undefined) return;
    const wait = nextBoundaryAt === null ? MAX_REFRESH_WAIT_MS : nextBoundaryAt - Date.now() + BOUNDARY_GRACE_MS;
    const timer = setTimeout(
      () => setRefresh({ asOf: Date.now(), restoreTo: loadedCount }),
      Math.min(MAX_REFRESH_WAIT_MS, Math.max(BOUNDARY_GRACE_MS, wait)),
    );
    return () => clearTimeout(timer);
  }, [counts, nextBoundaryAt, loadedCount]);

  // Load the refreshed list back to where it was (beyond the first page's limit).
  const restoring = status === "CanLoadMore" && results.length < refresh.restoreTo;
  useEffect(() => {
    if (restoring) loadMore(Math.min(MAX_FIRST_PAGE, refresh.restoreTo - results.length));
  }, [restoring, loadMore, refresh.restoreTo, results.length]);

  // A new filter or search starts again from the first page.
  const setFilter = (next: ProPassFilter) => {
    setFilterState(next);
    setRefresh((current) => ({ ...current, restoreTo: 0 }));
  };
  const setSearch = (next: string) => {
    setSearchState(next);
    setRefresh((current) => ({ ...current, restoreTo: 0 }));
  };

  const grant = useMutation(api.proPasses.grantFriendProPass);
  const extend = useMutation(api.proPasses.extendFriendProPass);
  const revoke = useMutation(api.proPasses.revokeFriendProPass);
  const regrant = useMutation(api.proPasses.regrantFriendProPass);

  return (
    <ProPassAdminPanel
      title="Give 1-Year Friend & Tester Pro Pass"
      passes={passes}
      hasMore={status === "CanLoadMore"}
      loadingMore={status === "LoadingMore" || restoring}
      onLoadMore={() => loadMore(PAGE_SIZE)}
      filter={filter}
      onFilterChange={setFilter}
      search={search}
      onSearchChange={setSearch}
      counts={counts}
      onGrant={async (args) => grant({ ...args, adminProof: await access?.getFreshProof() })}
      onExtend={async (args) => extend({ ...args, adminProof: await access?.getFreshProof() })}
      onRevoke={async (args) => revoke({ ...args, adminProof: await access?.getFreshProof() })}
      onRegrant={async (args) => regrant({ ...args, adminProof: await access?.getFreshProof() })}
    />
  );
}
