import { PackingRoute } from "@/components/packing-route";
import { AiAccessFaq } from "@/components/ai-access-faq";
import Link from "next/link";
import { INLINE_LINK } from "@/lib/inline-link";
import { supportDesk, supportDeskUrl } from "@/lib/support";

// Each FAQ is a question + the honest answer body. Answers may include
// inline links (rendered as React nodes) so we keep `answer` as ReactNode.
type Faq = {
  question: string;
  answer: React.ReactNode;
};

export const movingFaqs: Faq[] = [
  {
    question: "Can I use it without AI?",
    answer: (
      <>
        Yes. Use the website to catalog items, pack boxes, attach evidence, plan
        loads and export packets. Connecting your AI is optional.
      </>
    ),
  },
  {
    question: "Do I need an account?",
    answer: (
      <>
        Not to learn about it. The public pages — like this one — are readable
        without signing in. You only need an account once you want to save real
        move data: your inventory, boxes, photos, and packets live in your own
        private workspace.
      </>
    ),
  },
  {
    question: "Is my move data private?",
    answer: (
      <>
        Yes, by default. Your original photos and full records stay private to
        you. When you generate a packet for someone else, it is scoped to that
        recipient — values, serial numbers, private notes, and sensitive photos
        stay hidden unless you choose to share them. Different kinds of access
        (your signed-in sessions, API keys you create, and share links) are kept
        on separate paths, so handing someone one does not hand over the others.
      </>
    ),
  },
  {
    question: "How does the AI assistant part work?",
    answer: (
      <>
        You bring your own assistant — Claude, ChatGPT, Codex, or another tool
        you already use. Assist With Moving does not bundle its own AI. You
        connect your assistant either through hosted MCP OAuth or with a scoped
        API key you create yourself and can revoke at any time. Your AI needs a
        compatible MCP or API client; check /ai for current connection proof and
        limits. The product is the structured place your assistant reads from
        and writes to. See the{" "}
        <Link
          href="/ai"
          className={INLINE_LINK}
        >
          AI assistants
        </Link>{" "}
        and{" "}
        <Link
          href="/mcp"
          className={INLINE_LINK}
        >
          MCP
        </Link>{" "}
        pages for the details.
      </>
    ),
  },
  {
    question: "Will the AI change my stuff automatically?",
    answer: (
      <>
        Your connected AI can save the work you request directly. You can review
        its activity and limit its access in Settings → AI or by asking it. Any
        review step you have chosen for individual records still applies.
      </>
    ),
  },
  {
    question: "What if I switch to a different AI?",
    answer: (
      <>
        Your saved record stays here, so you can switch assistants without
        rebuilding it. Each app connects its own way; the setup guide helps you
        check its capabilities and limits. You can also export a full owner
        packet for yourself or a scoped packet for someone else.
      </>
    ),
  },
  {
    question: "Who does what: me, my AI and this site?",
    answer: (
      <>
        You decide what to work on. Your AI helps research and organize. Moving
        keeps the context and results, and controls access to its own tools and
        data. Your AI’s work outside Moving stays in its own environment.
      </>
    ),
  },
  {
    question: "Can I use it for a military PCS?",
    answer: (
      <>
        Yes. Assist With Moving supports a mixed move with household goods
        (HHG), personally procured (PPM) portions, and personal-transport
        planning, and it can produce PCS-focused packets. Official fields are
        configurable rather than hardcoded to one policy. It is an organizing
        tool, not an official authority — always verify requirements with your
        transportation office.
      </>
    ),
  },
  {
    question: "What can I export?",
    answer: (
      <>
        Documentation packets, scoped to whoever receives them: a mover packet,
        an employer relocation packet, an insurance or claim packet, a PCS
        packet, a donation packet, a storage packet, or a full owner packet for
        yourself. Each one only shows the fields appropriate for that recipient.
      </>
    ),
  },
  {
    question: "How much does it cost?",
    answer: (
      <>
        Assist With Moving is in active development / early access, and pricing
        is not yet announced. We are not stating a price here because there is
        not a confirmed one to share yet.
      </>
    ),
  },
  {
    question: "How do I get help or report a problem?",
    answer: (
      <>
        Check the{" "}
        <a
          href={supportDeskUrl("home")}
          className={INLINE_LINK}
        >
          {supportDesk.name}
        </a>
        . It shows the current intake status for the whole family. When intake
        is open, use it for questions, bug reports, or privacy requests about
        your move. When intake is closed, the desk cannot accept or save
        requests. Assist With Moving runs no mailbox of its own; the Support
        page on this site writes to the same desk.
      </>
    ),
  },
  {
    question:
      "Is Assist With Moving affiliated with the military, insurers, or moving companies?",
    answer: (
      <>
        No. Assist With Moving is an independent organizing tool. It is not an
        official authority and has no affiliation with the military, the
        Department of Defense, insurers, moving companies, or any government
        office. It does not decide whether a claim is paid, whether an insurer
        or office approves anything, or whether a move meets any policy — it
        just helps you keep your move organized and documented.
      </>
    ),
  },
  {
    question: "What is Assist With Moving?",
    answer: (
      <>
        Assist With Moving is a structured system of record for a move. You
        catalog your inventory, pack and label boxes with their contents, attach
        photo evidence, plan how everything loads onto trucks, vehicles,
        storage, or movers, and export scoped documentation packets when someone
        needs a copy. The goal is one organized record of your move instead of a
        pile of spreadsheets, photos, and sticky notes.
      </>
    ),
  },
];

export function MovingFaq({ standalone = false }: { standalone?: boolean }) {
  const questions = standalone ? movingFaqs : movingFaqs.filter((faq, index) =>
    index < 3 || faq.question === "How much does it cost?"
  );
  return (
    <section id="faq" aria-label="Frequently Asked Questions" className="py-6">
      {!standalone && (
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="manifest-title">
            Frequently Asked <em>Questions</em>
          </h2>
          <PackingRoute className="hidden w-44 shrink-0 sm:block" />
        </div>
      )}
      <div id="moving-faq-list" className="manifest-faq">
        {questions.map((faq) => (
          <details key={faq.question}>
            <summary data-marker="own">{faq.question}</summary>
            <div className="max-w-3xl px-5 pb-5 text-sm leading-7 text-muted-foreground">
              {faq.answer}
            </div>
          </details>
        ))}
        {standalone ? <details>
          <summary data-marker="own">How do I change my assistant’s access?</summary>
          <AiAccessFaq />
        </details> : <Link className="moving-text-button" href="/faq">All questions →</Link>}
      </div>
    </section>
  );
}
