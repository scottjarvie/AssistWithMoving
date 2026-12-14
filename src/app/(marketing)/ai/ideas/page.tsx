/**
 * /ai/ideas — the Ideas tab of the "your AI" page family (Law 24).
 *
 * Prompts and examples to try once an assistant is connected. They moved here
 * from /ai so the Connect tab stays short; /ai#prompts and #examples send
 * people here (`FaqHashOpener`).
 */
import type { Metadata } from "next";

import { HashTargetSettler } from "@/components/hash-target-settler";
import { MovingIdeas } from "@/components/landing/moving-ideas";
import { PublicHeader, PublicFooter } from "@/components/public-page-chrome";
import { AiFamilyTabs } from "@/components/ai-family-tabs";

export const metadata: Metadata = {
  title: "Ideas for your AI",
  description:
    "Prompts to try with the AI you connected to Assist With Moving: inventory from photos, sale listings, move-day checklists and more.",
};

/** Sections that `/ai#…` bookmarks and direct links point at. */
const IDEAS_SECTIONS = ["prompts", "moving-examples"] as const;

export default function AiIdeasPage() {
  return (
    <main>
      <PublicHeader />
      <div className="mx-auto w-full max-w-4xl space-y-4 px-4 pb-8 sm:px-6">
        <HashTargetSettler ids={IDEAS_SECTIONS} />
        <h1 className="manifest-title">Ideas for <em>your AI</em></h1>
        <AiFamilyTabs current="ideas" />
        <section id="prompts">
          <div id="moving-examples"><MovingIdeas /></div>
        </section>
      </div>
      <PublicFooter />
    </main>
  );
}
