import { MovingParts } from "@/components/landing/moving-interactions";
import "../home-drawn.css";
import type { Metadata } from "next";
import Link from "next/link";
import { PublicHeader, PublicFooter } from "@/components/public-page-chrome";

export const metadata: Metadata = {
  title: "Features",
  description:
    "Assist With Moving features for inventory, boxes, photo evidence, load planning, documentation packets, AI review, and API access.",
};

export default function FeaturesPage() {
  return (
    <main className="moving-home">
      <PublicHeader />
      <section id="moving-workflows" className="moving-width py-6">
        <h1 className="manifest-title">Every part of <em>the move</em></h1>
          <MovingParts />
          {/* The prompts themselves live on the Ideas tab; old #links land here. */}
          <Link id="moving-examples" className="moving-text-button" href="/ai/ideas">More ideas for your AI →</Link>
        </section>
      <PublicFooter />
    </main>
  );
}
