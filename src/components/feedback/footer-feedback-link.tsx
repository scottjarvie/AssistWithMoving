import Link from "next/link";
import { ArrowRight, MessageSquareText } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * The footer's "Give us feedback" block (Laws 28 and 34): the first thing in
 * the footer, ahead of the link groups and the support desk line.
 * It is a Next link to /feedback, kept apart from `moving-feedback.tsx` so
 * public pages link to /feedback without downloading the Feedback Kit form,
 * dialog and stylesheet. Prefetch stays off: prefetching /feedback would pull
 * the kit back in as soon as the footer scrolls into view.
 */
export function FooterFeedbackLink({ className = "" }: { className?: string }) {
  return (
    <Link
      href="/feedback"
      prefetch={false}
      className={cn(
        "group flex min-h-14 items-center gap-3 rounded-lg bg-status-ok/10 px-4 py-3 text-foreground transition-colors hover:bg-status-ok/20 motion-reduce:transition-none",
        className,
      )}
    >
      <MessageSquareText className="size-6 shrink-0 text-status-ok" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block text-base font-semibold">Give us feedback</span>
        {/* A nudge for the eye; the link's name stays short. */}
        <span className="block text-xs text-muted-foreground" aria-hidden="true">
          We make the site better with your feedback
        </span>
      </span>
      <ArrowRight className="size-4 shrink-0 text-status-ok" aria-hidden="true" />
    </Link>
  );
}
