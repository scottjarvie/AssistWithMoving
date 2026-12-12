import Link from "next/link";
import { MessageSquareText } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * The footer's "Give us feedback" button (Law 28, Taste Lab round 2): a real,
 * bigger button in the footer's brand column rather than one more text link.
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
        "inline-flex min-h-11 items-center gap-2 rounded-md border border-primary/40 bg-primary/10 px-4 text-sm font-semibold text-foreground transition-colors hover:bg-primary/20 motion-reduce:transition-none",
        className,
      )}
    >
      <MessageSquareText className="size-4 text-primary" aria-hidden="true" />
      Give us feedback
    </Link>
  );
}
