"use client";

import { useId, useRef } from "react";

import { FeedbackForm } from "@/components/feedbackKit/FeedbackModal";
import { FEEDBACK_PRODUCT_ID, FEEDBACK_SUPPORT_EMAIL, type FeedbackRouteKey } from "../../../shared/feedback";
import "./moving-feedback.css";

/**
 * The account-menu "Give us feedback" row (Law 28, Taste Lab round 2). It is
 * the synced kit's FeedbackModal with Moving's own label: the same trigger
 * class, the same native modal dialog nested inside the menu, and the kit's
 * own form. `FamilySurface` keeps the menu (and so this row and the person's
 * draft) mounted until that dialog closes.
 */
export function AccountFeedbackItem() {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return (
    <div className="account-feedback-item">
      <button
        type="button"
        aria-haspopup="dialog"
        className="feedback-link account-feedback-trigger"
        onClick={() => dialog.current?.showModal()}
      >
        <span>
          Give us feedback
          {/* A nudge for the eye; the button's name stays short. */}
          <small aria-hidden="true">We make the site better with your feedback</small>
        </span>
      </button>
      <dialog ref={dialog} className="feedback-dialog" aria-labelledby={titleId}>
        <div className="feedback-dialog-heading">
          <h2 id={titleId}>Give us feedback</h2>
          <button type="button" className="feedback-link" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        <FeedbackForm
          sourceProductId={FEEDBACK_PRODUCT_ID}
          sourceRouteKey="account-menu"
          supportEmail={FEEDBACK_SUPPORT_EMAIL}
        />
      </dialog>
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
