/**
 * /ai — the people's page for connecting an assistant (the Connect tab).
 *
 * Law 24 (Taste Lab round 2): "your AI" is two pages, one for people and one
 * for the AI. This page is for people: one card with the address to paste,
 * short steps, a prompt suggestion, and a FAQ that carries the permissions,
 * limits, refusals, the honest status, the other doors and the AI Tools (MCP)
 * list. Ideas live at /ai/ideas, "Your connection" at /settings/ai, and
 * everything an assistant needs is in /ai.txt, /llms.txt and /llms-full.txt.
 *
 * The facts below stay in this file on purpose: the documentation-truth tests
 * (tests/unit/mcp-capabilities.test.ts) read it to keep the catalog, the four
 * doors, the Partial status and the never-permitted ceiling honest.
 *
 * Site rule kept (Site Guide §3, named-client proof Partial): public copy
 * stays client-neutral, so this page names the requirement, never an AI
 * product, until a named client completes the end-to-end lifecycle.
 */
import siteBrief from "../../../../shared/moving-site-brief.json";
import connectionPolicy from "../../../../shared/ai-connection-policy.json";
import Link from "next/link";
import type { Metadata } from "next";
import {
  ArrowRight,
  Camera,
  ClipboardList,
  MessageSquareText,
  ShieldCheck,
  Truck,
  Wrench,
} from "lucide-react";

import { PublicHeader, PublicFooter } from "@/components/public-page-chrome";
import type { PublicNavigationMode } from "@/components/public-page-chrome";
import { Badge } from "@/components/ui/badge";
import { IconDisclosure } from "@/components/ui/icon-disclosure";
import { AiFamilyTabs } from "@/components/ai-family-tabs";
import {
  AiHeroVisual,
  AssistantNames,
  ConnectCard,
  FaqItem,
  FaqList,
  INLINE_LINK,
  PromptSuggestionCard,
  StepList,
} from "./ai-page-sections";
import { FaqHashOpener } from "./faq-hash-opener";

export const metadata: Metadata = {
  title: "Use Assist With Moving with your chosen AI",
  description:
    "Connect the AI you already use to your move: one address to paste, short steps, and plain answers about what it may do and how you limit it.",
};

// The one canonical door. The other three are named honestly in the FAQ;
// none of them share this catalog.
const canonicalEndpoint = "https://movingmanifest.com/mcp";

const starterPrompt =
  "Read my move brief and tell me which rooms still need packing. Ask me about anything you can’t tell from my records.";

// canonical-tool-catalog:start
// Every tool the canonical door can ever list, with the power each one
// needs. Your AI sees only the rows your grant covers.
const canonicalToolCatalog = [
  {
    scope: "Always available",
    label: "Connection controls",
    copy: "How your AI finds out what it may do, and what to tell you when it may do nothing.",
    tools: ["describe_connection", "reduce_connection"],
  },
  {
    scope: "moving.context.read",
    label: "Read the move context you choose",
    copy: "Route, dates, rooms and places, belongings and boxes, decisions, estimates, saved results, source checks, and Queue summaries — for the moves you select.",
    tools: [
      "get_move_brief",
      "search_move_records",
      "get_move_records",
      "check_cpsc_recalls",
    ],
  },
  {
    scope: "moving.evidence.read",
    label: "Open the private photos and files for that work",
    copy: "Returned through Assist With Moving as protected content, never as a storage link, including the frames from a walkthrough you recorded. Reading context does not include this.",
    tools: [
      "get_evidence_media",
      "walkthrough_get_triage",
      "walkthrough_get_frames",
    ],
  },
  {
    scope: "moving.work.write",
    label: "Save the work you asked for",
    copy: "Move context, inventory, decisions, estimates, plan sections, source checks, walkthrough frames you want kept, and one complete reviewed result. Replay-safe, so a retry corrects instead of duplicating. Feedback you ask it to send goes to the Assist With Life support desk, as a new ticket each time.",
    tools: [
      "begin_media_upload",
      "begin_media_upload_batch",
      "finish_media_upload",
      "attach_photos",
      "upload_status",
      "cancel_upload",
      "cancel_batch",
      "close_batch",
      "upload_media_inline",
      "walkthrough_promote_keepers",
      "walkthrough_dismiss_staging",
      "save_move_context",
      "save_inventory",
      "save_planning_record",
      "save_complete_result",
      "send_feedback",
    ],
  },
  {
    scope: "moving.queue.work",
    label: "Work the Queue handoffs you hand over",
    copy: "See what is waiting, take it, ask you the smallest question, hand it back, or mark it Done with its result attached.",
    tools: [
      "add_queue_item",
      "list_queue_suggestions",
      "withdraw_queue_suggestion",
      "list_queue_work",
      "claim_queue_work",
      "release_queue_work",
      "ask_queue_question",
      "complete_queue_work",
      "queue_pulse",
    ],
  },
  {
    scope: "moving.archive",
    label: "Retire records that turned out to be wrong",
    copy: "Reversible archive and restore. You can put any of it back, and nothing is ever permanently deleted.",
    tools: ["archive_move_records"],
  },
];
// canonical-tool-catalog:end

const quickCapabilities = [
  {
    title: "Your connection’s access",
    copy: "Signing in proves who you are. Connecting grants full access, including future scopes, with no end date by default. You can narrow access, choose an end date, or revoke it in Settings → AI connections. Revoking it stops the very next call.",
    icon: ShieldCheck,
  },
  {
    title: "Use evidence with inventory",
    copy: "With evidence reading included, your AI can open the private photos for that work, create or correct inventory, keep source notes, and mark what still needs review.",
    icon: Camera,
  },
  {
    title: "Keep move context current",
    copy: "Your AI reads a compact move brief, searches before creating duplicates, and adds or corrects the move, place, and inventory context you approved.",
    icon: Truck,
  },
  {
    title: "Keep finished planning work",
    copy: "One call saves the decisions, estimates, readable plan result, and honest source checks together — and can close the Queue handoff in the same approval.",
    icon: ClipboardList,
  },
];

/** Short headline first; the full sentence opens on request (Law 22). */
const setupSteps = [
  {
    headline: "Create your private move",
    detail:
      "Create your private move and keep only the context that is useful now.",
  },
  {
    headline: "Add the address and sign in",
    detail:
      "In your AI’s connector settings, paste the address above. Sign in when your browser opens Assist With Moving.",
  },
  {
    headline: "Review its access",
    detail:
      "Choose which moves your AI can see, what it can do and when access ends.",
  },
  {
    headline: "Ask about your move",
    detail: "Try the prompt below or save a request in your Queue for later.",
  },
];

const safetyRules = [
  "Moving’s public pages are available without signing in.",
  "Private move data needs your connected AI’s active grant, or a scoped key you created.",
  "A grant is re-read on every call, so revoking it refuses the next one instead of waiting for a token to expire.",
  "A fallback key acts like a password with the permissions you selected. Settings lets you revoke or rotate it.",
  "A Queue note records intent. It does not start an AI, and it never widens what that AI may do.",
];

const neverPermitted = [
  "Permanently delete anything, or delete your account. Archive is the destructive default and it is reversible.",
  "Archive a whole move. That stays a signed-in action you take yourself.",
  "Invite household members, permanently delete data, spend money or message people.",
  "Invite, remove, or change the access of anyone in your household.",
  "Contact a mover, marketplace, employer, insurer, or government office; book, buy, sign, pay, or message on your behalf.",
  "Grant itself authority, widen its own grant, or inherit another connection's grant.",
  "Turn a Queue instruction into permission. Missing authority becomes the smallest question back to you.",
];

const connectionDoors = [
  {
    name: "https://movingmanifest.com/mcp",
    role: "Main address",
    copy: "Sign-in creates a full-access grant by default. The AI Tools (MCP) list on this page, and nothing outside it.",
  },
  {
    name: "https://movingmanifest.com/mcp/connect",
    role: "Older address",
    copy: "Keeps connections that were made through the older gateway working. A different and larger catalog, governed by that older gateway rather than by grants. Not the same door and not the same tools.",
  },
  {
    name: "https://movingmanifest.com/api/mcp",
    role: "Helper key only",
    copy: "Takes a scoped mmk_ helper key and never offers sign-in. Its own separate catalog for tools that cannot sign in.",
  },
  {
    name: "assistwithmoving-mcp",
    role: "On your computer",
    copy: "Runs on your own machine with the same kind of scoped helper key, serving the helper-key catalog rather than the main one.",
  },
];

const connectionTruth = [
  {
    status: "Partial",
    title: "Bring your AI",
    copy: "The address, the five powers, the grant boundary, the Queue workflow, and immediate revocation are built. No AI product has yet completed a full connect, read, save, revoke, and person-restore run against it, and the provider-side setup for verified client identity is not finished. Any AI that speaks remote Streamable HTTP MCP with compatible OAuth can attempt it; that is a requirement, not a promise about a particular product.",
  },
  {
    status: "Current",
    title: "The grant screen",
    copy: "Connecting creates a full-access grant with no end date by default. Settings → AI connections lets you narrow moves or operations, choose an end date, review the client and recent activity, or revoke the connection.",
  },
  {
    status: "Current",
    title: "Scoped helper key",
    copy: "The separate helper-key catalog supports tools that run without sign-in. Each key has its own permissions and can be revoked in Settings.",
  },
  {
    status: "Current",
    title: "Manual Queue handoff",
    copy: "No connection required. Open the Queue item, copy its bounded brief into any AI, and paste the result back into the same item.",
  },
];

export default function AiAssistantPage() {
  return (
    <main>
      <PublicHeader />
      <div className="mx-auto w-full max-w-4xl space-y-4 px-4 pb-6 sm:px-6">
        <h1 className="manifest-title">
          Connect <em>your AI</em>
        </h1>
        <AiFamilyTabs current="connect" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <ConnectCard
            address={canonicalEndpoint}
            note={
              <>
                Connecting grants full access, including future scopes, with no
                end date by default. Earlier limits still apply. Review or
                revoke access in{" "}
                <Link
                  prefetch={false}
                  href="/settings/ai"
                  className={INLINE_LINK}
                >
                  AI connections
                </Link>
                .
              </>
            }
            technical={
              <>
                <p>
                  The address speaks MCP (Model Context Protocol) over remote
                  Streamable HTTP, with compatible OAuth for sign-in. Any AI
                  that speaks both can connect; that is a requirement, not a
                  promise about a particular product.
                </p>
                <p>
                  Your AI reads its own briefing at{" "}
                  <a href="/ai.txt" className={INLINE_LINK}>
                    /ai.txt
                  </a>
                  .
                </p>
              </>
            }
          />

          <AiHeroVisual />
        </div>
        <section
          id="steps"
          aria-labelledby="steps-title"
          className="scroll-mt-24"
        >
          <h2
            id="steps-title"
            className="mb-2 text-xl font-semibold tracking-normal"
          >
            Set it up
          </h2>
          <StepList steps={setupSteps} />
          <Link
            href="/ai/start"
            prefetch={false}
            className="inline-flex min-h-11 items-center font-medium text-primary focus-visible:outline-2"
          >
            Start AI setup <ArrowRight aria-hidden className="ml-2 size-4" />
          </Link>
        </section>

        <PromptSuggestionCard prompt={starterPrompt} />

        <section
          id="faq"
          aria-labelledby="ai-faq-title"
          className="scroll-mt-24"
        >
          <h2 id="ai-faq-title" className="manifest-title mb-4">
            Common <em>questions</em>
          </h2>
          <FaqList>
            <FaqItem id="which-ai" question="Which AI can I use?">
              <p>
                Look for a connector option in <AssistantNames /> or your usual
                AI. No app has passed our full check yet.
              </p>
              <FaqItem
                id="checked"
                question="What works today, and what is unfinished?"
              >
                <p>Here’s what we’ve tested so far.</p>
                <ul className="space-y-3">
                  {connectionTruth.map((item) => (
                    <li key={item.title}>
                      <span className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant={
                            item.status === "Current" ? "default" : "outline"
                          }
                        >
                          {item.status}
                        </Badge>
                        <span className="font-medium text-foreground">
                          {item.title}
                        </span>
                      </span>
                      <span className="mt-1 block">{item.copy}</span>
                    </li>
                  ))}
                </ul>
              </FaqItem>
            </FaqItem>

            <FaqItem id="permissions" question={connectionPolicy.question}>
              <p>{connectionPolicy.answer}</p>
              <ul className="space-y-3">
                {quickCapabilities.map((card) => (
                  <li key={card.title} className="flex gap-3">
                    <card.icon
                      className="mt-1 size-4 shrink-0 text-primary"
                      aria-hidden="true"
                    />
                    <span>
                      <span className="block font-medium text-foreground">
                        {card.title}
                      </span>
                      {card.copy}
                    </span>
                  </li>
                ))}
              </ul>
              <FaqItem id="boundaries" question="What can’t my AI do?">
                <p>This connection can never:</p>
                <ul className="list-disc space-y-1 pl-5">
                  {neverPermitted.map((rule) => (
                    <li key={rule}>{rule}</li>
                  ))}
                </ul>
              </FaqItem>

              <FaqItem id="safety" question="How is my move kept safe?">
                <ul className="list-disc space-y-1 pl-5">
                  {safetyRules.map((rule) => (
                    <li key={rule}>{rule}</li>
                  ))}
                </ul>
              </FaqItem>
            </FaqItem>

            <FaqItem
              id="troubleshooting"
              question="Why can’t my AI connect or use a tool?"
            >
              <p>
                A client can hold on to an old tool list. If a tool that used to
                work starts failing, or a new one never appears, disconnect the
                connection and connect again. Your saved move work is untouched,
                and your grant stays as you approved it.
              </p>
              <p>
                If something is refused, your AI can check what it is allowed to
                do (describe_connection) and tell you what is missing instead of
                failing silently. Only you can give access back, in Settings.
              </p>
              <FaqItem
                id="other-ways"
                question="Are there other ways to connect?"
              >
                <p>
                  Yes, but only one is the main address. The others exist, and
                  they are not equivalent: their tool lists differ, so a tool
                  working in one place says nothing about another.
                </p>
                <ul className="space-y-3">
                  {connectionDoors.map((door) => (
                    <li key={door.name}>
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="break-all font-mono text-xs text-foreground">
                          {door.name}
                        </span>
                        <Badge variant="outline">{door.role}</Badge>
                      </span>
                      <span className="mt-1 block">{door.copy}</span>
                    </li>
                  ))}
                </ul>
              </FaqItem>

              <FaqItem id="tools" question="What are the AI Tools (MCP)?">
                <p>
                  The actions your AI can take here, in five approvals plus the
                  connection controls. Your AI is shown only the tools your
                  grant covers; everything else is not merely refused, it is not
                  listed at all. One tool, describe_connection, is always there
                  so your AI can tell you what it is missing.
                </p>
                <ul className="flex flex-col">
                  {canonicalToolCatalog.map((entry) => (
                    <li
                      key={entry.scope}
                      className="border-t border-border first:border-t-0"
                    >
                      <IconDisclosure
                        icon={<Wrench />}
                        text={
                          <span className="text-sm text-foreground">
                            {entry.label}
                          </span>
                        }
                        label={entry.label}
                        panelClassName="space-y-1 pb-3 pl-10"
                      >
                        <p>{entry.copy}</p>
                        <p className="font-mono text-xs leading-5">
                          {entry.scope} · {entry.tools.join(", ")}
                        </p>
                      </IconDisclosure>
                    </li>
                  ))}
                </ul>
              </FaqItem>

              <FaqItem
                id="for-your-ai"
                question="Is there a version of this page for my AI?"
              >
                <p>
                  Yes. Your AI reads the same rules, permissions and refusals in
                  plain text, so this page does not have to.
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <DocLink
                    href="/ai.txt"
                    title="Short agent guide"
                    navigation="document"
                  />
                  <DocLink
                    href="/llms-full.txt"
                    title="Full AI guide"
                    navigation="document"
                  />
                  <DocLink
                    href="/openapi.json"
                    title="OpenAPI contract"
                    navigation="document"
                  />
                  <DocLink href="/api" title="REST API overview" />
                  <DocLink
                    href="/llms.txt"
                    title="AI-readable guide"
                    navigation="document"
                  />
                </div>
                <IconDisclosure
                  icon={<MessageSquareText />}
                  text="What your AI is told first"
                  label="What your AI is told first"
                  panelClassName="space-y-3 pb-1 pt-1"
                >
                  <p>{siteBrief}</p>
                  <p>{connectionPolicy.instructions}</p>
                </IconDisclosure>
              </FaqItem>
            </FaqItem>
            <FaqItem
              id="no-connection"
              question="Can I use my AI without connecting?"
            >
              <p>
                Open the Queue item in your move and copy its bounded brief into
                any AI, however you normally work. Paste the result back into
                the same Queue item and mark it Done. Nothing about this path
                needs MCP, OAuth, or a key, and the handoff still keeps its
                scope, instructions, evidence references, and result.
              </p>
            </FaqItem>
          </FaqList>
        </section>
        <DocLink href="/mcp/guide" title="MCP overview" />
        <FaqHashOpener />
      </div>
      <PublicFooter />
    </main>
  );
}

function DocLink({
  href,
  title,
  navigation = "app",
}: {
  href: string;
  title: string;
  navigation?: PublicNavigationMode;
}) {
  const className =
    "inline-flex min-h-11 items-center justify-between gap-3 rounded-md focus-visible:outline-2 border border-border bg-background px-3 py-2 text-foreground hover:bg-muted/40";
  const content = (
    <>
      {title}
      <ArrowRight className="size-4 text-primary" aria-hidden="true" />
    </>
  );

  if (navigation === "document") {
    return (
      <a href={href} className={className}>
        {content}
      </a>
    );
  }

  return (
    <Link prefetch={false} href={href} className={className}>
      {content}
    </Link>
  );
}
