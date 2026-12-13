"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { pageCount, parsePageParam } from "@/components/tasteKit/contract";

/**
 * Change this page's address without navigating. Unless `keepPage` is set the
 * list goes back to page 1, because a different view has different pages.
 */
export function replaceUrlParam(
  param: string,
  value: string | null,
  { keepPage = false, pageParam = "page" } = {},
) {
  const url = new URL(window.location.href);
  const before = url.search;
  if (value) url.searchParams.set(param, value);
  else url.searchParams.delete(param);
  if (!keepPage) url.searchParams.delete(pageParam);
  if (url.search === before) return;
  try {
    window.history.replaceState(null, "", url);
  } catch {
    // Browsers limit how often the address may change; the view still works.
  }
}

/**
 * One filter, search or sort choice that lives in the address, so reload, Back
 * and a shared link all show the same view (Taste Law 33). The typed value is
 * held locally so a text field never waits for the router.
 */
export function useUrlState<T extends string>(
  param: string,
  fallback: T,
  {
    allowed,
    keepPage,
    pageParam,
  }: { allowed?: readonly T[]; keepPage?: boolean; pageParam?: string } = {},
): [T, (value: T) => void] {
  const raw = useSearchParams()?.get(param) ?? null;
  const [held, setHeld] = useState<{ value: T } | null>(null);
  useEffect(() => {
    const release = () => setHeld(null);
    window.addEventListener("popstate", release);
    return () => window.removeEventListener("popstate", release);
  }, []);
  const fromUrl =
    raw !== null && (!allowed || allowed.includes(raw as T))
      ? (raw as T)
      : fallback;
  const setValue = useCallback(
    (value: T) => {
      setHeld({ value });
      replaceUrlParam(param, value === fallback ? null : value, {
        keepPage,
        pageParam,
      });
    },
    [fallback, keepPage, pageParam, param, setHeld],
  );
  return [held ? held.value : fromUrl, setValue];
}

/**
 * Something that is not in the address changed what the list holds (a tab, the
 * active move), so the page number in the address no longer means anything.
 */
export function resetUrlPage(pageParam = "page") {
  replaceUrlParam(pageParam, null, { pageParam });
}

/** `owner` choices that mean the same thing in every move. */
const SHARED_OWNERS = ["all", "unassigned"];

/**
 * Call before switching the active move on a page that has no move in its
 * address. The page number, the open container (`in`), the room (`group`) and a
 * chosen person (`owner`) belong to the move being left; searches, sorts and
 * every other filter carry over.
 */
export function clearMoveUrlState() {
  const url = new URL(window.location.href);
  const before = url.search;
  for (const param of ["page", "in", "group"]) url.searchParams.delete(param);
  if (!SHARED_OWNERS.includes(url.searchParams.get("owner") ?? "all")) {
    url.searchParams.delete("owner");
  }
  if (url.search === before) return;
  try {
    window.history.replaceState(null, "", url);
  } catch {
    // Browsers limit how often the address may change; the view still works.
  }
}

/**
 * The rows for the page in the address. A page past the end has no rows and
 * `pastEnd` set: show `PastEndNotice`, never another page's rows.
 */
export function usePagedRows<T>(
  rows: readonly T[],
  pageSize: number,
  pageParam = "page",
) {
  const page = parsePageParam(useSearchParams()?.get(pageParam));
  const last = pageCount(rows.length, pageSize);
  const visible = useMemo(
    () => rows.slice((page - 1) * pageSize, page * pageSize),
    [page, pageSize, rows],
  );
  return { page, rows: visible, total: rows.length, last, pastEnd: page > last };
}

/** Column-header sorting as one address value: `name`, or `-name` for descending. */
export function useUrlSorting(param = "column") {
  const [value, setValue] = useUrlState<string>(param, "");
  const sorting = useMemo(
    () =>
      value
        ? [{ id: value.replace(/^-/, ""), desc: value.startsWith("-") }]
        : [],
    [value],
  );
  type Sorting = { id: string; desc: boolean }[];
  const setSorting = useCallback(
    (next: Sorting | ((current: Sorting) => Sorting)) => {
      const [first] = typeof next === "function" ? next(sorting) : next;
      setValue(first ? `${first.desc ? "-" : ""}${first.id}` : "");
    },
    [setValue, sorting],
  );
  return [sorting, setSorting] as const;
}
