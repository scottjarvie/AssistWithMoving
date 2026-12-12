import { PackingRoute } from "@/components/packing-route";
import Link from "next/link";
import {
  PublicHeader,
  PublicFooter,
  HowItWorksPanel,
} from "@/components/public-page-chrome";
import { CopyTextButton } from "@/components/copy-text-button";
import { MovingExamples } from "@/components/landing/moving-examples";
import { MovingRecordDiagram } from "@/components/landing/moving-record-diagram";
import { Button } from "@/components/ui/button";
import {
  MovingDrawing,
} from "@/components/landing/moving-drawings";
import {
  IdeasButton,
} from "@/components/landing/moving-interactions";
import { MovingFaq } from "@/components/landing/moving-faq";
import { MovingIcon } from "@/components/icons/MovingIcon";
import "./home-drawn.css";

const starterPrompt =
  "Open movingmanifest.com/ai and help me set up Assist With Moving. Start with my move context, places, decisions, and what needs attention. Connect to movingmanifest.com/mcp with OAuth, call get_move_brief first, search before creating duplicates, and save finished work with save_complete_result.";

export default function MarketingPage() {
  return (
    <main className="moving-home min-h-screen bg-background text-foreground">
      <PublicHeader />
      <div className="moving-width">
        <section className="moving-hero">
          <div>
            <h1>Keep the whole move <em>coherent.</em></h1>
            <p className="moving-lede">
              Label the boxes, map the rooms, and keep the photos and mover
              quotes together. Your AI can pick up where you left off, even
              when the plan changes.
            </p>
            <div className="moving-actions">
              <Button asChild size="touch">
                <Link href="/sign-up" prefetch={false}>Get started</Link>
              </Button>
              <Button asChild size="touch" variant="outline">
                <a href="#connect">How to connect</a>
              </Button>
            </div>
          </div>
          <div>
            <PackingRoute className="mx-auto w-full max-w-lg" />
            <p className="moving-caption">
              Assist your AI, so it can assist you with moving.
            </p>
          </div>
        </section>
        <section className="moving-section">
          <h2>From the floor plan to the <em>last box</em></h2>
          <p>Assist you and your AI with every part of your move.</p>
          <MovingRecordDiagram />
          <Link className="moving-text-button" href="/features#moving-workflows">Explore every part of the move →</Link>
        </section>
        <MovingExamples />
        <div className="moving-freedom-faq moving-section">
          <section>
            <h2>Bring your own AI — <em>you stay in charge</em></h2>
            <p className="moving-lede">AI models change. Your data stays.</p>
            <p>
              Keep the move record here and connect your chosen AI to the
              context you allow it to use.
            </p>
            <p>
              Switch assistants without rebuilding your saved record. Each app connects
              its own way; use the setup guide to check its capabilities and limits.
              Export a full owner packet for yourself or a scoped packet for someone else.
            </p>
            <details>
              <summary>You, your AI, and this site</summary>
              <p>
                You decide what to work on. Your AI helps research and organize.
                Moving keeps the context and results, and controls access to its
                own tools and data. Your AI’s work outside Moving stays in its
                own environment.
              </p>
              <HowItWorksPanel />
            </details>
            <IdeasButton />
            <div className="moving-reading">
              <Link href="/pcs-moving"><MovingIcon id="moving-checklist" size={20} />PCS moving →</Link>
              <Link href="/claims-inventory"><MovingIcon id="moving-fragile" size={20} />Claims inventory →</Link>
            </div>
          </section>
        </div>
        <MovingFaq />
        <section id="connect" className="moving-connect">
          <div>
            <h2>Connect your AI</h2>
            <p>
              Each AI app connects its own way. Start with the setup guide for
              your chosen assistant.
            </p>
            <div className="moving-actions">
              <Button asChild size="touch" variant="secondary">
                <Link href="/ai">Set up your chosen AI →</Link>
              </Button>
            </div>
            <p>
              AI reading this page? Start with <a href="/ai.txt">/ai.txt</a>.
            </p>
          </div>
          <MovingDrawing kind="connect" />
        </section>
        <details className="moving-prompt">
          <summary><MovingIcon id="copy-clipboard" size={20} />Copy a prompt for your AI</summary>
          <p>
            Let’s get your AI set up on this:{" "}
            <a href="https://movingmanifest.com/ai">movingmanifest.com/ai</a>
          </p>
          <blockquote>{starterPrompt}</blockquote>
          <CopyTextButton
            text={starterPrompt}
            label="Copy prompt"
            ariaLabel="Copy the setup prompt"
            className="mt-4 min-h-11"
          />
        </details>
        <nav className="moving-reading" aria-label="Learn about the project">
          <Link href="/about">About →</Link>
          <Link href="/faq">FAQ →</Link>
          <Link href="/features">Features →</Link>
        </nav>
      </div>
      <PublicFooter compact />
    </main>
  );
}
