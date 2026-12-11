"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

import { FeedbackForm, FeedbackUserMenuButton } from "@/components/feedbackKit/FeedbackModal";
import { FEEDBACK_PRODUCT_ID, FEEDBACK_SUPPORT_EMAIL, type FeedbackRouteKey } from "../../../shared/feedback";
import "./moving-feedback.css";

/**
 * The account-menu Feedback row. The synced kit button opens a native modal
 * dialog nested inside the menu; `FamilySurface` keeps the menu (and so this
 * row and the person's draft) mounted until that dialog closes.
 */
export function AccountFeedbackItem() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The kit's trigger accepts a class only; announce that it opens a dialog.
    root.current?.querySelector(":scope > button")?.setAttribute("aria-haspopup", "dialog");
  }, []);
  return (
    <div ref={root} className="account-feedback-item">
      <FeedbackUserMenuButton
        sourceProductId={FEEDBACK_PRODUCT_ID}
        sourceRouteKey="account-menu"
        supportEmail={FEEDBACK_SUPPORT_EMAIL}
        triggerClassName="account-feedback-trigger"
      />
    </div>
  );
}

/** The on-page form for /feedback and /support. */
export function MovingFeedbackForm({ routeKey }: { routeKey: Extract<FeedbackRouteKey, "feedback" | "support"> }) {
  return (
    <FeedbackForm
      sourceProductId={FEEDBACK_PRODUCT_ID}
      sourceRouteKey={routeKey}
      initialKind={routeKey === "support" ? "support" : "general"}
      supportEmail={FEEDBACK_SUPPORT_EMAIL}
    />
  );
}

/**
 * The footer's Feedback link, styled like the links beside it. It carries the
 * kit's `feedback-link` class like the kit's own footer link, but is a Next
 * link so it navigates client-side like every other in-app footer link.
 */
export function FooterFeedbackLink({ className = "" }: { className?: string }) {
  return <Link href="/feedback" className={`feedback-link footer-feedback-link ${className}`}>Feedback</Link>;
}
