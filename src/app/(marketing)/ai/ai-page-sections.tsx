/**
 * The /ai page family's sections (Law 24, Taste Lab round 2).
 *
 * The human half of "your AI": one card with the address to paste, short
 * steps whose detail opens on request, a prompt suggestion, and FAQ entries
 * that carry everything else. The AI's own briefing is /ai.txt (and
 * /llms.txt, /llms-full.txt). The page's facts — the tool catalog, the four
 * doors, the honest status and the never-permitted ceiling — stay in
 * `page.tsx`, where the documentation-truth tests read them.
 */
import type { ReactNode } from "react";
import { ChevronDown, Code2 } from "lucide-react";

import { CopyTextButton } from "@/components/copy-text-button";
import { PackingRoute } from "@/components/packing-route";
import { IconDisclosure } from "@/components/ui/icon-disclosure";

/**
 * An inline text link whose tap target is still 44px: a centred ::after hit
 * area grows the target without growing the line.
 */
export const INLINE_LINK =
  "relative font-medium text-foreground underline underline-offset-4 hover:text-primary after:absolute after:left-1/2 after:top-1/2 after:h-11 after:w-full after:min-w-11 after:-translate-x-1/2 after:-translate-y-1/2 after:content-['']";

/**
 * The hero's side panel: who stays in charge, in one short card. A desktop
 * side column only: on phones the tabs and the address card come first
 * (Law 25), and the FAQ says the same thing.
 */
/**
 * The assistants the hero names (Law 24): the point is "works with whichever
 * AI you use". These are examples of apps people already have, not a claim
 * that any of them has finished the end-to-end check; the FAQ's "What works
 * today?" answer says which has.
 */
export const ASSISTANT_EXAMPLES = ["ChatGPT", "Claude", "Gemini", "Grok"] as const;

export function AssistantNames() {
  return (
    <>
      {ASSISTANT_EXAMPLES.map((name, index) => (
        <span key={name}>
          <span
            data-assistant-name=""
            className="inline-flex items-center whitespace-nowrap rounded-full border border-border bg-secondary px-2.5 align-baseline text-base font-semibold leading-7 text-secondary-foreground"
          >
            {name}
          </span>
          {index < ASSISTANT_EXAMPLES.length - 2
            ? ", "
            : index === ASSISTANT_EXAMPLES.length - 2
              ? " or "
              : ""}
        </span>
      ))}
    </>
  );
}

export function AiHeroVisual() {
  return (
    <div className="hidden self-start rounded-md border border-border bg-card p-4 shadow-xl shadow-black/25 lg:block">
      <PackingRoute className="mx-auto w-48" />
      <h2 className="text-lg font-medium">
        Give your chosen AI the right move context.
      </h2>
      <div className="mt-3 rounded-md border border-primary/25 bg-primary/5 p-3 text-sm leading-6">
        <p className="font-medium">You stay in control</p>
        <p className="mt-1 text-muted-foreground">
          Sign-in ties calls to your account, the grant decides what may be
          done, and revoking it refuses the very next call.
        </p>
      </div>
    </div>
  );
}

/**
 * The one connect card: the instruction, the address with an inline copy
 * icon, one line about what happens next, and the technical details behind a
 * code icon (never "endpoint", never two cards saying the same thing).
 */
export function ConnectCard({
  address,
  note,
  technical,
}: {
  address: string;
  note: ReactNode;
  technical: ReactNode;
}) {
  return (
    <section
      aria-labelledby="connect-address-title"
      className="rounded-xl border border-primary/30 bg-primary/5 p-4 sm:p-6"
    >
      <h2
        id="connect-address-title"
        className="text-xl font-semibold tracking-normal"
      >
        Paste this address into your assistant
      </h2>
      <div className="mt-3 flex min-w-0 items-center gap-2 rounded-md border border-border bg-background py-1 pl-3 pr-1">
        <span className="min-w-0 flex-1 break-all font-mono text-sm font-semibold">
          {address}
        </span>
        <CopyTextButton
          text={address}
          label="Copy address"
          ariaLabel="Copy the Moving connection address"
          iconOnly
          className="border-0 bg-transparent shadow-none"
        />
      </div>
      <p className="mt-3 max-w-[68ch] text-sm leading-6 text-muted-foreground">
        {note}
      </p>
      <IconDisclosure
        className="mt-2"
        icon={<Code2 />}
        text="Technical details"
        label="Technical details"
        panelClassName="max-w-[68ch] space-y-2 pb-1 pt-1 text-sm leading-6 text-muted-foreground"
      >
        {technical}
      </IconDisclosure>
    </section>
  );
}

/**
 * Short step headlines; the full sentence opens on request (Law 22). The
 * numbered chip is the disclosure's icon, so the number lights up when open.
 */
export function StepList({
  steps,
}: {
  steps: readonly { headline: string; detail: string }[];
}) {
  return (
    <ol className="flex flex-col gap-1">
      {steps.map((step, index) => (
        <li key={step.headline}>
          <IconDisclosure
            icon={
              <span className="font-mono text-xs font-bold">{index + 1}</span>
            }
            text={
              <span className="inline-flex items-center gap-1.5">
                {step.headline}
                <ChevronDown
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground transition-transform group-aria-expanded:rotate-180 motion-reduce:transition-none"
                />
              </span>
            }
            label={`Step ${index + 1}: more detail`}
            triggerClassName="text-base font-medium text-foreground"
            panelClassName="pb-2 pl-10"
          >
            <p className="max-w-[64ch] text-sm leading-6 text-muted-foreground">
              {step.detail}
            </p>
          </IconDisclosure>
        </li>
      ))}
    </ol>
  );
}

/** Titled exactly "Prompt suggestion", no caption; a copy icon on phones. */
export function PromptSuggestionCard({ prompt }: { prompt: string }) {
  return (
    <section
      aria-labelledby="prompt-suggestion-title"
      className="rounded-xl border border-border bg-card p-4 sm:p-6"
    >
      <div className="flex items-center justify-between gap-3">
        <h2
          id="prompt-suggestion-title"
          className="text-xl font-semibold tracking-normal"
        >
          Prompt suggestion
        </h2>
        <CopyTextButton
          text={prompt}
          label="Copy prompt"
          ariaLabel="Copy prompt: the Moving setup prompt"
          iconOnly="phone"
          className="min-h-11"
        />
      </div>
      <blockquote className="mt-3 border-l-2 border-primary pl-3 text-sm leading-6">
        {prompt}
      </blockquote>
    </section>
  );
}

/**
 * One FAQ entry, in the site's FAQ look (`.manifest-faq`). Native <details>
 * so it works before JavaScript and a #link can open it (`FaqHashOpener`);
 * the marker is the circled chevron, never the browser triangle.
 */
export function FaqItem({
  id,
  question,
  children,
}: {
  id: string;
  question: ReactNode;
  children: ReactNode;
}) {
  return (
    <details id={id} className="scroll-mt-24">
      <summary data-marker="own">{question}</summary>
      <div className="max-w-3xl space-y-3 px-5 pb-5 text-sm leading-7 text-muted-foreground">
        {children}
      </div>
    </details>
  );
}

export function FaqList({ children }: { children: ReactNode }) {
  return (
    <div id="ai-faq-list" className="manifest-faq">
      {children}
    </div>
  );
}
