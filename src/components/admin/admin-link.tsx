"use client";

import Link, { useLinkStatus } from "next/link";
import type { ComponentProps } from "react";
import { createPortal } from "react-dom";

/**
 * Admin pages are rendered on the server with prefetching off, so a section can take a few
 * seconds to arrive. Without a hint the old page just sits there, so every admin link dims
 * itself and shows a thin bar across the top of the window while its page is on the way.
 */
export function AdminLink({ children, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link {...props} prefetch={false}>
      {children}
      <AdminLinkPending />
    </Link>
  );
}

function AdminLinkPending() {
  const { pending } = useLinkStatus();
  return (
    <span className="moving-admin-pending-mark" data-pending={pending ? "" : undefined} aria-hidden="true">
      {/* Portalled so no sticky rail or header stacking context can cover it. */}
      {pending ? createPortal(<span className="moving-admin-pending" aria-hidden="true" />, document.body) : null}
    </span>
  );
}
