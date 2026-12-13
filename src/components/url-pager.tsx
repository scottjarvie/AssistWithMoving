"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { MouseEvent, ReactNode } from "react";

import { Pagination } from "@/components/tasteKit/TasteKit";
import {
  pageCount,
  pageHref,
  parsePageParam,
} from "@/components/tasteKit/contract";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The page this address asks for, from 1. */
export function useUrlPage(pageParam = "page") {
  return parsePageParam(useSearchParams()?.get(pageParam));
}

/** Changing page brings the list's first row into view. */
function showList(event: MouseEvent, listId: string) {
  if (event.metaKey || event.ctrlKey || event.shiftKey) return;
  document.getElementById(listId)?.scrollIntoView({ block: "start" });
}

/**
 * What a list shows in place of rows when its address asks for a page that is
 * not there: an old link, or a page whose last row was just handled. It says so
 * and links back, rather than showing another page's rows or an empty state.
 */
export function PastEndNotice({
  page,
  last,
  total,
  listId,
  pageParam = "page",
  className,
  children,
  action,
}: {
  /** The page the address asks for. */
  page: number;
  /** The last page that has rows. */
  last: number;
  /** Rows in this view, when known. */
  total?: number;
  listId: string;
  pageParam?: string;
  className?: string;
  /** Replaces the usual explanation. */
  children?: ReactNode;
  /** A button beside the links. */
  action?: ReactNode;
}) {
  const pathname = usePathname() ?? "";
  const search = useSearchParams()?.toString() ?? "";
  const link = (target: number, label: string) => (
    <Button asChild variant="outline" size="touch">
      <Link
        href={pageHref(pathname, search, target, pageParam)}
        prefetch={false}
        scroll={false}
        onClick={(event) => showList(event, listId)}
      >
        {label}
      </Link>
    </Button>
  );
  return (
    <div className={cn("space-y-3 py-4", className)}>
      <p role="status" className="text-sm text-muted-foreground">
        {children ?? (
          <>
            Page {page.toLocaleString("en-US")} is past the end.{" "}
            {total === 0
              ? "This view is empty right now."
              : last > 1
                ? `This view has ${last.toLocaleString("en-US")} pages.`
                : "Everything in this view is on page 1."}
          </>
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        {action}
        {page > 1 ? link(1, "Go to page 1") : null}
        {last > 1 && last !== page
          ? link(last, `Go to page ${last.toLocaleString("en-US")}`)
          : null}
      </div>
    </div>
  );
}

/**
 * The shared pager (Taste Law 33) wired to this site's router. Every page has
 * its own address, so Back, reload and sharing all work; whatever filters the
 * address already holds stay on each link. The kit's pager clamps, so a page
 * past a known end gets the notice above instead.
 */
export function UrlPager({
  page,
  pageSize,
  total,
  shown,
  hasNext,
  label,
  listId,
  pageParam = "page",
  className,
}: {
  page: number;
  pageSize: number;
  /** Leave out when the true total is not known; the pager then says only what is shown. */
  total?: number;
  shown?: number;
  hasNext?: boolean;
  label: string;
  /** The list's id: changing page brings its first row into view. */
  listId: string;
  pageParam?: string;
  className?: string;
}) {
  const pathname = usePathname() ?? "";
  const search = useSearchParams()?.toString() ?? "";
  if (total !== undefined && page > pageCount(total, pageSize)) {
    return (
      <PastEndNotice
        page={page}
        last={pageCount(total, pageSize)}
        total={total}
        listId={listId}
        pageParam={pageParam}
        className={className}
      />
    );
  }
  return (
    <Pagination
      page={page}
      pageSize={pageSize}
      total={total}
      shown={shown}
      hasNext={hasNext}
      pathname={pathname}
      search={search}
      pageParam={pageParam}
      label={label}
      className={className}
      renderLink={({ href, children, ...props }) => (
        <Link
          href={href}
          prefetch={false}
          scroll={false}
          onClick={(event) => showList(event, listId)}
          {...props}
        >
          {children}
        </Link>
      )}
    />
  );
}
