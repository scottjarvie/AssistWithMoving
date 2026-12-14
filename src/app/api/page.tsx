import type { Metadata } from "next";
import {
  ArrowRight,
  Boxes,
  Camera,
  FileText,
  Map,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";

import {
  FeatureGrid,
  PublicBand,
  PublicPageChrome,
} from "@/components/public-page-chrome";
import { Badge } from "@/components/ui/badge";

export const metadata: Metadata = {
  title: "Assist With Moving API",
  description:
    "Public REST API overview for Assist With Moving agents and integrations.",
};

const apiCards = [
  {
    title: "Move setup",
    copy: "Create or update a move, origin/destination context, spaces, transport resources, transport zones, and starter inventory.",
    icon: Map,
  },
  {
    title: "Inventory intake",
    copy: "Create one item or batch upsert up to 100 items with dimensions, weight estimates, provenance, review flags, and disposition.",
    icon: Boxes,
  },
  {
    title: "Photo evidence",
    copy: "Upload JPEG, PNG, or WebP evidence in one API call as raw bytes, multipart form data, URL, data URL, or base64. Images get web-ready derivatives server-side, uploads can queue AI review suggestions, and direct uploads return agentReview summaries for quick user correction.",
    icon: Camera,
  },
  {
    title: "Sell workflow",
    copy: "Prepare sale listings for sell-marked items with platform status, title, description, pricing, research depth, and buyer counts.",
    icon: FileText,
  },
  {
    title: "Layout and load planning",
    copy: "Fetch agent context, planned items, floor plans, resources, zones, capacity reports, and move-day checklists.",
    icon: RefreshCw,
  },
  {
    title: "Scoped access",
    copy: "Use revocable API keys with explicit scopes. Add or invite household collaborators by email with the members/manage scope.",
    icon: ShieldCheck,
  },
];

const scopes = [
  "moves/read",
  "moves/write",
  "inventory/read",
  "inventory/write",
  "queue/read",
  "queue/write",
  "plans/read",
  "plans/write",
  "photos/write",
  "exports/read",
  "exports/create",
  "members/manage",
];

export default function ApiPage() {
  return (
    <PublicPageChrome
      title="A structured API for move helpers and AI agents."
      description="The Assist With Moving API lets trusted tools create moves, add inventory, upload evidence, prepare sale listings, plan loads, and export documentation. Public docs are readable before login; private data requires a user-created API key."
      visual={<ApiVisual />}
    >
      <PublicBand>
        <details>
          <summary className="min-h-11 cursor-pointer py-2 text-lg font-semibold">
            What the API can do
          </summary>
          <FeatureGrid cards={apiCards} />
        </details>
      </PublicBand>

      <PublicBand>
        <div className="grid gap-8 lg:grid-cols-[0.85fr_1.15fr]">
          <div>
            <h2 className="manifest-title">
              Start with context, then write in batches.
            </h2>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              Assistants should avoid clicking around when the API can return a
              structured move context. Use dry runs for bulk changes, preserve
              provenance for estimates, and prefer batch endpoints over chatty
              loops.
            </p>
          </div>
          <dl className="divide-y divide-border border-y border-border">
            {[
              ["Base URL", "https://movingmanifest.com/api/v1"],
              ["Auth", "Authorization: Bearer mmk_..."],
              [
                "Discovery",
                "GET /me, GET /moves, GET /moves/{moveId}/agent-context",
              ],
              ["Batch intake", "POST /moves/{moveId}/items/batch-upsert"],
              ["Image upload", "POST /images/upload or POST /photos/upload"],
              ["Machine contract", "GET /openapi.json"],
            ].map(([label, value]) => (
              <div key={label} className="py-2.5">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="mt-0.5 break-words font-mono text-sm">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </PublicBand>

      <PublicBand>
        <details>
          <summary className="min-h-11 cursor-pointer py-2 text-lg font-semibold">
            Available AI helper scopes
          </summary>
          <div className="grid gap-6 lg:grid-cols-[0.7fr_1.3fr]">
            <div>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">
                The Settings screen defaults to a useful assistant key. Users
                can still remove scopes, restrict a key to one move, rotate it,
                or revoke it after the helper session. Member management is an
                explicit extra scope because it grants real account access. A
                spouse or collaborator can be invited by email before they
                create an account; access activates when they sign in with that
                email.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {scopes.map((scope) => (
                <Badge key={scope} variant="outline">
                  {scope}
                </Badge>
              ))}
            </div>
          </div>
        </details>
      </PublicBand>
    </PublicPageChrome>
  );
}

function ApiVisual() {
  return (
    <div className="lg:rounded-md lg:border lg:border-border lg:bg-card lg:p-4">
      <div className="flex items-center justify-between border-b border-border pb-3">
        <p className="text-lg font-semibold">Assistant-safe order</p>
      </div>
      <ol className="mt-4 space-y-3">
        {[
          "Authenticate with a user-created key.",
          "Read /me and list moves.",
          "Fetch /agent-context for IDs, spaces, items, and guidance.",
          "Dry-run batch changes.",
          "Write, verify, then summarize what changed.",
        ].map((step, index) => (
          <li key={step} className="flex gap-3">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-sm font-semibold text-primary-foreground">
              {index + 1}
            </span>
            <span className="text-sm leading-6 text-muted-foreground">
              {step}
            </span>
          </li>
        ))}
      </ol>
      <a
        href="/openapi.json"
        className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm text-primary"
      >
        Open machine-readable OpenAPI
        <ArrowRight className="size-4" aria-hidden="true" />
      </a>
    </div>
  );
}
