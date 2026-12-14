import { MovingFeedbackForm } from "./moving-feedback";
import { PublicHeader, PublicFooter } from "@/components/public-page-chrome";

export function FeedbackPage({ page }: { page: "feedback" | "support" }) {
  return (
    <main>
      <PublicHeader />
      <section className="mx-auto max-w-2xl px-4 py-6">
        <h1 className="manifest-title mb-6">
          {page === "feedback" ? <>Send <em>feedback</em></> : <>Get <em>help</em></>}
        </h1>
        <MovingFeedbackForm routeKey={page} />
      </section>
      <PublicFooter feedback={false} />
    </main>
  );
}
