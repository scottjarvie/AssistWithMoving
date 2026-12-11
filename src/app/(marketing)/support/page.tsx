import type { Metadata } from "next";

import { FeedbackPage } from "@/components/feedback/feedback-page";

export const metadata: Metadata = {
  title: "Support",
  description: "Get help with Assist With Moving. Add a reply email to get an answer by email.",
};

export default function Page() {
  return <FeedbackPage page="support" />;
}
