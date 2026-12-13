"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

import { Pagination } from "@/components/tasteKit/TasteKit";
import { parsePageParam } from "@/components/tasteKit/contract";

/** The page this address asks for, from 1. */
export function useUrlPage(pageParam = "page") {
  return parsePageParam(useSearchParams()?.get(pageParam));
}

/**
 * The shared pager (Taste Law 33) wired to this site's router. Every page has
 * its own address, so Back, reload and sharing all work; whatever filters the
 * address already holds stay on each link.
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
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey) return;
            document.getElementById(listId)?.scrollIntoView({ block: "start" });
          }}
          {...props}
        >
          {children}
        </Link>
      )}
    />
  );
}
