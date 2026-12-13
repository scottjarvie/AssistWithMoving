"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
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

// The move detail surface has two groups: the move's own pages (Summary index +
// Configure forms) and Operations (Load Plan / Plan / Move Day / Packets /
// Queue — real move-scoped operations that are not part of the global nav). The
// "Queue" slot replaced the confusing "AI Review" tab (MOVE-311); secondary
// surfaces such as AI Review and Overview stay as contextual page links.
const OPERATION_LINKS: OperationLink[] = [
  { segment: null, label: "Summary", icon: LayoutDashboard, group: "config" },
  { segment: "configure", label: "Configure", icon: Settings2, group: "config" },
  { segment: "load-plan", label: "Load Plan", icon: Truck, group: "operations" },
  { segment: "plan", label: "Plan", icon: PencilRuler, group: "operations" },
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
        aria-current={active ? "page" : undefined}
        className={cn(
          "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors",
          active
            ? "bg-sidebar-accent text-sidebar-accent-foreground"
            : "text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        <Icon className="size-4" aria-hidden="true" />
        {link.label}
      </Link>
    );
  };

  return (
    <nav
      aria-label="Move operations"
      className="-mx-4 flex items-center gap-1 overflow-x-auto border-b border-border px-2 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
    >
      {configLinks.map(renderLink)}
      <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true" />
      {operations.map(renderLink)}
    </nav>
  );
}
