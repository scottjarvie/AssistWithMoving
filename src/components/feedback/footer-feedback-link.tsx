import Link from "next/link";
import { ArrowRight, MessageSquareText } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * The footer's "Give us feedback" block (Laws 28 and 34): ahead of the
 * footer's link groups. Its subline is also the footer's only "need help?"
 * line (Law 41); the support desk itself is a link in the Help column.
 * It is a Next link to /feedback, kept apart from `moving-feedback.tsx` so
 * public pages link to /feedback without downloading the Feedback Kit form,
 * dialog and stylesheet. Prefetch stays off: prefetching /feedback would pull
 * the kit back in as soon as the footer scrolls into view.
 */
export function FooterFeedbackLink({ className = "" }: { className?: string }) {
  return (
    <Link
      href="/feedback"
      aria-label="Give us feedback"
      aria-describedby="footer-feedback-help"
      prefetch={false}
      className={cn(
        "group flex min-h-14 items-center gap-3 rounded-lg bg-status-ok/10 px-4 py-3 text-foreground transition-colors hover:bg-status-ok/20 motion-reduce:transition-none",
        className,
      )}
    >
      <MessageSquareText className="size-6 shrink-0 text-status-ok" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block text-base font-semibold">Give us feedback</span>
        {/* The link's name stays short; this is its description. */}
        <span id="footer-feedback-help" className="block text-xs text-muted-foreground">
          Need help or have an idea? Write to us.
        </span>
      </span>
      <ArrowRight className="size-4 shrink-0 text-status-ok" aria-hidden="true" />
    </Link>
  );
}
