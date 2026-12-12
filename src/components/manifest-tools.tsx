"use client";

import {
  useRef,
  useState,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  ArrowDownUp,
  LayoutGrid,
  List,
  Plus,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "./ui/button";

function readQuery() {
  return new URLSearchParams(window.location.search).get("q") ?? "";
}
function subscribe(callback: () => void) {
  window.addEventListener("popstate", callback);
  return () => window.removeEventListener("popstate", callback);
}

export function useManifest() {
  const initial = useSyncExternalStore(subscribe, readQuery, () => "");
  const [draft, setDraft] = useState<{ initial: string; query: string }>();
  const query = draft?.initial === initial ? draft.query : initial;
  const [facet, setFacet] = useState("");
  const [reverse, setReverse] = useState(false);
  const [list, setList] = useState(false);

  function filter<T>(
    rows: readonly T[],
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
  return {
    query,
    setQuery: (query: string) => setDraft({ initial, query }),
    facet,
    setFacet,
    reverse,
    setReverse,
    list,
    setList,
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
}: {
  state: ReturnType<typeof useManifest>;
  label: string;
  facets: string[];
  facetLabel: string;
  sort?: ReactNode;
  add?: () => void;
  addLabel?: string;
  extra?: ReactNode;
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
  const narrowed = Boolean(facet);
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
      {(showSearch || filtering) && (
        <div className="flex gap-2 [&>*]:h-11 [&>*]:min-w-0 [&>*]:flex-1 [&>*]:rounded-lg [&>*]:border [&>*]:border-edge [&>*]:bg-background [&>*]:px-2">
          {showSearch && (
            <input
              ref={input}
              type="search"
              value={query}
              aria-label={`Search ${label}`}
              placeholder={`Search ${label}`}
              onFocus={() => setSearching(true)}
              onChange={(event) => setQuery(event.target.value)}
            />
          )}
          {filtering && (
            <select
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
    </div>
  );
}

export function QuickLook({ children }: { children: ReactNode }) {
  return (
    <details
      data-row-open-ignore
      className="pointer-events-none relative text-sm"
    >
      <summary className="pointer-events-auto w-fit cursor-pointer py-2 text-primary">
        Quick look
      </summary>
      <div className="pointer-events-auto space-y-2 border-t border-dashed border-border py-2 wrap-anywhere text-muted-foreground">
        {children}
      </div>
    </details>
  );
}
