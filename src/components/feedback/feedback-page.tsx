import { KeyRound, MessageSquareText, ReceiptText } from "lucide-react";

import { MovingFeedbackForm } from "@/components/feedback/moving-feedback";
import { FeatureGrid, PublicBand, PublicPageChrome } from "@/components/public-page-chrome";
import { supportDesk, supportDeskUrl } from "@/lib/support";
import { FEEDBACK_SUPPORT_EMAIL } from "../../../shared/feedback";

const pages = {
  feedback: {
    eyebrow: "Feedback",
    title: "Tell us what to fix or build next.",
    description:
      "Report a bug, suggest an idea, or ask a question. Your message goes to the Assist With Life support desk, labelled as coming from Assist With Moving.",
    formTitle: "Send feedback",
    primaryAction: { href: "/support", label: "Get help instead" },
  },
  support: {
    eyebrow: "Support",
    title: "Get help with Assist With Moving.",
    description:
      "Ask a question or report a problem with your move workspace. Add a reply email if you would like an answer by email.",
    formTitle: "Ask for help",
    primaryAction: { href: supportDeskUrl("home"), label: `Open the ${supportDesk.name}`, navigation: "document" as const },
  },
} as const;

const notes = [
  {
    title: "A reference number",
    copy: "Each message you send returns a reference. Keep it if you want to follow up.",
    icon: ReceiptText,
  },
  {
    title: "Signed in or not",
    copy: "Anyone can write. If you are signed in, the message is linked to your account so the desk can find you. Your move records are never attached.",
    icon: MessageSquareText,
  },
  {
    title: "Keep secrets out",
    copy: "Leave out passwords, API keys, serial numbers and anything else private. Nobody at the desk will ask for them.",
    icon: KeyRound,
  },
];

export function FeedbackPage({ page }: { page: keyof typeof pages }) {
  const copy = pages[page];
  return (
    <PublicPageChrome
      eyebrow={copy.eyebrow}
      title={copy.title}
      description={copy.description}
      primaryAction={copy.primaryAction}
      secondaryAction={{ href: "/faq", label: "Read the FAQ" }}
      visual={
        <section
          aria-labelledby={`${page}-form-title`}
          className="min-w-0 rounded-md border border-border bg-card p-4 shadow-xl shadow-black/25 sm:p-6"
        >
          <h2 id={`${page}-form-title`} className="mb-4 text-lg font-semibold">
            {copy.formTitle}
          </h2>
          <MovingFeedbackForm routeKey={page} />
        </section>
      }
    >
      <PublicBand>
        <FeatureGrid cards={notes} />
        <p className="mt-6 max-w-3xl text-sm leading-6 text-muted-foreground">
          If the form cannot send, email{" "}
          <a
            href={`mailto:${FEEDBACK_SUPPORT_EMAIL}`}
            className="text-foreground underline underline-offset-4 hover:text-primary"
          >
            {FEEDBACK_SUPPORT_EMAIL}
          </a>
          , the shared address for every Assist With product. The{" "}
          <a
            href={supportDeskUrl("home")}
            className="text-foreground underline underline-offset-4 hover:text-primary"
          >
            {supportDesk.name}
          </a>{" "}
          shows its current intake status.
        </p>
      </PublicBand>
    </PublicPageChrome>
  );
}
