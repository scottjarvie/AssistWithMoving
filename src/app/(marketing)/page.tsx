import { PackingRoute } from "@/components/packing-route";
import Link from "next/link";
import { PublicHeader, PublicFooter } from "@/components/public-page-chrome";
import { CopyTextButton } from "@/components/copy-text-button";
import { MovingPromptLadder } from "@/components/landing/moving-prompt-ladder";
import { movingPrompts } from "@/components/landing/moving-prompts";
import { MovingRecordDiagram } from "@/components/landing/moving-record-diagram";
import { Button } from "@/components/ui/button";
import { MovingDrawing } from "@/components/landing/moving-drawings";
import { MovingFaq } from "@/components/landing/moving-faq";
import { MovingIcon } from "@/components/icons/MovingIcon";
import "./home-drawn.css";

const starterPrompt =
  "Open movingmanifest.com/ai and help me set up Assist With Moving. Start with my move context, places, decisions, and what needs attention. Connect to movingmanifest.com/mcp with OAuth, call get_move_brief first, search before creating duplicates, and save finished work with save_complete_result.";

// One example at each depth. More ideas has the complete set.
const homePrompts = movingPrompts.filter(
  (prompt, index) => prompt.level !== movingPrompts[index - 1]?.level,
);

export default function MarketingPage() {
  return (
    <main className="moving-home min-h-screen bg-background text-foreground">
      <PublicHeader />
      <div className="moving-width">
        <section className="moving-hero">
          <div>
            <h1>Keep the whole move <em>coherent.</em></h1>
            {/* The family promise (Law 43). */}
            <p className="moving-promise">
              Assisting your AI to assist you with moving
            </p>
            <p className="moving-lede">
              Label the boxes, map the rooms, and keep the photos and mover
              quotes together. Your AI can pick up where you left off, even
              when the plan changes.
            </p>
            <div className="moving-actions">
              <Button asChild size="touch">
                <Link href="/sign-up" prefetch={false}>Get started</Link>
              </Button>
            </div>
          </div>
          <div>
            <PackingRoute className="mx-auto w-full max-w-lg" />
          </div>
        </section>
        <section className="moving-section">
          <h2>From the floor plan to the <em>last box</em></h2>
          <MovingRecordDiagram />
          <Link className="moving-text-button" href="/features#moving-workflows">Explore every part of the move →</Link>
        </section>
        <section id="moving-examples" aria-labelledby="moving-examples-title" className="moving-section">
          <h2 id="moving-examples-title">Ask about <em>your move</em></h2>
          <MovingPromptLadder expandable label="Things you could ask your AI about your move" prompts={homePrompts} />
          <Link className="moving-text-button" href="/ai/ideas">More ideas →</Link>
          {/* The page's one "connect your AI" moment, at the end of the prompts (Law 29). */}
          <div id="connect" className="moving-connect">
            <div>
              <h2>Connect your AI</h2>
              <p>AI models change. Your data stays, and you stay in charge.</p>
              <div className="moving-actions">
                <Button asChild size="touch" variant="secondary">
                  <Link href="/ai">Set up your chosen AI →</Link>
                </Button>
                <CopyTextButton
                  text={starterPrompt}
                  label="Copy the setup prompt"
                  ariaLabel="Copy the setup prompt"
                  iconOnly
                  className="moving-connect-copy"
                />
              </div>
            </div>
            <MovingDrawing kind="connect" />
          </div>
        </section>
        <nav className="moving-teasers" aria-label="Kinds of move">
          <Link href="/pcs-moving"><MovingIcon id="moving-checklist" size={36} /><span>PCS moving</span></Link>
          <Link href="/claims-inventory"><MovingIcon id="moving-fragile" size={36} /><span>Claims inventory</span></Link>
        </nav>
        <MovingFaq />
      </div>
      <PublicFooter compact />
    </main>
  );
}
