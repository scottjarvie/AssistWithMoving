/**
 * The "your AI" page family's one tab strip: Connect · Your connection · Ideas.
 *
 * Law 24 (Taste Lab round 2): the human side of "your AI" is three short pages
 * — connect it, manage it, get ideas for it. The AI's own briefing is /ai.txt.
 * Each tab is a real URL (`/ai`, `/settings/ai`, `/ai/ideas`), so Back, a
 * refresh and a shared link all land where they should, with or without
 * JavaScript. On a phone the three tabs fill the row as one segmented
 * control; from `sm` up it sizes to fit.
 */
import Link from "next/link";

import { cn } from "@/lib/utils";

export type AiFamilyTab = "connect" | "connection" | "ideas";

export const AI_FAMILY_TABS = [
  { key: "connect", label: "Connect", href: "/ai" },
  { key: "connection", label: "Your connection", href: "/settings/ai" },
  { key: "ideas", label: "Ideas", href: "/ai/ideas" },
] as const;

export function AiFamilyTabs({
  current,
  className,
}: {
  current: AiFamilyTab;
  className?: string;
}) {
  return (
    <nav aria-label="Your AI" className={cn("w-full sm:w-auto", className)}>
      <ul className="flex w-full gap-1 rounded-full border border-border bg-muted/60 p-1 sm:inline-flex sm:w-auto">
        {AI_FAMILY_TABS.map((tab) => {
          const selected = tab.key === current;
          return (
            <li key={tab.key} className="flex flex-auto sm:flex-none">
              <Link
                prefetch={false}
                href={tab.href}
                aria-current={selected ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 w-full items-center justify-center whitespace-nowrap rounded-full px-2 min-[375px]:px-3 text-sm font-semibold transition-colors motion-reduce:transition-none sm:px-5",
                  selected
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-card hover:text-foreground",
                )}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
