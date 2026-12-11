import type { Metadata } from "next";

import { FeedbackPage } from "@/components/feedback/feedback-page";

export const metadata: Metadata = {
  title: "Feedback",
  description: "Report a bug, share an idea, or ask a question about Assist With Moving.",
};

export default function Page() {
  return <FeedbackPage page="feedback" />;
}
