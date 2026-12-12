/**
 * /ai/ideas — the Ideas tab of the "your AI" page family (Law 24).
 *
 * Prompts and examples to try once an assistant is connected. They moved here
 * from /ai so the Connect tab stays short; /ai#prompts and #examples send
 * people here (`FaqHashOpener`).
 */
import type { Metadata } from "next";

import { CopyTextButton } from "@/components/copy-text-button";
import { HashTargetSettler } from "@/components/hash-target-settler";
import { MovingExamples } from "@/components/landing/moving-examples";
import { PublicBand, PublicPageChrome } from "@/components/public-page-chrome";
import { AiFamilyTabs } from "@/components/ai-family-tabs";
import { AiHeroVisual } from "../ai-page-sections";

export const metadata: Metadata = {
  title: "Ideas for your AI",
  description:
    "Prompts to try with the AI you connected to Assist With Moving: inventory from photos, sale listings, move-day checklists and more.",
};

/** Sections that `/ai#…` bookmarks and direct links point at. */
const IDEAS_SECTIONS = ["prompts", "moving-examples"] as const;

const examplePrompts = [
  "Create a move from Nashua, New Hampshire to Tucson, Arizona with my Ram truck, Toyota Tundra, trailer, and moving company shipment.",
  "Add these photos as inventory in the Den. Estimate obvious fields, choose confidence from the evidence, and tell me what needs measuring later.",
  "Add this packed office box with these photos, dimensions, weight, and the contents I describe.",
  "Find everything marked sell and draft Facebook Marketplace titles, descriptions, price ranges, and research notes.",
  "Build a move-day checklist for unboxed, fragile, high-value, first-night, or personal-transport items.",
];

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
          <ul className="mt-6 grid gap-3">
            {examplePrompts.map((prompt, index) => (
              <li
                key={prompt}
                className="flex items-start justify-between gap-3 rounded-xl border border-border bg-card p-4"
              >
                <blockquote className="min-w-0 text-sm leading-6">“{prompt}”</blockquote>
                <CopyTextButton
                  text={prompt}
                  label="Copy"
                  ariaLabel={`Copy idea ${index + 1}`}
                  iconOnly="phone"
                  className="min-h-11"
                />
              </li>
            ))}
          </ul>
        </section>
      </div>
      <PublicBand>
        <MovingExamples />
      </PublicBand>
    </PublicPageChrome>
  );
}
