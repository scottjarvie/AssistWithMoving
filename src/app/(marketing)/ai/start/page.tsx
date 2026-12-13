import Link from "next/link";
import type { Metadata } from "next";

import { AiStartActions } from "@/components/ai-start-actions";
import { CopyTextButton } from "@/components/copy-text-button";
import { EditorialTitle } from "@/components/editorial-title";
import { PublicFooter, PublicHeader } from "@/components/public-page-chrome";
import { FaqItem, FaqList, INLINE_LINK, StepList } from "../ai-page-sections";

export const metadata: Metadata = {
  title: "Set up your chosen AI",
  description:
    "A short setup path for using Assist With Moving with an AI you choose: connect with full access and no end date by default, then review or narrow the grant.",
};

const grantChoices = [
  "Read the move context you choose",
  "Open the private photos and files for that work",
  "Save the work you asked for",
  "Work the Queue handoffs you hand over",
  "Retire records that turned out to be wrong",
];

/** Short headline first; the full sentence opens on request (Law 22). */
const setupSteps = [
  {
    headline: "Sign in",
    detail: "Create your account, or sign in to the one you have.",
  },
  {
    headline: "Paste the address into your AI",
    detail: "It works with an AI that speaks remote MCP with sign-in (OAuth).",
  },
  {
    headline: "Approve in your browser",
    detail: "Your AI opens Assist With Moving so you can sign in there.",
  },
  {
    headline: "Review its access",
    detail:
      "Optionally narrow its moves or operations, choose an end date, or revoke it.",
  },
];

// OAuth (sign-in) connector URL — the bare /mcp front door. NOT /api/mcp, which
// is the API-key door and rejects OAuth sign-ins. See src/lib/mcp-oauth.ts.
const remoteMcpEndpoint = "https://movingmanifest.com/mcp";

export default function AiStartPage() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <PublicHeader accountProviders={false} />
      <section className="border-t border-border">
        <div className="mx-auto grid w-full max-w-6xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-2 lg:gap-14 lg:px-8 lg:py-14">
          <div className="min-w-0">
            <h1 className="manifest-title">
              <EditorialTitle title="Connect your chosen AI, then review its access." />
            </h1>
            <p className="mt-4 max-w-2xl leading-7 text-muted-foreground">
              Connecting grants full access, including future scopes, with no
              end date by default. You can narrow or revoke it in AI
              connections.
            </p>
            <div className="mt-6">
              <AiStartActions />
            </div>
          </div>

          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2 rounded-md border border-edge py-1 pl-3 pr-1">
              <pre className="min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap break-words font-mono text-sm font-semibold">
                {remoteMcpEndpoint}
              </pre>
              <CopyTextButton
                text={remoteMcpEndpoint}
                label="Copy address"
                ariaLabel="Copy the Moving connection address"
                iconOnly
                className="border-0 bg-transparent shadow-none"
              />
            </div>
            <h2 className="sr-only">Set it up</h2>
            <div className="mt-3">
              <StepList steps={setupSteps} />
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto w-full max-w-4xl px-4 pb-10 sm:px-6 lg:px-8">
        <h2 className="manifest-title mb-4">
          Good to <em>know</em>
        </h2>
        <FaqList>
          <FaqItem id="limits" question="What can I limit?">
            <ul className="list-disc space-y-1 pl-5">
              {grantChoices.map((option) => (
                <li key={option}>{option}</li>
              ))}
            </ul>
            <p>
              Each of these is on by default and you can turn it off. Your AI is
              shown just the tools your grant covers, and revoking it refuses
              the very next call.
            </p>
          </FaqItem>
          <FaqItem id="which-ai" question="Will it work with my AI?">
            <p>
              Paste the address into any AI that speaks remote Streamable HTTP
              MCP with compatible OAuth. This is a capability requirement, not a
              claim that a particular AI product works — none has completed a
              full run yet, so the connection is Partial.
            </p>
            <p>
              If no tools appear, ask your AI to call describe_connection. It
              should read get_move_brief first, search before creating
              duplicates, and use save_complete_result to keep finished
              decisions, estimates, plans, and source checks together.
            </p>
          </FaqItem>
          <FaqItem id="other-addresses" question="Are the other addresses the same?">
            <p>
              No. https://movingmanifest.com/mcp/connect keeps older connections
              working with a different, larger catalog;
              https://movingmanifest.com/api/mcp and the local
              assistwithmoving-mcp package take a scoped mmk_ key and never
              offer sign-in.{" "}
              <Link href="/mcp/guide" className={INLINE_LINK}>
                Read the MCP overview
              </Link>
              .
            </p>
          </FaqItem>
          <FaqItem id="fallback-key" question="What can a fallback key access?">
            <p>
              Create a fallback key only for local or non-OAuth tools. It lets a
              client without OAuth read or change move data within the key’s
              permissions and any carried API-key limits. Moving applies OAuth
              limits separately. Settings shows each key’s permissions and lets
              you revoke keys and connections.
            </p>
          </FaqItem>
          <FaqItem id="no-connection" question="Can I hand work over without connecting?">
            <p>
              You do not need a connection at all to hand work over. Open a
              Queue item, copy its bounded brief into any AI, and paste the
              result back into the same item. The handoff completes without MCP,
              OAuth, or a key — and Settings → AI connections keeps a copyable
              brief ready for exactly this.
            </p>
          </FaqItem>
        </FaqList>
        <Link
          href="/ai"
          className="mt-4 inline-flex min-h-11 items-center text-sm font-medium text-primary"
        >
          Learn what your AI can help with →
        </Link>
      </section>
      <PublicFooter />
    </main>
  );
}
