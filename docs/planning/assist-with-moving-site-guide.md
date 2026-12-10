# Assist With Moving — Site Guide

The canonical product North Star and operating guide for **Assist With Moving**. Written for the people and AIs who build, audit, and evolve the site. Git keeps history; the [tracker](../tracker/GUIDE.md) holds active work; [README.md](../../README.md) holds the repository map and local commands; [docs/api-and-mcp.md](../api-and-mcp.md) is authoritative for REST and MCP surface mechanics; and [Assist With Moving — Project Philosophy](assist-with-moving-project-philosophy.md) (v1.9.1, preserved with its synchronized HTML reader) remains the historical companion for earlier dated receipts. Shared rules every Assist site follows (Queue, Library, MCP/OAuth, media, storage limits, URL map, truth surfaces, navigation, support, delivery) live in the family [Core Philosophy](https://github.com/scottjarvie/assistwithlife/blob/main/planning/assist-with-sites-core-philosophy.md).

> **How to read status labels in this guide (verified against `origin/main` `ecb70ed7ade7014e4f17aadb5858f9a1e7bb2be3` on 2026-12-09):** Every capability states clearly whether it is **Live** (shipped on `main` today; repository source verified at `ecb70ed7`), **Active build** (in open PRs or active engineering), or **Target** (approved North Star direction or Core gap not yet shipped). Never cite an Active build or Target capability as already live in public copy or AI tool instructions.

---

## The North Star: The Multi-AI Living Relocation and Move-Plan Vault

**Assist your AI, so it can assist you with moving.**
*House sentence:* **Assist you and your AI with every part of your move.**

A real move is not a static packing list—it is a changing multi-month transition spanning candidate places, rooms and floor plans, household belongings, boxes, vehicles and load weights, partner and helper coordination, vendor estimates, insurance or military PCS evidence, and post-move claims. Ordinary AI chat threads scroll away and lose why a destination was chosen, which measurements were estimated from a photo versus measured by hand, or what still blocks move day. Conventional moving websites splinter that work into disconnected checklists, marketplaces, or unlinked folders of scans.

**Assist With Moving is the permanent, user-controlled, multi-AI living relocation, candidate-comparison, household-coordination, and move-plan vault** beside whichever AI(s) you use. One AI can walk through room photos to draft inventory with honest confidence and provenance; another can plan 2D furniture placements in Layout Studio, validate truck/trailer load weights, or audit a claims or PCS documentation packet; and a partner, helper, or future AI session can pick up the exact move state, settled decisions, open questions, and Queue handoffs without starting over.

**Primary starting point *(Live doctrine)*:** Lead first-time guidance, defaults, terminology, and public stories with a **household home move**, growing smoothly from a simple move (origin, destination, a few boxes, one vehicle) to a coordinated household move, a provider-assisted move, and a documented claim or military PCS move. Business moves, office relocations, temporary moves, downsizing, and renovation-adjacent moves extend the same durable model without forking into separate products.

**Brand vs. compatibility host *(Live)*:** The released public and signed-in product identity is **Assist With Moving**. `assistwithmoving.com` is the public product entry and currently redirects to the authenticated compatibility host `movingmanifest.com`, where production Clerk, OAuth resources, and `mmk_` API keys remain bound until a separately approved cutover.

### Four Defining Principles

1. **Continuity with control across changing plans *(Live foundation · Target full cross-move graph)*.** Preserve the changing move—places, spaces, inventory, boxes, transport, layouts, decisions, estimates, plan results, source checks, and Queue handoffs—so a revised date, changed destination, or switch of AI never forces a restart. *Live:* `moves`, `moveSpaces`, `items`, `plannedItems`, `boxes`, `transportResources`/`transportZones`/`transportTrips`, `floorPlans`, `movePlanningRecords`, `queueItems`, and `auditLogs`. *Target:* first-class general tasks/dependencies, move-wide budgets/vendor quotes, and candidate-home comparison tables.
2. **Keep observations, estimates, proposals, and confirmed truth apart *(Live foundation · Target full Document Memory)*.** Never flatten an AI photo estimate into a tape-measured dimension, a desired future purchase into owned weight, or an AI draft into an accepted record. *Live:* `measurementProvenance` (`photoEstimate`, `aiEstimate`, `manualMeasurement`, `manufacturerSpec`, `moverConfirmed`, etc.), `plannedItems` excluded from owned load weight/volume until converted, `movePlanningRecords` statuses (`draft`, `current`, `needsReview`, `confirmed`, `superseded`, `blocked`, `failed`, `notRelevant`), and record-level AI proposals (`aiTextSuggestions`, `aiPhotoSuggestions`, `aiPlanningSuggestions`, `planProposals`). *Target:* full Document Memory distinguishing original artifacts, extracted vs. person-confirmed facts, completed-form snapshots, and post-move claim/reimbursement retrieval.
3. **Collaboration-first household access separated from bounded share links *(Live partial foundation · Target full family sharing & roles)*.** Named people invited into a household or a single move (`householdMemberships`, `moveParticipants`, `moveRoleGrants`) are structurally separate from revocable recipient workflow links (`/share/<token>` via `shareLinks` and `documentationProfiles`). A share link never creates membership, and membership never creates a link. Crew-safe Move Day views and scoped packets strip private values, serial numbers, and restricted photos unless deliberately included.
4. **Scoped, revocable, multi-door AI authority without outside-world lock-in *(Live source & production foundation · Partial named-client proof)*.** OAuth sign-in grants full Moving access subject to the owner's carried restriction floor across OAuth connections (`aiAccessOwners` / `aiAccessConnections`); the AI can only inspect (`describe_connection`) or narrow (`reduce_connection`) its own connection, while only the signed-in person at `/settings/ai` can restore, resume, or widen access. Originals stay in private first-party Backblaze B2 storage—never raw provider links to an AI.

### What Assist With Moving Is *Not*

- **Not a static checklist or inventory-only catalog.** Inventory, boxes, layouts, transport, packets, and Move Day are capabilities on one durable move-planning foundation—none alone is the product identity.
- **Not an AI chatbot or autonomous task runner.** The site has no autonomous AI acting on its own; Queue directives wait until the person's chosen AI picks them up, and every core workflow works directly on the website without an AI.
- **Not a mover marketplace, booking engine, payment processor, or official PCS/insurer portal.** Moving organizes evidence, plans, and packets; it never books movers, buys supplies, submits claims, signs contracts, or guarantees legal, tax, insurance, real-estate, or military compliance.
- **Not a credential vault or external-conversation policeman.** Moving never stores mover, landlord, marketplace, bank, browser, or AI passwords/cookies/sessions, and never governs what a person discusses with their AI outside Moving.

### The Person, Their AI, and the Site

- **The person** owns the move, decides which people and AIs participate, approves household invitations and share links, confirms consequential decisions, corrects or exports records, and controls revocation at `/settings/ai` and `/settings`.
- **Their chosen AI** *(using whatever capabilities its client has)* inspects move context, reads permitted photos/audio, organizes inventory, estimates measurements with explicit provenance, compares options, builds layouts or load plans, works Queue handoffs, and records structured results.
- **Assist With Moving** stores the durable move record, enforces household/move/scope boundaries, keeps append-only audit and grant history, renders visual views and scoped packets, and serves product-native MCP/REST surfaces.

**Boundary rule *(Live — Scott's 2026-08-09 clarification)*:** Moving governs *only* its own boundary—whether a specific AI may call Moving tools, read selected move data or evidence, mutate records, publish/share through Moving, or work Queue handoffs. Refusing a disallowed tool call limits only Moving's surface; it never polices what the person discusses with or asks of their AI outside Moving. Conversely, an external conversation or a Queue directive never silently widens a Moving grant.

**Outside-world rule *(Live)*:** Moving never independently contacts movers, landlords, employers, insurers, government offices, or relatives; never books, buys, signs, pays, or messages; and inherits none of the AI's outside sessions or credentials. Only what is deliberately submitted through a Moving route or tool becomes Moving data.

---

## AI Onboarding Map

### Start-Here Checklist

1. **Orientation for repo builders:** Read [AGENTS.md](../../AGENTS.md), [README.md](../../README.md), this Site Guide, and [docs/api-and-mcp.md](../api-and-mcp.md). Check [docs/tracker/GUIDE.md](../tracker/GUIDE.md) for tracked Cards (`MOV-####`) and Work Orders (`MOV-WO-###`).
2. **Respect all four MCP doors:** Never assume tool parity across `/mcp` (canonical stateless OAuth, catalog in `STATELESS_MOVING_TOOL_NAMES`), `/mcp/connect` (legacy persisted OAuth, 34 tools), `/api/mcp` (hosted API-key HTTP), and `assistwithmoving-mcp` (local stdio, 100 tools shared with `/api/mcp`).
3. **Orientation for connected OAuth AIs (`/mcp`):** Call `moving_describe_connection` to check active scopes/state, call `moving_get_move_brief` without `moveId` to list accessible moves, call `moving_search_move_records` before creating duplicates, and persist finished work atomically with `moving_save_complete_result` using a stable `operationId`.
4. **Hard coding invariants:** Agent-facing Convex tools must throw `ConvexError` (never plain `Error`). Never add code that lets an AI widen, resume, restore, or rotate its own connection. Keep `npm run check` passing locally before opening a ready PR; run `npm run docs:project-philosophy:check` and `npm run tracker:verify` whenever touching philosophy or tracker files.

### Building Blocks & Code Anchors

Every core domain block is anchored to its actual tables in [`convex/schema.ts`](../../convex/schema.ts) and [`convex/usageLimitsSchema.ts`](../../convex/usageLimitsSchema.ts), Next.js routes under `src/app/`, and primary canonical OAuth `/mcp` tools in [`convex/httpRoutes/mcp.ts`](../../convex/httpRoutes/mcp.ts) (wire names add the `moving_` prefix via `shared/moving-mcp-tool-names.mjs`).

| Building Block | Convex Tables | Primary App Routes | Main Canonical `/mcp` Tools (plus API-key/REST note) | Status |
| --- | --- | --- | --- | --- |
| **Households, Moves & People** | `households`, `householdMemberships`, `householdInvitations`, `moves`, `moveParticipants`, `moveRoleGrants`, `movePeople`, `movePlanningDefaults` | `/app/moves`, `/app/moves/[moveId]`, `/app/moves/[moveId]/overview`, `/app/moves/[moveId]/configure`, `/settings` | `get_move_brief`, `save_move_context`, `archive_move_records` *(whole-move archive & household invites stay website-only)* | **Live** *(progressive simple→claim composition & candidate-home comparison **Target**)* |
| **Spaces & Layout Studio** | `moveSpaces`, `floorPlans`, `planLevels`, `planEntities`, `planPlacements`, `planOps`, `planProposals` | `/app/spaces-transport`, `/app/moves/[moveId]/spaces`, `/app/moves/[moveId]/plan` | `get_move_brief`, `search_move_records`, `get_move_records`, `save_move_context`, `archive_move_records` *(Layout Studio op batches & SVG snapshots on `/api/mcp` & REST `/plans`)* | **Live** |
| **Inventory, Planned Items & Sell Pipeline** | `items`, `plannedItems`, `saleListings`, `inventoryDuplicateDecisions` | `/app/items`, `/app/items/[moveId]`, `/app/moves/[moveId]/inventory`, `/app/moves/[moveId]/capture`, `/app/moves/[moveId]/sell` | `search_move_records`, `get_move_records`, `save_inventory`, `save_complete_result`, `archive_move_records` | **Live** |
| **Boxes, Movable Units & Move Day** | `boxes`, `boxItems`, `archivedBoxAssignments`, `transportResources`, `transportZones`, `transportTrips`, `tripSpaces` | `/app/movable-units`, `/app/boxes/[boxId]`, `/app/box-labels`, `/app/moves/[moveId]/boxes`, `/app/moves/[moveId]/load-plan`, `/app/moves/[moveId]/move-day`, `/app/sub-manifest` | `get_move_brief`, `search_move_records`, `get_move_records`, `save_inventory`, `archive_move_records` *(box intake, load suggestions, capacity & crew-safe Move Day also on `/api/mcp` & REST)* | **Live** |
| **Planning Records (Decisions, Estimates, Plan Results, Source Checks)** | `movePlanningRecords`, `mcpOperations` | `/app/moves/[moveId]` *(Summary & planning results panel)* | `get_move_brief`, `search_move_records`, `get_move_records`, `save_planning_record`, `save_complete_result`, `archive_move_records` | **Live** *(general cross-move tasks, dependencies & vendor-quote budgets **Target**)* |
| **Evidence Media & Audio** | `itemPhotos`, `photoUploadSessions`, `audioPlaybackCapabilities`, `generatedObjects`, `uploadObjectClaims`, `storageDeletionJobs`, `sessionDeletionJobs` | `/app/moves/[moveId]/photos`, `/api/ai-upload`, `/api/media/display`, `/api/audio/[token]` | `get_evidence_media`, `begin_media_upload`, `begin_media_upload_batch`, `finish_media_upload`, `upload_media_inline` | **Live** *(private Backblaze B2 first-party relay + Node.js HEIC/HEIF/PDF rendering)* |
| **Talk While You Walk (v2)** | `walkthroughs`, `walkthroughAssets`, `walkthroughBlobDeletions` | `/app/moves/[moveId]/walkthrough`, `/api/walkthrough-stage/[token]` | `walkthrough_get_triage`, `walkthrough_get_frames`, `walkthrough_promote_keepers`, `walkthrough_dismiss_staging` | **Live** *(7-day staged rescue gallery in Convex storage, signed first-party relay URLs; only staged rows expire)* |
| **Packets, Exports & Scoped Share Links** | `documentationProfiles`, `exportJobs`, `shareLinks`, `shareLinkComments`, `accountExportJobs`, `accountDeletionRequests` | `/app/moves/[moveId]/packets`, `/app/claim-packet`, `/app/pcs-packet`, `/app/employer-packet`, `/app/mover-packet`, `/app/load-plan-packet`, `/share/[token]` | *(Export & share-link creation stay off canonical OAuth; available on website and scoped API-key/REST doors with AWL-0015 secret/contact check)* | **Live** *(full Document Memory & `/settings/data` + `/delete-account` **Target**)* |
| **AI Queue, Suggestions & Record Proposals** | `queueItems`, `queueActivities`, `ingestionQueueEntries`, `aiJobs`, `aiTextSuggestions`, `aiPhotoSuggestions`, `aiPlanningSuggestions` | `/app/queue`, `/app/moves/[moveId]/queue`, `/app/moves/[moveId]/ai-review` *(redirects: `/suggestions`, `/app/queue/suggestions`)* | `add_queue_item`, `list_queue_suggestions`, `withdraw_queue_suggestion`, `list_queue_work`, `claim_queue_work`, `release_queue_work`, `ask_queue_question`, `complete_queue_work` | **Live** *(top-level `/queue` alias **Target**)* |
| **AI Access, Grants & Audit** | `aiAccessOwners`, `aiAccessConnections`, `aiConnectionChanges`, `aiGrants`, `aiGrantActivities`, `apiKeys`, `apiIdempotencyKeys`, `apiRateLimitWindows`, `auditLogs` | `/settings/ai` *(alias `/settings/ai-connections`)*, `/settings`, `/mcp`, `/mcp/connect`, `/api/mcp` | `describe_connection`, `reduce_connection` | **Live** *(named-client lifecycle proof **Partial**)* |
| **Usage Limits, Storage Counters & Pro Passes** | `usageLimitSettings`, `usageLimitOverrides`, `usageLimitAudit`, `usageCounters`, `usageLimitEvents`, `uploadReservations`, `usageRecountRuns`, `usageRecountProofs`, `usageInventoryObjects`, `movePurges`, `householdBillingProfiles` | `/admin`, `/settings` *(Overview storage meter)* | *(Upload replies surface `storage` summary and policy lines automatically)* | **Live** accounting kit (`v2.0.1` / `proGates v2.1.0` / `proPasses v1.0.0`); **Active build** PR `#297` (`proPasses` table + `/admin#pro-passes` UI); **Target** Core v1.26.0 50 GB Pro default & operator backfill |

### Multi-View Moving Atlas

Different stages of a move ask fundamentally different questions of the same underlying records. Moving separates proven primary workspaces from experimental Explorer Lab lenses so everyday moving stays fast and unbloated while richer visualizations earn promotion:

#### Primary Views *(Live — Core Workspace Navigation)*
1. **Moves Launchpad & Move Summary (`/app/moves`, `/app/moves/[moveId]`)** — cross-move hub and per-move status, route, unanswered readiness questions (`moveQuestions`), planning results, and operations navigation (`Summary · Configure · Load Plan · Plan · Move Day · Packets · Queue`).
2. **Inventory & Movable Units Tables (`/app/items`, `/app/movable-units`, `/app/moves/[moveId]/inventory`, `/app/moves/[moveId]/boxes`)** — responsive dense tables with search, filtering, measurement provenance, duplicate review, box QR labels (`/app/box-labels`), and sub-manifests (`/app/sub-manifest`).
3. **Layout Studio (`/app/moves/[moveId]/plan`)** — interactive 2D floor plan and furniture placement studio supporting owned items and future `plannedItems`, fit checks, reversible `planOps`, AI `planProposals`, and SVG snapshots.
4. **Load Planner & Spaces/Transport (`/app/moves/[moveId]/load-plan`, `/app/spaces-transport`, `/app/moves/[moveId]/spaces`)** — transport resources (trucks, trailers, pods, storage), zones, trips, capacity/weight validation, locks, and deterministic assignment suggestions.
5. **Move Day Execution View (`/app/moves/[moveId]/move-day`)** — crew-safe loading/staging checklist (`all · ready · staged · loaded · exceptions`) that intentionally omits values, serial numbers, private notes, and restricted photos.
6. **Packets, Claims & Sell Pipeline (`/app/moves/[moveId]/packets`, `/app/*-packet`, `/app/moves/[moveId]/sell`, `/app/moves/[moveId]/photos`)** — scoped recipient packets (Claims, PCS, Employer, Mover, Load Plan), evidence density checks, condition-photo galleries, and sell/donate/keep disposition pipeline.
7. **The AI Queue & Record Review (`/app/queue`, `/app/moves/[moveId]/queue`, `/app/moves/[moveId]/ai-review`)** — directive handoff desk with `Waiting on AI · AI working · Needs your input · Answered · Everything`, hidden-by-default AI suggestions with count, and separate record-level AI proposal review.

#### Explorer Lab Views *(Target — Earn Promotion or Retire)*
8. **Candidate Home & Route Comparison Matrix** — Core §3 comparison table where criteria are the household's own columns, each cell keeps source + observed date, and ruled-out homes/options keep their rejection reason.
9. **Phase & Dependency Timeline** — milestone and deadline view connecting lease/closing dates, utility cutovers, packing debt, and downstream ripple effects when dates slip.
10. **Move Budget & Vendor Quote Desk** — structured cost ledger comparing dated mover/storage/shipping quotes, deposits, actuals, and employer/PCS reimbursements (distinct from item valuation and internal AI job cost).
11. **Document Memory & Post-Move Claim Vault** — unified artifact timeline pairing original contracts/receipts/forms with extracted-vs-confirmed fields, completed-form snapshots, and year-later claim/warranty/tax retrieval.

### The Five Family Systems (Anchored to Code)

1. **AI Queue & Suggestions — *Live (Core §4 & AWL-0016)*:** Implemented in [`convex/queue.ts`](../../convex/queue.ts), [`convex/lib/queueService.ts`](../../convex/lib/queueService.ts), [`convex/lib/queueSuggestions.ts`](../../convex/lib/queueSuggestions.ts), [`convex/mcpQueueWork.ts`](../../convex/mcpQueueWork.ts), `src/app/(product)/app/queue/page.tsx`, `src/app/(product)/app/moves/[moveId]/queue/page.tsx`, and [`src/components/ingestion-queue-list.tsx`](../../src/components/ingestion-queue-list.tsx). Uses the three lifecycle states (`waitingForAi`, `working`, `done`) plus the independent `needsInput` flag, `addedBy: person | ai_on_request | ai_suggestion`, hidden-by-default AI suggestions with exact badge counts in `WorkspaceNav`, and redirects from `/suggestions` and `/app/queue/suggestions`. *Gap (Target):* top-level `/queue` route alias (currently `/app/queue`).
2. **The Library — *Target (Core §4b)*:** Not yet built as a dedicated `/library` route with Research, Prompts, and Resources shelves or family catalogue/checkout MCP tools. Today, per-move research findings (`decision`, `estimate`, `planResult`, `sourceCheck`) live in `movePlanningRecords` (`convex/mcpPlanning.ts`) rather than an account-level curated shelf.
3. **Connect Your AI & Remote `/mcp` — *Live source & production foundation; Partial named-client proof (Core §5–6 & AWL-0015)*:**
   - **Canonical stateless OAuth door (`/mcp`):** [`convex/httpRoutes/mcp.ts`](../../convex/httpRoutes/mcp.ts) + [`convex/mcpPlanning.ts`](../../convex/mcpPlanning.ts) + [`convex/lib/aiGrants.ts`](../../convex/lib/aiGrants.ts) (`GRANT_BOUNDARY_VERSION = "2026-11-09"`, 6 `moving.*` scopes, catalog in `STATELESS_MOVING_TOOL_NAMES`, `moving_` wire prefix, Client ID Metadata Document preferred with DCR fallback, `offline_access` supported).
   - **AWL-0015 carried restriction floor & publishing check:** [`convex/lib/carriedAccess.ts`](../../convex/lib/carriedAccess.ts) maintains per-owner `aiAccessOwners` / `aiAccessConnections` / `aiConnectionChanges` so every new OAuth client inherits the narrowest unreleased limits across restricted OAuth connections (without name/app identity matching), while API keys stay on a separate floor. [`convex/lib/publishingCheck.ts`](../../convex/lib/publishingCheck.ts) and [`convex/lib/sharedPublishing.ts`](../../convex/lib/sharedPublishing.ts) refuse obvious secrets/cards/tokens and require exact batch `acknowledgeContactDetails: { emails, phones, addresses }` counts on share-link publishing and edits reachable by a live share link.
   - **Compatibility doors (explicitly distinct):** legacy persisted OAuth `/mcp/connect` (`convex/mcp.ts`, 34 tools), API-key HTTP `/api/mcp` (`src/app/api/mcp/route.ts`, rejects `?key=` query credentials), and local stdio `assistwithmoving-mcp` (`mcp-server/assistwithmoving-mcp.mjs`, 100 tools shared with `/api/mcp`).
   - **Discovery & management:** `/settings/ai` (with `/settings/ai-connections` redirect), `/ai`, `/ai/start`, `/mcp/guide`, `/ai.txt`, `/llms.txt`, `/llms-full.txt`, and `/.well-known/oauth-protected-resource/mcp`. *Gap (Partial):* real named-client end-to-end lifecycle proof (consent → read → media → save → revoke → reconnect) remains pending (`MOV-0035`, `MOV-0038`), so public copy stays client-neutral.
4. **Media Storage, Usage Limits & Pro Passes — *Live media relay & v2 accounting; Active build Pro Pass admin UI; Target 50 GB Pro default (Core §9)*:**
   - **Private Backblaze B2 first-party relay:** [`convex/aiMediaRelay.ts`](../../convex/aiMediaRelay.ts), [`convex/aiMediaMultipart.ts`](../../convex/aiMediaMultipart.ts), [`src/app/api/ai-upload/route.ts`](../../src/app/api/ai-upload/route.ts), [`src/app/api/media/display/route.ts`](../../src/app/api/media/display/route.ts), and [`convex/lib/media/renderEvidence.ts`](../../convex/lib/media/renderEvidence.ts) (Node.js rendering for HEIC/HEIF/PDF). AI audio playback uses 1-minute expiring capability tokens via [`convex/audioPlayback.ts`](../../convex/audioPlayback.ts) and `/api/audio/[token]`. Default per-file transport/policy caps in [`shared/media-limits.mjs`](../../shared/media-limits.mjs): 25 MiB image/PDF, 10 MB voice note (600 s max), 100 MiB audio, 500 MiB video.
   - **Usage limits & Pro passes:** [`convex/lib/usageLimits/core.ts`](../../convex/lib/usageLimits/core.ts) (`v2.0.1`), [`proGates.ts`](../../convex/lib/usageLimits/proGates.ts) (`v2.1.0`), and [`proPasses.ts`](../../convex/lib/usageLimits/proPasses.ts) (`v1.0.0`) are synced on `origin/main` (PR `#294`). On `origin/main`, [`convex/usageLimits.ts`](../../convex/usageLimits.ts) configures `movingProPlan` with `enforcement: "off"` and `DEFAULT_PLAN_STORED_BYTES` (`free: 1_000_000_000` [1 GB], `pro: 10_000_000_000` [10 GB]); operational runbook is in [`docs/operations/storage-allowance.md`](../operations/storage-allowance.md). *Active build:* open PR `#297` (`df/wave2-moving-pro-pass-admin-ui`, not yet merged) adds the `proPasses` table and the clickable 1-year Friend & Tester Pro Pass card at `/admin#pro-passes` (`pro-pass-admin v1.1.0`). *Target:* align `movingProPlan` to Core v1.26.0 §9 (**Free 0–0.999 GB [< 1 GB]**, **Pro 1–50 GB [50 GB]**) and complete operator backfill/enforcement review.
5. **Family Shell, Truth Surfaces, Privacy, Stats & Support — *Mixed Live & Target (Core §7, §10–15)*:**
   - **Live:** Public home `/` (zero Clerk/Convex JS, includes motto, house sentence, `MovingFaq`, `MovingExamples`, and starter prompt), `/updates` (static JSON changelog), `/features`, `/faq`, `/about`, `/pcs-moving`, `/claims-inventory`, `/privacy`, `/terms`; zero `"Coming"` / `"Coming soon"` strings across `src/` and `public/` (verified 2026-12-09); AWL-0018/0020 `FamilyRow` (`src/components/family-row.tsx`) and `AccountMenu` (`src/components/account-menu.tsx`); phone bottom nav (`WorkspaceNav` 5-column grid); `/admin` owner console (`src/app/(product)/admin/page.tsx`); `/settings` JSON account export and staged anonymization (`convex/accountPrivacy.ts`).
   - **Target / Alignment Gaps:**
     - **Support link (§12):** [`src/lib/support.ts`](../../src/lib/support.ts) still points to the dormant `https://assistwithlife.com/support` desk; migrate to `mailto:support@assistwithlife.com`.
     - **Shared routes (§9, §11):** `/ideas-and-usage` (currently an interactive `IdeasDialog` modal on `/` rather than a standalone route), `/me`, `/settings/data`, `/delete-account`, `/queue` alias, `/library`, and `/s/<token>` Unlisted route.
     - **Full account deletion (§7):** `convex/accountPrivacy.ts` currently anonymizes the Convex profile and revokes keys/share links/memberships; full Clerk identity deletion, Backblaze object purge, and content-bearing history purge remain **Target**.
     - **First-class light mode & nav placement (§13):** [`src/app/layout.tsx`](../../src/app/layout.tsx) currently hard-locks `className="... dark"`, though light tokens exist in [`src/app/globals.css`](../../src/app/globals.css); user-switchable Light/Dark mode and Top/Side desktop nav preference remain **Target**.

---

## Visual Identity & Tone *(Live foundation · Target light-mode switch)*

- **Palette & materials:** Warm earth/route dark workspace (`#151411` viewport ground, deep olive-slate cards, sage-route primary accent, amber/kraft secondary highlight in `src/app/globals.css`; tracker/editorial companion tokens `#eee9dc` paper, `#172631` ink, `#2f718a` route, `#b84f2f` signal). Core §13 palette registry starting direction is kraft cardboard + safety orange; Moving's current earth/route + amber-kraft visual system is an active distinct design pending light-mode activation and palette settlement.
- **Typography & motif:** `Geist` + `Geist Mono` with editorial field-guide drawings (`moving-drawings.tsx`), route notes, packing-label discipline, and tabular numbers for weights, volumes, and box counts. No AI slop—no purple gradients, sparkle/robot AI glyphs, or generic SaaS filler.
- **Voice:** Calm, practical, specific, and honest—always say **your AI** (never "our AI" or user-facing "agent"), label estimates/proposals/stale observations plainly, and never promise live price checks, automated booking, or universal client compatibility.

---

## Defaults for People and Their AI

This section states the defaults Assist With Moving sets up for end users and the working method published to connected AIs through `/ai`, `/ai.txt`, `/llms.txt`, and tool descriptions. The rules enforcing these defaults live in [The North Star](#the-north-star-the-multi-ai-living-relocation-and-move-plan-vault) and [The Five Family Systems](#the-five-family-systems-anchored-to-code).

### Defaults Assist With Moving Sets Up for a Person

- **New OAuth AI connection:** Full access across all 6 `moving.*` scopes (`moving.context.read`, `moving.evidence.read`, `moving.work.write`, `moving.queue.work`, `moving.archive`, `moving.suggestions.propose`), all owned moves, and no end date—subject only to the person's narrowest unreleased OAuth restriction floor if they previously restricted another OAuth connection.
- **Restriction and recovery:** Either the person (at `/settings/ai`) or the AI (`moving_reduce_connection`) may remove powers, shorten an end date, pause, or revoke. Only the signed-in person on `/settings/ai` can Restore, Resume, widen, or Forget. Reconnecting never lifts a restriction.
- **API keys (`mmk_`):** Created explicitly at `/settings` with the person's chosen scopes, optional single-move restriction, and expiry; never share a restriction floor with OAuth connections.
- **Privacy by default:** Every household, move, item, box, photo, audio clip, floor plan, and Queue item starts private. Unaccepted AI suggestions stay private even from delegated Queue runners and household managers until accepted.
- **Storage allowance:** Accounting is live with enforcement currently `off` on `origin/main` (`1 GB` Free / `10 GB` Pro code default, transitioning toward Core v1.26.0's `< 1 GB` Free / `50 GB` Pro target). Over-allowance accounts keep their existing files.

### How Assist With Moving Expects Your AI to Behave

Moving recommends this working method; it enforces only its tool, data, and grant boundaries:

1. **Check access and orient first.** Call `moving_describe_connection`, then `moving_get_move_brief` (omit `moveId` first to discover accessible moves) before asking redundant questions.
2. **Search before creating.** Call `moving_search_move_records` and follow returned cursors so items, boxes, spaces, and planning records are updated rather than duplicated.
3. **Keep provenance and uncertainty honest.** Record `measurementProvenance` (`photoEstimate`, `aiEstimate`, `manualMeasurement`, `manufacturerSpec`, `moverConfirmed`) and confidence; never present a photo estimate as a confirmed measurement or a `plannedItem` as owned load weight.
4. **Save finished work atomically and replay-safely.** Use `moving_save_complete_result` (passing `relatedQueueItemId` and `completeQueueItem: true` when closing a Queue handoff) with a stable `operationId` reused on retry.
5. **Respect the Queue contract.** Requests the person asked you to add use `addedBy: "ai_on_request"`. Your own unrequested ideas use `addedBy: "ai_suggestion"` with a clear reason and wait in the hidden-by-default AI-suggestions filter until the person accepts. Never answer or clear `Needs your input` yourself—raise it with the smallest exact question and release your claim. Never archive a flagged item to hide its question.
6. **Handle private media through Moving's first-party paths.** Read permitted photos/audio via `moving_get_evidence_media` (never expose raw storage links) and upload via `begin_media_upload` / `begin_media_upload_batch` → first-party relay → `finish_media_upload` (or `upload_media_inline` within the 512 KiB JSON-RPC ceiling).
7. **Scrub before publishing or updating shared records.** Across canonical OAuth writes affecting live shared packets as well as API-key/REST share-link flows (`convex/httpRoutes/mcp.ts`, `convex/lib/sharedPublishing.ts`), remove obvious secrets and personal contact details first; supply exact batch `acknowledgeContactDetails: { emails, phones, addresses }` counts when legitimate business contacts remain.
8. **Ask before any outside commitment.** Contacting movers, booking trucks/storage, paying, signing, or submitting claims happens outside Moving only on the person's explicit instruction.

### Working Around AI Client Differences

Describe AI clients by capability, never by an unproved supported-apps list:

- **OAuth MCP clients:** Connect to `https://movingmanifest.com/mcp` (Client ID Metadata Document preferred; DCR supported as fallback). New tools appear in a fresh conversation after a release.
- **API-key or local CLI clients:** Use `https://movingmanifest.com/api/mcp` or `assistwithmoving-mcp` (stdio) with a scoped `mmk_` key when full Layout Studio, load-assignment, export, or bulk-photo workflows are needed.
- **Clients without file-upload/outbound-network access:** Use `upload_media_inline` for small files or ask the person to upload directly on the website.
- **No connector:** Every core moving workflow works directly on the website; manual Queue handoffs support copying a bounded brief and pasting results back.

---

## Settled Decisions Ledger

| Date | Decision |
| --- | --- |
| 2026-07-30 | Initial Assist With Moving product identity established: household home move as primary starting point; durable move-planning workspace rather than checklist or inventory-only app. |
| 2026-08-08 | Repo-owned `docs/tracker/` (`MOV-####` Cards, `MOV-WO-###` Work Orders, Guide) and fail-closed state-vs-software fast lane adopted (provider proof recorded in `MOV-0001`). |
| 2026-08-09 | **Scott's controlling authority-boundary clarification:** Moving governs only its own tools, data, record operations, and recorded handoffs—never the person's external AI conversation; Moving itself never independently takes outside-world actions. |
| 2026-08-11 | Connected Moving product model approved: progressive simple → coordinated household → provider-assisted → documented/claim move; permission-filtered Move Brief; distinct named-participant vs. bounded share-link roles; Document Memory / Move Evidence Packets; post-move claims/warranty/tax continuity. |
| 2026-08-13 | **Assist With Moving** released as visible public/signed-in brand (PR `#184`), with `assistwithmoving.com` redirecting to `movingmanifest.com` while Clerk/OAuth/API compatibility names stay intact until a separately approved cutover. |
| 2026-08-17 | Four distinct MCP doors formalized (`/mcp`, `/mcp/connect`, `/api/mcp`, stdio) with automated doc-catalog drift testing (`tests/unit/mcp-doc-tool-catalog.test.ts`); DCR confirmed as approved soft-launch fallback beside CIMD-first preference; recipient workflow links kept distinct from read-only family Unlisted. |
| 2026-11-09 | **AWL-0015 & AWL-0016 settled:** OAuth sign-in grants full access (all current/future scopes, no end date) subject to the owner's carried OAuth restriction floor (API keys stay separate); `reduce_connection` only narrows, `/settings/ai` restores; share-link publishing requires secret refusal + batch `acknowledgeContactDetails` counts; AI suggestions move into the Queue behind an off-by-default filter with exact count and `addedBy` (`person \| ai_on_request \| ai_suggestion`); `Needs your input` stays an independent flag on the three lifecycle states. |
| 2026-11-12 | **AWL-0018/0020 family navigation:** Compact `FamilyRow` with `All N` overflow roster and structured `AccountMenu` shipped (`src/components/family-row.tsx`, `src/components/account-menu.tsx`). |
| 2026-12-09 | **North Star Site Guide & Core Philosophy v1.26.0 adopted:** Canonical Site Guide established at `docs/planning/assist-with-moving-site-guide.md` aligned to Core v1.26.0 (`5cc5fd3`); adopts **Free 0–0.999 GB (< 1 GB) / Pro 1–50 GB (50 GB)** storage direction (current `origin/main` code default 1 GB / 10 GB with enforcement off; PR `#297` adds `/admin#pro-passes` 1-year friend/tester Pro passes) and **zero "Coming" / "Coming soon" public feature labels** (verified clean across `src/` and `public/` at `ecb70ed7`). Historical `assist-with-moving-project-philosophy.md` (v1.9.1) retained intact for tracker and reader compatibility. |

---

## Related Documents

| Document | Use It For |
| --- | --- |
| [Assist With Moving — Project Philosophy](assist-with-moving-project-philosophy.md) | Historical v1.9.1 companion (2026-08-17) kept synchronized with its HTML reader and tracker metadata; this Site Guide wins on newer Core v1.26.0 alignment and current `origin/main` truth |
| [API and MCP Guide](../api-and-mcp.md) | Authoritative reference for REST `/api/v1`, all four MCP doors, scopes, idempotency, and connection-code rules |
| [Stateless MCP Foundation](moving-stateless-mcp-foundation.md) & [Bring Your AI Alignment](moving-bring-your-ai-mcp-oauth-alignment.md) | Stateless OAuth `/mcp` design contract and Bring Your AI delivery alignment |
| [Storage Allowance Operations](../operations/storage-allowance.md) | Storage accounting, recount, repair, deletion-switch release order, and fixed transport ceilings |
| [MCP Production Acceptance](../operations/mcp-production-acceptance.md) | Production acceptance and live verification procedures |
| [Tracker Guide](../tracker/GUIDE.md) | Active build Cards (`MOV-####`) and Work Orders (`MOV-WO-###`) |
| [Core Philosophy v1.26.0](https://github.com/scottjarvie/assistwithlife/blob/main/planning/assist-with-sites-core-philosophy.md) | Shared Assist family contract (private repo `scottjarvie/assistwithlife`) |

---

## Core Philosophy §17.5 Alignment Record

```text
Document:      Assist With Moving — Site Guide
Canonical:     docs/planning/assist-with-moving-site-guide.md
Family Core:   Assist With Sites — Core Philosophy v1.26.0 (2026-12-09) — scottjarvie/assistwithlife/main @ 5cc5fd3
Aligned:       2026-12-09 — repository (origin/main @ ecb70ed7ade7014e4f17aadb5858f9a1e7bb2be3) and public surfaces reviewed
Adopted:       Three-way promise & "your AI" voice; zero "Coming" / "Coming soon" public feature labels (§10, verified clean in src/ & public/); Free 0–0.999 GB (< 1 GB) / Pro 1–50 GB (50 GB) storage direction (§9); AWL-0016 three-state Queue + independent Needs-your-input flag + hidden-by-default AI suggestions (§4); AWL-0015 full-access-on-sign-in, carried OAuth restriction floor, self-narrowing reduce_connection, and share-link secret/contact check (§5); stateless remote /mcp + synchronized /ai, /ai.txt, /llms.txt (§5–6); first-party private Backblaze B2 media relay (§9); AWL-0018/0020 FamilyRow & AccountMenu (§13, §15); repo-owned Cards / Work Orders / Guide tracker & fail-closed state fast lane (§16.1–16.2); localhost-first batched delivery (§16.5–16.6)
Active build & gaps:
  - Open PR #297 (df/wave2-moving-pro-pass-admin-ui, unmerged): adds proPasses table and /admin#pro-passes 1-year friend/tester Pro pass UI (pro-pass-admin v1.1.0); origin/main currently carries synced core v2.0.1 / proGates v2.1.0 / proPasses v1.0.0 with movingProPlan at enforcement "off" and 1 GB Free / 10 GB Pro defaults — updating movingProPlan to Core v1.26.0 50 GB Pro and completing operator backfill/enforcement remain pending.
  - Support link (§12): src/lib/support.ts and public/ai.txt still link the dormant https://assistwithlife.com/support desk instead of mailto:support@assistwithlife.com.
  - Shared routes & surfaces (§4b, §9, §11): /library (Research/Prompts/Resources shelves), standalone /ideas-and-usage page (currently IdeasDialog modal on /), /me, /settings/data, /delete-account, top-level /queue alias (currently /app/queue), and read-only /s/<token> Unlisted route are not yet shipped.
  - Account deletion (§7): convex/accountPrivacy.ts currently exports JSON and anonymizes/revokes Convex records rather than completing Clerk identity deletion, Backblaze object purge, and full content-bearing history removal.
  - Light mode & nav placement (§13): src/app/layout.tsx hard-locks dark mode (light CSS tokens exist in src/app/globals.css); user-switchable Light/Dark mode and Top/Side desktop nav preference are not yet wired.
  - Named-client MCP proof (§5): canonical /mcp stays Partial until a real named AI client completes consent → read → media → save → revoke → reconnect end-to-end (MOV-0035, MOV-0038).
  - Domain North Star depth: candidate-home comparison matrix, general tasks/dependencies, move-wide budgets/vendor quotes, and full Document Memory / completed-form snapshots remain Target.
Differs:
  - Four distinct MCP doors (/mcp, /mcp/connect, /api/mcp, stdio) intentionally keep separate catalogs and proof levels; API keys and OAuth connections maintain separate restriction floors.
  - Scoped recipient workflow links (/share/<token>) are not renamed family "Unlisted" because selected profiles allow recipient comments/bounded actions and expiry; family Unlisted remains a separate read-only destination.
  - Brand vs. technical compatibility: Assist With Moving is the public/signed-in identity while movingmanifest.com, mmk_ keys, and Clerk/OAuth resources remain the authenticated compatibility host until a separately approved cutover.
  - Historical companion preserved: docs/planning/assist-with-moving-project-philosophy.md (v1.9.1) and its generated HTML reader stay intact because tracker verification, state-publication allowlists, and doc-catalog tests currently reference them.
  - Scott's 2026-08-09 authority clarification: Moving governs only its own tool/data/handoff boundary and never polices outside AI conversations.
Evidence:      origin/main commit ecb70ed7ade7014e4f17aadb5858f9a1e7bb2be3 (2026-12-09); Core Philosophy v1.26.0 @ scottjarvie/assistwithlife/main 5cc5fd3; convex/schema.ts; convex/usageLimitsSchema.ts; convex/httpRoutes/mcp.ts; convex/lib/aiGrants.ts; convex/lib/carriedAccess.ts; convex/lib/publishingCheck.ts; convex/usageLimits.ts; convex/lib/usageLimits/{core,proGates,proPasses}.ts; convex/aiMediaRelay.ts; convex/audioPlayback.ts; convex/accountPrivacy.ts; shared/media-limits.mjs; src/lib/support.ts; src/app/layout.tsx; src/app/(marketing)/page.tsx; src/components/{family-row,account-menu,workspace-nav,move-operations-nav}.tsx; public/{ai,llms}.txt; open PR #297
```
