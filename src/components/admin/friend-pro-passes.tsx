"use client";

import { useState } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";

import { api } from "../../../convex/_generated/api";
import { ProPassAdminPanel } from "@/components/admin/proPasses/ProPassAdminPanel";
import type { ProPassFilter } from "@/components/admin/proPasses/pro-pass-admin";

const PAGE_SIZE = 50;

/**
 * "Give 1 year of Pro" for friends and testers on /admin. Render it only for a signed-in admin;
 * the server refuses everyone else anyway. Filter and search run on the server, so every pass is
 * reachable and the chips count the same rows the list shows. The list and the counts share one
 * argument object, so a filter change never shows one filter's rows under another's counts.
 */
export function FriendProPasses() {
  const [filter, setFilter] = useState<ProPassFilter>("all");
  const [search, setSearch] = useState("");
  const query = { status: filter, search };
  const { results, status, loadMore } = usePaginatedQuery(api.proPasses.listProPasses, query, { initialNumItems: PAGE_SIZE });
  const counts = useQuery(api.proPasses.countProPasses, query);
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
