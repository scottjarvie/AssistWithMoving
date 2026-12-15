import connectionPolicy from "../../../../../shared/ai-connection-policy.json";
import Link from "next/link";
import type { Metadata } from "next";
import { ArrowRight } from "lucide-react";

import {
  PublicBand,
  PublicPageChrome,
} from "@/components/public-page-chrome";
import { CopyTextButton } from "@/components/copy-text-button";
import { AddressLine, McpAddress, SnippetLines } from "@/components/mcp-address";
import { Badge } from "@/components/ui/badge";
import { FaqItem, FaqList } from "../../ai/ai-page-sections";

export const metadata: Metadata = {
  title: "Assist With Moving MCP",
  description:
    "How the canonical MCP endpoint works: the grant that decides authority, the exact tool catalog, the four doors, and what is still unproved.",
};

const mcpCards = [
  {
    title: "A grant decides authority",
    copy: "OAuth proves who is calling. Connecting creates a full-access grant, including future scopes, with no end date by default. You can narrow or revoke it in AI connections. The grant is re-read on every discovery and every call. Revoking it refuses the very next call.",
  },
  {
    title: "The tool list is the grant",
    copy: "tools/list shows only the tools the current grant covers, so nothing is advertised that would only be refused. describe_connection is always listed and needs no scope.",
  },
  {
    title: "Canonical door first",
    copy: "Connect to https://movingmanifest.com/mcp and sign in — no key to copy. The API-key door at https://movingmanifest.com/api/mcp is a separate surface with a separate catalog for headless or non-OAuth tools.",
  },
  {
    title: "Capability discovery",
    copy: "Canonical clients call describe_connection when nothing is listed, then get_move_brief. API-key clients use get_api_capabilities, because that automation catalog is different and larger.",
  },
  {
    title: "Client identity",
    copy: "A Client ID Metadata Document is preferred, validated, and its digest bound to the grant. Dynamic registration is a labelled fallback. A metadata document that fails validation is refused, never downgraded.",
  },
  {
    title: "Batch over chatty loops",
    copy: "save_complete_result keeps a finished plan, its inventory, locations, decisions, estimates, and source checks together in one replay-safe operation — and can close the Queue handoff in the same approval.",
  },
];

// canonical-tool-catalog:start
// Exactly the catalog served by the canonical door, grouped by the approval
// each tool requires. Keep this in step with STATELESS_MOVING_TOOL_NAMES.
const canonicalToolCatalog = [
  {
    scope: "no scope — always available",
    tools: ["describe_connection", "reduce_connection"],
  },
  {
    scope: "moving.context.read",
    tools: ["get_move_brief", "search_move_records", "get_move_records", "check_cpsc_recalls"],
  },
  {
    scope: "moving.evidence.read",
    tools: ["get_evidence_media", "walkthrough_get_triage", "walkthrough_get_frames"],
  },
  {
    scope: "moving.work.write",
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
    tools: ["archive_move_records"],
  },
];
// canonical-tool-catalog:end

const apiKeyExtendedToolGroups = [
  "Move creation and setup for headless automations",
  "Detailed item and box primitives for advanced partial workflows",
  "Sale-prep workflows when the user grants that scope intentionally",
  "Export and share workflows when the user grants documentation access",
  "Household collaborator management for admin-approved local helpers",
  "Layout Studio operations for plan review and editing",
  "Raw upload sessions for clients that cannot use workflow photo tools",
];

const doors = [
  {
    name: "https://movingmanifest.com/mcp",
    role: "Canonical",
    copy: "Stateless Streamable HTTP with OAuth sign-in and a full-access product grant with no end date by default. Serves the catalog listed on this page and nothing outside it.",
  },
  {
    name: "https://movingmanifest.com/mcp/connect",
    role: "Legacy compatibility",
    copy: "The older persisted OAuth gateway, kept working for clients that already connected there. A different and larger catalog, governed by that gateway rather than by product grants. Not an alias of /mcp.",
  },
  {
    name: "https://movingmanifest.com/api/mcp",
    role: "API key only",
    copy: "Accepts a scoped mmk_ key, never advertises OAuth, and rejects OAuth tokens. Its own separate catalog and scopes.",
  },
  {
    name: "assistwithmoving-mcp",
    role: "Local stdio package",
    copy: "Runs locally against the REST API with a scoped mmk_ key. Serves the API-key catalog, not the canonical one.",
  },
];

// THE canonical stateless front door (OAuth sign-in). /mcp/connect preserves
// the older persisted OAuth catalog; /api/mcp is the separate API-key catalog.
const remoteEndpointUrl = "https://movingmanifest.com/mcp";

const remoteOAuthExample = `Paste this MCP URL into any AI that speaks remote Streamable HTTP MCP
with compatible OAuth:
https://movingmanifest.com/mcp

Then sign in with your Assist With Moving account — no key needed.
The client discovers the authorization server from:
/.well-known/oauth-protected-resource/mcp

Connecting creates a full-access grant with no end date by default.
Narrow access, choose an end date, or revoke it at https://movingmanifest.com/settings/ai.`;

const remoteApiKeyFallbackExample = `Advanced — headless / non-OAuth clients ONLY.
This door is key-only, never advertises OAuth, and rejects OAuth sign-in.
It serves a different catalog from the canonical door.
POST https://movingmanifest.com/api/mcp
Authorization: Bearer mmk_replace_with_a_scoped_api_key`;

const workflowRules = `1. describe_connection when no tools are listed — it says what to ask for.
2. get_move_brief first; use only the move and record IDs it returns.
3. search_move_records before creating anything.
4. get_evidence_media for private photos — never a private page or storage URL.
   Delivery is budgeted; anything left out is listed under skipped with a reason.
5. save_complete_result to finish, with completeQueueItem to close the handoff.
6. Reuse operationId on a retry so it corrects instead of duplicating.
7. Stale tools after a deployment: disconnect, then reconnect.`;

export default function McpPage() {
  return (
    <PublicPageChrome
      title="MCP reference"
      description="Use the OAuth endpoint for sign-in. A scoped API key gives local tools a separate set of permissions."
      primaryAction={{ href: "/ai", label: "Connect your AI" }}
      secondaryAction={{
        href: "/settings/ai",
        label: "AI connections",
      }}
      visual={<McpVisual />}
    >
      <PublicBand>
        <div className="grid gap-8 lg:grid-cols-[0.75fr_1.25fr]">
          <div className="min-w-0">
            <h2 className="manifest-title">OAuth <em>endpoint</em></h2>
          </div>
          <div className="min-w-0">
            <div className="mt-4 first:mt-0">
              <p className="mb-3 text-sm font-medium">Canonical MCP endpoint</p>
              <McpAddress address={remoteEndpointUrl} />
            </div>
            <details>
              <summary className="min-h-11 cursor-pointer py-3">OAuth setup example</summary>
            <SnippetBlock
              title="OAuth-capable clients"
              text={remoteOAuthExample}
              buttonLabel="Copy OAuth setup"
            />
            </details>
          </div>
        </div>
      </PublicBand>

      <PublicBand>
        <Link href="/api" className="inline-flex min-h-11 items-center text-primary lg:hidden">REST API fallback</Link>
        <h2 className="manifest-title mb-4">
          The <em>details</em>
        </h2>
        {/* A reference page: the headings scan, each answer opens on request (Law 22). */}
        <FaqList>
          <FaqItem id="requirements" question="Which clients can connect?">
            <p>
              The requirement is remote Streamable HTTP MCP plus compatible
              OAuth; no local process and no repository clone. That is a
              capability requirement rather than a list of AI products, because
              no product has yet completed a full lifecycle here.
            </p>
          </FaqItem>
          <FaqItem id="how-it-works" question="How do grants, tools and identity work?">
            <dl className="space-y-3">
              {mcpCards.map((card) => (
                <div key={card.title}>
                  <dt className="font-medium text-foreground">{card.title}</dt>
                  <dd>{keepAddressesWhole(card.copy)}</dd>
                </div>
              ))}
            </dl>
          </FaqItem>
          <FaqItem id="api-key-door" question="What if my client can’t sign in?">
            <SnippetBlock
              title="Advanced: API-key door (headless / non-OAuth only)"
              text={remoteApiKeyFallbackExample}
              buttonLabel="Copy advanced"
            />
            <p>
              In a client that supports custom connectors, add Assist With
              Moving by pasting the endpoint URL. If the client cannot do OAuth,
              create a scoped helper key and supply it as the bearer token (or
              an <code>x-api-key</code> header) to the API-key door instead. Do
              not paste raw keys into OAuth-capable clients. Passing the key in
              the URL (<code>?key=...</code>) is no longer supported — URLs get
              logged, so a key that has ever been in one should be rotated.
            </p>
          </FaqItem>
          <FaqItem id="working" question="How should an AI work the connection?">
            <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-xs leading-5">
              {workflowRules}
            </pre>
            <p>
              The Queue loop is list_queue_work, claim_queue_work, then either
              ask_queue_question for the smallest question, raising the Needs
              your input flag (state unchanged) or release_queue_work to hand it
              back, and finally complete_queue_work. A Queue directive says what
              the person wants; it never widens the grant.
            </p>
            <p>
              Every write takes an operationId, and corrections carry
              expectedUpdatedAt or expectedVersion, so a retry corrects the
              earlier attempt instead of duplicating it. Archive is reversible
              and is the only destructive verb this connection ever gets: it
              cannot permanently delete, archive a whole move, publish, share,
              export, manage household access, or act outside Assist With
              Moving.
            </p>
          </FaqItem>
          <FaqItem id="rules" question="What rules does every connected AI get?">
            <p>{connectionPolicy.instructions}</p>
          </FaqItem>
          <FaqItem id="tools" question="Which tools are there?">
            <p>
              These are all the tools the canonical door can ever serve, and a
              connection is shown only the ones its grant covers. Sale, export,
              household admin, photo upload, and raw CRUD are not in it.
            </p>
            <ul className="divide-y divide-border">
              {canonicalToolCatalog.map((group) => (
                <li key={group.scope} className="py-3 font-mono text-xs leading-5">
                  <span className="block wrap-anywhere text-foreground">{group.scope}</span>
                  <span className="mt-1 block wrap-anywhere">{group.tools.join(", ")}</span>
                </li>
              ))}
            </ul>
            <p>
              The remote API-key surface is a separate catalog on a separate
              door, available when a user intentionally creates a broader
              API-key connection:
            </p>
            <ul className="list-disc space-y-1 pl-5">
              {apiKeyExtendedToolGroups.map((group) => (
                <li key={group}>{group}</li>
              ))}
            </ul>
          </FaqItem>
          <FaqItem id="doors" question="What are the four doors?">
            <p>
              A tool that works on one door proves nothing about another. Check
              the live catalog of the door you actually connected to.
            </p>
            <ul className="divide-y divide-border">
              {doors.map((door) => (
                <li key={door.name} className="py-3">
                  <span className="flex flex-wrap items-center gap-2">
                    <AddressLine address={door.name} />
                    <Badge variant="outline">{door.role}</Badge>
                  </span>
                  <span className="mt-1 block">{door.copy}</span>
                </li>
              ))}
            </ul>
          </FaqItem>
          <FaqItem id="status" question="What works today, and what is unfinished?">
            <p>
              <Badge variant="outline">Partial</Badge>{" "}
              <strong className="text-foreground">Bring your AI.</strong> The
              endpoint, product scopes, grant boundary, Queue workflow, and
              immediate revocation are implemented. No AI product has completed
              a full connect, grant, read, evidence, save, revoke, and reconnect
              lifecycle against it, so the whole connection is Partial rather
              than Current.
            </p>
            <p>
              <Badge variant="outline">Partial</Badge>{" "}
              <strong className="text-foreground">Verified client identity.</strong>{" "}
              The resource prefers, validates, and refuses Client ID Metadata
              Documents in code, but the provider-side configuration that
              enables that path is not yet done, so dynamic registration is
              still what clients meet in practice. The grant screen itself is
              Current: approve, review, and revoke in Settings.
            </p>
            <p>
              <Badge>Current</Badge>{" "}
              <strong className="text-foreground">Manual Queue handoff.</strong>{" "}
              With no connection at all, a person can copy a Queue item&apos;s
              bounded brief into any AI and paste the result back into the same
              item. The handoff completes without MCP, OAuth, or a key.
            </p>
          </FaqItem>
        </FaqList>
      </PublicBand>
    </PublicPageChrome>
  );
}

/** Addresses inside prose never break across lines. */
function keepAddressesWhole(text: string) {
  return text.split(/(https:\/\/\S+)/).map((part, index) =>
    index % 2 ? (
      <span key={index} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

function SnippetBlock({
  title,
  text,
  buttonLabel,
}: {
  title: string;
  text: string;
  buttonLabel: string;
}) {
  return (
    <div className="mt-4 first:mt-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium">{title}</p>
        <CopyTextButton
          text={text}
          label={buttonLabel}
          ariaLabel={`Copy ${title}`}
          className="min-h-11"
        />
      </div>
      <pre className="overflow-x-auto whitespace-pre-wrap wrap-anywhere rounded-md bg-muted/35 p-3 font-mono text-xs leading-5 text-muted-foreground">
        <SnippetLines text={text} />
      </pre>
    </div>
  );
}

function McpVisual() {
  return (
    <div className="hidden rounded-md border border-border bg-card p-4 lg:block">
      <div className="flex items-center justify-between border-b border-border pb-3">
        <p className="text-lg font-semibold">Your AI calls tools</p>
      </div>
      <div className="mt-4 space-y-3">
        {[
          ["1", "User signs in to Assist With Moving."],
          [
            "2",
            "Their AI connects to the canonical door, or a key-only door for headless tools.",
          ],
          [
            "3",
            "Connecting creates a full-access grant by default; only the tools it currently covers are listed.",
          ],
          ["4", "Revoking the grant refuses the very next call."],
        ].map(([step, copy]) => (
          <div
            key={step}
            className="flex gap-3"
          >
            <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-sm font-semibold text-primary-foreground">
              {step}
            </span>
            <p className="text-sm leading-6 text-muted-foreground">{copy}</p>
          </div>
        ))}
      </div>
      <Link
        href="/api"
        className="mt-4 inline-flex min-h-11 items-center gap-2 text-sm text-primary"
      >
        REST API fallback
        <ArrowRight className="size-4" aria-hidden="true" />
      </Link>
    </div>
  );
}
