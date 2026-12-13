/**
 * /ai/ideas — the Ideas tab of the "your AI" page family (Law 24).
 *
 * Prompts and examples to try once an assistant is connected. They moved here
 * from /ai so the Connect tab stays short; /ai#prompts and #examples send
 * people here (`FaqHashOpener`).
 */
import type { Metadata } from "next";

import { HashTargetSettler } from "@/components/hash-target-settler";
import { movingParts } from "@/components/landing/moving-content";
import { MovingPromptLadder } from "@/components/landing/moving-prompt-ladder";
import { moreMovingPrompts, movingPrompts } from "@/components/landing/moving-prompts";
import { PublicPageChrome } from "@/components/public-page-chrome";
import { AiFamilyTabs } from "@/components/ai-family-tabs";
import { AiHeroVisual } from "../ai-page-sections";

export const metadata: Metadata = {
  title: "Ideas for your AI",
  description:
    "Prompts to try with the AI you connected to Assist With Moving: inventory from photos, sale listings, move-day checklists and more.",
};

/** Sections that `/ai#…` bookmarks and direct links point at. */
const IDEAS_SECTIONS = ["prompts", "moving-examples"] as const;

export default function AiIdeasPage() {
  return (
    <PublicPageChrome
      title={<>Bring your own AI — <em>you stay in charge</em></>}
      description="Use the assistant you already have. It keeps your room measurements, packing photos and decisions together, and you can limit or revoke it any time."
      primaryAction={{ href: "/ai/start", label: "Start AI setup" }}
      secondaryAction={{ href: "/ai", label: "Connect your AI" }}
      visual={<AiHeroVisual />}
    >
      <div className="mx-auto w-full max-w-4xl space-y-6 px-4 pt-8 sm:px-6 lg:px-8">
        <HashTargetSettler ids={IDEAS_SECTIONS} />
        <AiFamilyTabs current="ideas" />
        <section id="prompts" aria-labelledby="prompts-title">
          <h2 id="prompts-title" className="manifest-title">
            Things to <em>ask</em>
          </h2>
          <MovingPromptLadder
            label="Things to ask"
            prompts={[...movingPrompts, ...moreMovingPrompts].sort((a, b) => a.level - b.level)}
          />
        </section>
        <section id="moving-examples" aria-labelledby="moving-examples-title" className="pb-8">
          <h2 id="moving-examples-title" className="manifest-title">
            For every <em>part of the move</em>
          </h2>
          <MovingPromptLadder label="One prompt for every part of the move" prompts={[...movingParts].sort((a, b) => a.level - b.level)} />
        </section>
      </div>
    </PublicPageChrome>
  );
}
