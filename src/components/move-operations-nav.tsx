"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CircleHelp,
  ClipboardCheck,
  Footprints,
  Inbox,
  LayoutDashboard,
  PencilRuler,
  Truck,
  CalendarClock,
  Settings2,
} from "lucide-react";

import { useOptionalMoveWorkspace } from "@/components/move-workspace-context";
import { cn } from "@/lib/utils";

type OperationLink = {
  segment: string | null; // null = the move config page (index)
  label: string;
  icon: typeof Truck;
  group: "config" | "operations";
};

const OPERATION_LINKS: OperationLink[] = [
  { segment: null, label: "Summary", icon: LayoutDashboard, group: "config" },
  {
    segment: "overview",
    label: "Questions",
    icon: CircleHelp,
    group: "config",
  },
  {
    segment: "configure",
    label: "Configure",
    icon: Settings2,
    group: "config",
  },
  {
    segment: "load-plan",
    label: "Load Plan",
    icon: Truck,
    group: "operations",
  },
  {
    segment: "plan",
    label: "Floor plan",
    icon: PencilRuler,
    group: "operations",
  },
  {
    segment: "move-day",
    label: "Move Day",
    icon: CalendarClock,
    group: "operations",
  },
  {
    segment: "packets",
    label: "Packets",
    icon: ClipboardCheck,
    group: "operations",
  },
  {
    segment: "queue",
    label: "Queue",
    icon: Inbox,
    group: "operations",
  },
  {
    segment: "walkthrough",
    label: "Walkthrough",
    icon: Footprints,
    group: "operations",
  },
];

export function MoveOperationsNav() {
  const workspace = useOptionalMoveWorkspace();
  const pathname = usePathname() ?? "";
  const moveId = workspace?.moveId ?? null;
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = strip.current;
    const current = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav && current && nav.scrollWidth > nav.clientWidth) {
      nav.scrollLeft =
        current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2;
    }
  }, [moveId, pathname]);

  if (!moveId) {
    return null;
  }

  const base = `/app/moves/${moveId}`;
  const operations = OPERATION_LINKS.filter((l) => l.group === "operations");
  const configLinks = OPERATION_LINKS.filter((l) => l.group === "config");

  const isActive = (segment: string | null) => {
    if (segment === null) {
      // Summary = the move index exactly (plus its own hash, no sub-route).
      return pathname === base || pathname === `${base}/`;
    }
    return pathname.startsWith(`${base}/${segment}`);
  };

  const renderLink = (link: OperationLink) => {
    const href = link.segment === null ? base : `${base}/${link.segment}`;
    const active = isActive(link.segment);
    const Icon = link.icon;
    return (
      <Link
        key={link.label}
        href={href}
        aria-label={link.label}
        title={link.label}
        aria-current={active ? "page" : undefined}
        className={cn(
          "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors sm:px-1.5",
          active
            ? "bg-sidebar-accent text-sidebar-accent-foreground"
            : "text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        <Icon className="size-4" aria-hidden="true" />
        <span className={active ? undefined : "hidden sm:inline"}>
          {link.label}
        </span>
      </Link>
    );
  };

  return (
    <nav
      ref={strip}
      aria-label="Move operations"
      className="relative -mx-4 flex items-center gap-1 overflow-x-auto border-b border-border px-2 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
    >
      {configLinks.map(renderLink)}
      <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true" />
      {operations.map(renderLink)}
    </nav>
  );
}
