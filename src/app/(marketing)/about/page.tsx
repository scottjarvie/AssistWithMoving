import type { Metadata } from "next";
import {
  Boxes,
  Cable,
  EyeOff,
  ShieldCheck,
} from "lucide-react";

import {
  FeatureGrid,
  PublicBand,
  PublicPageChrome,
} from "@/components/public-page-chrome";
import Link from "next/link";
export const metadata: Metadata = {
  title: "About",
  description:
    "What Assist With Moving is, the principles behind it, and where the project stands. An independently built system of record for moves, designed around your own AI and private originals.",
};

const principleCards = [
  {
    title: "Bring your own AI",
    copy: "Use the assistant you already know, switch to another, or manage the move yourself.",
    icon: Cable,
  },
  {
    title: "You decide",
    copy: "Review estimates and suggested changes before relying on them. You choose what your AI can do.",
    icon: ShieldCheck,
  },
  {
    title: "Private by default",
    copy: "Choose what each person sees. A moving crew can get room names and handling notes without seeing what your belongings are worth.",
    icon: EyeOff,
  },
  {
    title: "Useful after unpacking",
    copy: "Keep photos, receipts and box lists together for a claim, a reimbursement or your next move.",
    icon: Boxes,
  },
];

export default function AboutPage() {
  return (
    <PublicPageChrome
      title={<>Why Scott built <em>Assist With Moving</em></>}
      description="After living through the mess of moving, designer and artist Scott Jarvie wanted a record he could trust long after the truck was gone. Which box held the kettle? What did the desk look like before the move? A label, a photo and a room name should be enough to find out."
    >
      <PublicBand>
        <h2 className="manifest-title mb-4">
          What we believe
        </h2>
        <FeatureGrid heading="h3" cards={principleCards} />
      </PublicBand>

      <PublicBand>
        <p className="max-w-2xl leading-7 text-muted-foreground">
          Assist With Moving is independent. It has no affiliation with movers, insurers, the military or government agencies.
        </p>
        <Link className="inline-flex min-h-11 items-center text-primary underline" href="/feedback">Questions? Write to us.</Link>
      </PublicBand>
    </PublicPageChrome>
  );
}
