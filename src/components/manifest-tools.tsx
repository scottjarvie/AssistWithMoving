"use client";

import { useId, useRef, useState, useEffect, type ReactNode } from "react";
import {
  ArrowDownUp,
  ChevronDown,
  LayoutGrid,
  List,
  Plus,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { useUrlState } from "./url-state";

/** Narrow and order rows the way every manifest list does. */
export function filterRows<T>(
  rows: readonly T[],
  { query, facet, reverse }: { query: string; facet: string; reverse: boolean },
  describe: (row: T) => string,
  group: (row: T) => string,
) {
  const q = query.trim().toLowerCase();
  const matches = rows.filter(
    (row) =>
      (!facet || group(row) === facet) &&
      (!q || describe(row).toLowerCase().includes(q)),
  );
  return reverse ? matches.reverse() : matches;
}

export type ManifestState = ReturnType<typeof useManifest>;

/**
 * Search, filter, order and layout for one list, all kept in the address. Give
 * a second list on the same page its own `prefix`.
 */
export function useManifest(
  prefix = "",
  defaultLayout: "list" | "cards" = "cards",
) {
  const [query, setQuery] = useUrlState<string>(`${prefix}q`, "");
  const [facet, setFacet] = useUrlState<string>(`${prefix}group`, "");
  const [order, setOrder] = useUrlState<string>(`${prefix}order`, "");
  const [layout, setLayout] = useUrlState<string>(
    `${prefix}layout`,
    defaultLayout,
    {
      keepPage: true,
    },
  );
  const reverse = order === "reverse";
  const list = layout === "list";

  function filter<T>(
    rows: readonly T[],
    describe: (row: T) => string,
    group: (row: T) => string,
  ) {
    return filterRows(rows, { query, facet, reverse }, describe, group);
  }
  return {
    query,
    setQuery,
    facet,
    setFacet,
    reverse,
    setReverse: (next: boolean) => setOrder(next ? "reverse" : ""),
    list,
    setList: (next: boolean) => setLayout(next ? "list" : "cards"),
    filter,
  };
}

export function ManifestTools({
  state,
  label,
  facets,
  facetLabel,
  sort,
  add,
  addLabel,
  extra,
  filters,
  filtersActive,
}: {
  state: ManifestState;
  label: string;
  facets: string[];
  facetLabel: string;
  sort?: ReactNode;
  add?: () => void;
  addLabel?: string;
  extra?: ReactNode;
  filters?: ReactNode;
  filtersActive?: boolean;
}) {
  const {
    query,
    setQuery,
    facet,
    setFacet,
    reverse,
    setReverse,
    list,
    setList,
  } = state;
  const input = useRef<HTMLInputElement>(null);
  const [searching, setSearching] = useState(Boolean(query));
  const [filtering, setFiltering] = useState(false);
  const [focusSearch, setFocusSearch] = useState(false);
  const narrowed = filtersActive ?? Boolean(facet);
  const searchId = useId();
  const filterId = useId();
  const showSearch = searching || Boolean(query);
  useEffect(() => {
    if (focusSearch && showSearch) input.current?.focus();
  }, [showSearch, focusSearch]);
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="icon-touch"
          aria-label={`Search ${label}`}
          aria-expanded={showSearch}
          aria-controls={showSearch ? searchId : undefined}
          onClick={() => {
            if (showSearch) setQuery("");
            setFocusSearch(!showSearch);
            setSearching(!showSearch);
          }}
        >
          <Search />
        </Button>
        {sort ?? (
          <Button
            type="button"
            variant={reverse ? "default" : "outline"}
            size="icon-touch"
            aria-label="Reverse sort order"
            aria-pressed={reverse}
            onClick={() => setReverse(!reverse)}
          >
            <ArrowDownUp />
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          size="icon-touch"
          aria-expanded={filtering}
          aria-controls={filtering ? filterId : undefined}
          aria-label={narrowed ? "Filter (active)" : "Filter"}
          className={narrowed ? "ring-2 ring-focus" : ""}
          onClick={() => setFiltering(!filtering)}
        >
          <SlidersHorizontal />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon-touch"
          aria-label={list ? "Card view" : "List view"}
          onClick={() => setList(!list)}
        >
          {list ? <LayoutGrid /> : <List />}
        </Button>
        {add && (
          <Button
            type="button"
            size="icon-touch"
            aria-label={addLabel}
            onClick={add}
          >
            <Plus />
          </Button>
        )}
        {extra}
      </div>
      {(showSearch || (filtering && facets.length > 0)) && (
        <div className="flex gap-2 [&>*]:h-11 [&>*]:min-w-0 [&>*]:flex-1 [&>*]:rounded-lg [&>*]:border [&>*]:border-edge [&>*]:bg-background [&>*]:px-2">
          {showSearch && (
            <input
              ref={input}
              id={searchId}
              type="search"
              value={query}
              aria-label={`Search ${label}`}
              placeholder={`Search ${label}`}
              onFocus={() => setSearching(true)}
              onChange={(event) => setQuery(event.target.value)}
            />
          )}
          {filtering && facets.length > 0 && (
            <select
              id={filters ? undefined : filterId}
              aria-label={facetLabel}
              value={facet}
              onChange={(event) => setFacet(event.target.value)}
            >
              <option value="">All {facetLabel.toLowerCase()}</option>
              {Array.from(new Set(facets)).map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          )}
        </div>
      )}
      {filtering && filters && (
        <div id={filterId} className="space-y-2">
          {filters}
        </div>
      )}
    </div>
  );
}

/**
 * More about a row, without leaving it. The chevron is pinned to the row's
 * corner (the row must be `relative`), so a closed row spends no line on it
 * (Taste Law 32); `className` moves the pin.
 */
export function QuickLook({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <details
      data-row-open-ignore
      className="group/quick pointer-events-none text-sm"
    >
      <summary
        data-marker="own"
        aria-label="Quick look"
        title="Quick look"
        className={cn(
          "pointer-events-auto absolute top-1 right-1 z-10 grid size-11 cursor-pointer list-none place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground",
          className,
        )}
      >
        <ChevronDown
          className="size-4 transition-transform group-open/quick:rotate-180 motion-reduce:transition-none"
          aria-hidden="true"
        />
      </summary>
      <div className="pointer-events-auto relative mt-2 space-y-2 border-t border-border py-2 wrap-anywhere text-muted-foreground">
        {children}
      </div>
    </details>
  );
}
