"use client";

import { Component, type ReactNode } from "react";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useMoveWorkspace } from "@/components/move-workspace-context";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ClipboardList,
  Inbox,
  PackageCheck,
  Truck,
  Warehouse,
  type LucideIcon,
} from "lucide-react";

import { globalNavItems, type GlobalNavItem } from "@/lib/workspace-nav-items";
import { isGlobalNavActive } from "@/lib/workspace-nav";
import { cn } from "@/lib/utils";

const navIcons = {
  moves: Truck,
  movableUnits: PackageCheck,
  items: ClipboardList,
  spacesTransport: Warehouse,
  queue: Inbox,
} satisfies Record<GlobalNavItem["iconKey"], LucideIcon>;

export function WorkspaceNav({
  variant = "sidebar",
  countsEnabled = false,
}: {
  variant?: "sidebar" | "mobile";
  countsEnabled?: boolean;
}) {
  const pathname = usePathname();
  const mobile = variant === "mobile";

  return (
    <nav
      aria-label="Primary"
      className={cn(mobile ? "grid grow grid-cols-5" : "space-y-1")}
    >
      {globalNavItems.map((item) => {
        const Icon = navIcons[item.iconKey];
        const active = isGlobalNavActive(pathname, item.match);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center text-sm transition-colors",
              mobile
                ? "relative h-14 min-w-0 flex-col justify-center gap-1 px-0.5 text-[0.65rem] leading-none text-muted-foreground"
                : "h-11 gap-3 rounded-md px-3 text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
              active &&
                (mobile
                  ? "text-foreground"
                  : "bg-sidebar-accent text-sidebar-accent-foreground"),
            )}
          >
            <Icon
              className={cn(mobile ? "size-5" : "size-4")}
              aria-hidden="true"
            />
            {/* Pass undefined (not cn(false) → "") so the server and client
                render the same — an empty-string className hydrates as null on
                the server and "" on the client, which React flags. */}
            <span className={mobile ? "max-w-full truncate" : undefined}>
              {mobile ? (item.shortLabel ?? item.label) : item.label}
            </span>
            {item.iconKey === "queue" && countsEnabled ? (
              <QueueNavCounts mobile={mobile} />
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

function QueueNavCounts({ mobile }: { mobile: boolean }) {
  const { householdId, moveId } = useMoveWorkspace();
  return householdId && moveId ? (
    <QueueBadgeBoundary key={`${householdId}:${moveId}`}>
      <QueueBadgeQuery
        householdId={householdId}
        moveId={moveId}
        mobile={mobile}
      />
    </QueueBadgeBoundary>
  ) : null;
}
function QueueBadgeQuery({
  householdId,
  moveId,
  mobile,
}: {
  householdId: import("../../convex/_generated/dataModel").Id<"households">;
  moveId: import("../../convex/_generated/dataModel").Id<"moves">;
  mobile: boolean;
}) {
  const counts = useQuery(api.queue.badges, { householdId, moveId });
  // Nothing waiting says nothing; in the bottom bar the counts sit beside the
  // icon so every label keeps the same line.
  return counts && (counts.suggestions || counts.needsYou) ? (
    <span
      className={cn(
        "inline-flex gap-1 text-xs tabular-nums",
        mobile && "absolute left-1/2 top-1.5 ml-3",
      )}
    >
      {counts.suggestions ? (
        <span
          className="text-muted-foreground"
          aria-label={`${counts.suggestions} AI suggestions`}
        >
          {counts.suggestions}
        </span>
      ) : null}
      {counts.needsYou ? (
        <span
          className="rounded-full bg-primary px-1 text-primary-foreground"
          aria-label={`${counts.needsYou} need your input`}
        >
          {counts.needsYou}
        </span>
      ) : null}
    </span>
  ) : null;
}

class QueueBadgeBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
