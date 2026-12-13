import { PackingRoute } from "@/components/packing-route";
import Link from "next/link";
import type { Metadata } from "next";
import { ArrowRight, ShieldCheck } from "lucide-react";

import { PublicBand, PublicPageChrome } from "@/components/public-page-chrome";
import { supportDesk, supportDeskUrl } from "@/lib/support";

export const metadata: Metadata = {
  title: "FAQ",
  description:
    "Honest answers about Assist With Moving: what it is, accounts, privacy, the bring-your-own AI assistant model, military PCS use, exports, pricing, and affiliation.",
};

import { MovingFaq } from "@/components/landing/moving-faq";

export default function FaqPage() {
  return (
    <PublicPageChrome
      title={<>Frequently Asked <em>Questions</em></>}
      visual={<PackingRoute className="mx-auto hidden w-full max-w-sm self-center lg:block" />}
      description="Who can see the photos? What goes in a mover packet? Find out how your move records work, from the first carton to the final handoff."
      primaryAction={{ href: "/features", label: "See the features" }}
      secondaryAction={{ href: "/ai", label: "How AI assistants help" }}
    >
      <PublicBand><MovingFaq standalone /></PublicBand>

      <PublicBand>
        <div className="rounded-md border border-primary/25 bg-primary/5 p-5">
          <div className="flex items-center gap-2 text-sm font-medium">
            <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
            Still have a question?
          </div>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            The feature, AI, and privacy pages go deeper than this list. If you
            want to see how your assistant connects or how packets stay scoped
            to each recipient, those are the best next reads. If the answer is
            not written down anywhere, check the {supportDesk.name} for its
            current intake status before preparing a request. The Support page
            on this site sends a message to the same desk.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <a
              href={supportDeskUrl("home")}
              className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-muted/40"
            >
              Support desk
              <ArrowRight className="size-4 text-primary" aria-hidden="true" />
            </a>
            <Link
              href="/features"
              className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-muted/40"
            >
              Features
              <ArrowRight className="size-4 text-primary" aria-hidden="true" />
            </Link>
            <Link
              href="/privacy"
              className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-muted/40"
            >
              Privacy
              <ArrowRight className="size-4 text-primary" aria-hidden="true" />
            </Link>
            <Link
              href="/ai"
              className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-muted/40"
            >
              AI assistants
              <ArrowRight className="size-4 text-primary" aria-hidden="true" />
            </Link>
            <Link
              id="moving-examples"
              href="/ai/ideas"
              className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-muted/40"
            >
              Prompts to try
              <ArrowRight className="size-4 text-primary" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </PublicBand>
    </PublicPageChrome>
  );
}
