"use client";

import { useId, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Globe, Menu, MessageSquareText } from "lucide-react";

import { AppearanceRow } from "@/components/appearance-row";
import { FamilySurface } from "@/components/family-surface";
import { siteLinks } from "@/components/site-links";

// Keep the existing Radix dialog, including its native Feedback dialog guard.
// Account content mounts only on open, so the admin check stays on demand.
export function SiteMenu({ account, defaultOpen, guestActions }: {
  account?: {
    avatar: ReactNode;
    label: string;
    content: (close: () => void) => ReactNode;
  };
  defaultOpen?: boolean;
  guestActions?: ReactNode;
}) {
  return (
    <FamilySurface
      label={account?.label ?? "Open navigation menu"}
      title={account ? "Site and account" : "Site menu"}
      trigger={account?.avatar ?? <Menu className="size-5" aria-hidden="true" />}
      defaultOpen={defaultOpen}
    >
      {account?.content ?? (close => (
        <>
          <SiteLinks close={close} />
          <div className="account-links account-role">
            <Link href="/feedback" prefetch={false} onClick={close}>
              <MessageSquareText aria-hidden="true" />Give us feedback
            </Link>
          </div>
          <AppearanceRow />
          <div className="account-links account-role grid-cols-2">
            {guestActions ?? <>
              <Link href="/sign-in" prefetch={false} onClick={close}>Sign in</Link>
              <Link href="/sign-up" prefetch={false} onClick={close}>Create account</Link>
            </>}
          </div>
        </>
      ))}
    </FamilySurface>
  );
}

/** Guests see all links. In the workspace the same links fold into one row. */
export function SiteLinks({ close, collapsible = false }: { close: () => void; collapsible?: boolean }) {
  const pathname = usePathname();
  const id = useId();
  const active = siteLinks.find(({ href }) => pathname === href || pathname.startsWith(href + "/"));
  const [expanded, setExpanded] = useState(!collapsible || Boolean(active));

  return (
    <>
      {collapsible && (
        <button type="button" className="site-links-toggle" aria-expanded={expanded}
          aria-controls={id} onClick={() => setExpanded(!expanded)}>
          <Globe aria-hidden="true" />Site links
          <ChevronDown aria-hidden="true" className={expanded ? "ml-auto rotate-180" : "ml-auto"} />
        </button>
      )}
      <nav id={id} aria-label="Site links" hidden={!expanded}>
        {expanded && (
          <div className="account-links grid-cols-2">
            {siteLinks.map(link => (
              <Link key={link.href} href={link.href} prefetch={false} onClick={close}
                aria-current={link === active ? (pathname === link.href ? "page" : "location") : undefined}>
                {collapsible && link.href === "/ai" ? "AI setup guide" : link.label}
              </Link>
            ))}
          </div>
        )}
      </nav>
    </>
  );
}
