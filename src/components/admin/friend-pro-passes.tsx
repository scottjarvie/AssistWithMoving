"use client";

import { useEffect, useState } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";

import { api } from "../../../convex/_generated/api";
import { ProPassAdminPanel } from "@/components/admin/proPasses/ProPassAdminPanel";
import type { ProPassFilter } from "@/components/admin/proPasses/pro-pass-admin";

const PAGE_SIZE = 50;
/** Refresh at most this long after a boundary, and at least this often while the card is open. */
const BOUNDARY_GRACE_MS = 1000;
const MAX_REFRESH_WAIT_MS = 6 * 60 * 60 * 1000;

/**
 * "Give 1 year of Pro" for friends and testers on /admin. Render it only for a signed-in admin;
 * the server refuses everyone else anyway. Filter and search run on the server, so every pass is
 * reachable and the chips count the same rows the list shows. The list and the counts share one
 * argument object, so a filter change never shows one filter's rows under another's counts, and one
 * boundary timer refreshes both.
 */
export function FriendProPasses() {
  const [filter, setFilter] = useState<ProPassFilter>("all");
  const [search, setSearch] = useState("");
  // Server queries read the clock once per run, so the card re-asks when a pass turns "Expiring
  // soon" or ends. Bumping `asOf` re-runs the list and the counts together.
  const [asOf, setAsOf] = useState(0);
  const query = { status: filter, search, asOf };
  const { results, status, loadMore } = usePaginatedQuery(api.proPasses.listProPasses, query, { initialNumItems: PAGE_SIZE });
  const counts = useQuery(api.proPasses.countProPasses, query);
  const nextBoundaryAt = counts?.nextBoundaryAt ?? null;
  useEffect(() => {
    if (counts === undefined) return;
    const wait = nextBoundaryAt === null ? MAX_REFRESH_WAIT_MS : nextBoundaryAt - Date.now() + BOUNDARY_GRACE_MS;
    const timer = setTimeout(() => setAsOf(Date.now()), Math.min(MAX_REFRESH_WAIT_MS, Math.max(BOUNDARY_GRACE_MS, wait)));
    return () => clearTimeout(timer);
  }, [counts, nextBoundaryAt]);
  const grant = useMutation(api.proPasses.grantFriendProPass);
  const extend = useMutation(api.proPasses.extendFriendProPass);
  const revoke = useMutation(api.proPasses.revokeFriendProPass);
  const regrant = useMutation(api.proPasses.regrantFriendProPass);

  return (
    <ProPassAdminPanel
      title="Give 1-Year Friend & Tester Pro Pass"
      passes={status === "LoadingFirstPage" ? undefined : results}
      hasMore={status === "CanLoadMore"}
      loadingMore={status === "LoadingMore"}
      onLoadMore={() => loadMore(PAGE_SIZE)}
      filter={filter}
      onFilterChange={setFilter}
      search={search}
      onSearchChange={setSearch}
      counts={counts}
      onGrant={grant}
      onExtend={extend}
      onRevoke={revoke}
      onRegrant={regrant}
    />
  );
}
