import Link from "next/link";
import type { Metadata } from "next";

import { AiStartActions } from "@/components/ai-start-actions";
import { McpAddress } from "@/components/mcp-address";
import { PublicFooter, PublicHeader } from "@/components/public-page-chrome";
export const metadata: Metadata = {
  title: "Set up your chosen AI",
  description:
    "A short setup path for using Assist With Moving with an AI you choose: connect with full access and no end date by default, then review or narrow the grant.",
};

// OAuth (sign-in) connector URL — the bare /mcp front door. NOT /api/mcp, which
// is the API-key door and rejects OAuth sign-ins. See src/lib/mcp-oauth.ts.
const remoteMcpEndpoint = "https://movingmanifest.com/mcp";

export default function AiStartPage() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <PublicHeader accountProviders={false} />
      <section className="mx-auto max-w-2xl space-y-5 px-4 py-8">
        <h1 className="manifest-title">
          Sign in to <em>get started</em>
        </h1>
        <p>
          Connecting grants full access, including future scopes, with no end
          date by default. Earlier limits still apply. You can narrow or revoke
          access in AI connections.
        </p>
        <AiStartActions />
        <McpAddress address={remoteMcpEndpoint} />
        <Link
          href="/ai#steps"
          className="inline-flex min-h-11 items-center font-medium text-primary"
        >
          How to connect your AI →
        </Link>
        <details className="wrap-anywhere text-sm">
          <summary className="min-h-11 cursor-pointer py-3">
            Other ways to connect
          </summary>
          <p>
            Support is Partial. No AI app has completed our full check yet. You
            can always copy a Queue brief into your AI and paste its answer
            back.
          </p>
          <p className="mt-2">
            The older https://movingmanifest.com/mcp/connect serves a different
            catalog. https://movingmanifest.com/api/mcp and assistwithmoving-mcp
            use a scoped mmk_ key. Key limits are separate from sign-in limits.
          </p>
          <Link
            href="/mcp/guide"
            className="inline-flex min-h-11 items-center text-primary"
          >
            MCP overview
          </Link>
        </details>
      </section>
      <PublicFooter />
    </main>
  );
}
