import Link from "next/link";

/**
 * The footer's Feedback link, styled like the links beside it. It carries the
 * kit's `feedback-link` class like the kit's own footer link, but is a Next
 * link so it navigates client-side like every other in-app footer link.
 *
 * It lives apart from `moving-feedback.tsx` so public pages link to /feedback
 * without downloading the Feedback Kit form, dialog and stylesheet. Where the
 * kit stylesheet is loaded (/support, /feedback), `moving-feedback.css` keeps
 * this link looking like its neighbours; elsewhere the classes match nothing
 * and the link is a plain inline footer link, which is the same look.
 * Prefetch stays off: prefetching /feedback would pull the kit back in (and
 * leave its stylesheet preloaded but unused) as soon as the footer scrolls in.
 */
export function FooterFeedbackLink({ className = "" }: { className?: string }) {
  return <Link href="/feedback" prefetch={false} className={`feedback-link footer-feedback-link ${className}`}>Feedback</Link>;
}
