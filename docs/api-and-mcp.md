# Assist With Moving API and MCP Guide

This guide covers the shipped `v1` REST API, the canonical stateless OAuth MCP,
the compatibility OAuth and API-key doors, and the
maintainer-only stdio server.
The API is designed for controlled automation: API keys carry explicit scopes,
may be restricted to one move, and all write paths are auditable.

`assistwithmoving.com` is the public product entry. It currently redirects to
the authenticated compatibility host, `movingmanifest.com`, because production
Clerk and OAuth are bound there. The brand is Assist With Moving and code
identifiers now read `AssistWithMoving`; technical URLs, `mmk_` keys, and
existing OAuth resources retain their `movingmanifest` compatibility names until
a separately approved provider/domain migration.

## Base URL

Production:

```text
https://movingmanifest.com/api/v1
```

Local development uses the same path through the Next rewrite when
`CONVEX_HTTP_ACTIONS_URL` is configured.

## Authentication

Send API keys as bearer tokens:

```bash
curl https://movingmanifest.com/api/v1/moves \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

The API authenticates requests using the key in the `Authorization` header.
Examples use a placeholder. Settings lets you create and revoke keys for
individual integrations.

## Scopes

API keys can include these scopes:

| Scope | Allows |
| --- | --- |
| `moves/read` | List and read move records. |
| `moves/write` | Update move metadata and create/update transport resources and zones. |
| `inventory/read` | Read items, boxes, assignments, and photo metadata. |
| `inventory/write` | Create/update items, boxes, and assignments. |
| `queue/read` | Discover canonical Queue handoffs and attributable activity for an allowed move/owner. |
| `queue/write` | Claim, release, return, fail, or complete canonical Queue handoffs; does not grant inventory or other domain writes. |
| `plans/read` | List/read Layout Studio plans, summaries, proposal lists, and SVG snapshots. |
| `plans/write` | Apply Layout Studio op batches and create pending plan proposals. |
| `photos/write` | Start/finalize photo upload sessions and attach/update photo metadata. |
| `exports/read` | List profiles, exports, share-link metadata, and read unexpired export artifacts. |
| `exports/create` | Create export jobs and checked share links. Revoking links requires only active access, with no powers. |
| `members/manage` | Read existing household members; invitations stay website-only. |

Keys may also be restricted to a single move. A move-restricted key should use
move-scoped endpoints such as `/moves/{moveId}/exports/{exportJobId}`.
The move summary endpoint requires `moves/read`, `inventory/read`, and
`exports/read` because it returns move, inventory, photo metadata, documentation,
and export state in one response. The move questions endpoint requires
`moves/read` and `inventory/read` because it summarizes missing setup,
inventory, evidence, resource, load, PCS, and packet details. The Move Day
checklist endpoint also requires `moves/read` and `inventory/read` because it
returns crew-safe box status, counts, assignments, warnings, and exception notes.
Layout Studio plan endpoints use `plans/read` and `plans/write`; move-restricted
keys can access only plans belonging to their restricted move.

Top-level object aliases such as `/items/{itemId}`,
`/items/{itemId}/convert-to-box`, `/boxes/{boxId}`, and
`/photos/{photoId}/attach` still validate object ownership server-side. For
move-restricted keys, include `moveId` in the JSON body or query string so the
key can be authenticated before the object is loaded. Top-level `DELETE`
aliases, including `/items/{itemId}` and `/boxes/{boxId}/items/{itemId}`, must
pass `moveId` as a query parameter because DELETE bodies are not parsed.

Examples for move-restricted keys:

```bash
curl -X PATCH https://movingmanifest.com/api/v1/items/ITEM_ID \
  -H "Authorization: Bearer mmk_replace_with_a_move_scoped_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: item-update-001" \
  -d '{ "moveId": "MOVE_ID", "room": "Office" }'

curl -X DELETE "https://movingmanifest.com/api/v1/items/ITEM_ID?moveId=MOVE_ID" \
  -H "Authorization: Bearer mmk_replace_with_a_move_scoped_key" \
  -H "Idempotency-Key: item-delete-001"
```

## Agent Journey Smoke

`npm run smoke:agent-journey` runs the canonical public API/MCP journey through
the reusable Node client. It verifies the API key context, creates a labeled
`[SMOKE] agent-journey ...` move, batch-upserts idempotent inventory rows,
uploads and attaches a photo fixture, packs five items into a box, reads the
summary, and archives the smoke move in cleanup.

The command is intentionally env-gated:

```bash
SMOKE_TEST_API_KEY=mmk_dedicated_smoke_key \
ASSISTWITHMOVING_API_BASE_URL=https://preview-or-local.example/api/v1 \
npm run smoke:agent-journey
```

If neither `SMOKE_TEST_API_KEY` nor `ASSISTWITHMOVING_API_KEY` is set, the command
skips without writing. When pointed at `https://movingmanifest.com/api/v1`, it
also requires `SMOKE_TEST_ALLOW_PRODUCTION_WRITES=true`; use that only with a
dedicated household-scoped smoke key and clearly synthetic test data. Never run
the smoke with a real customer move-restricted key, and never paste secret values
into logs, issues, or PR descriptions.

## Errors

Errors return JSON:

```json
{
  "error": {
    "code": "unauthorized",
    "message": "Use a Bearer API key."
  }
}
```

Common statuses:

| Status | Meaning |
| --- | --- |
| `400` | Invalid request or validation failure. |
| `401` | Missing or invalid bearer API key. |
| `403` | API key does not have the required scope. |
| `404` | Route or object was not found for that household/move. |
| `409` | Idempotency key was reused with different request content. |

## Pagination

List endpoints accept:

| Query | Default | Notes |
| --- | --- | --- |
| `limit` | `50` | Clamped to `1..100` for REST helper pagination. |
| `cursor` | `0` | Offset cursor returned as `page.nextCursor`. |

Paginated responses look like:

```json
{
  "data": [],
  "page": {
    "limit": 50,
    "nextCursor": null,
    "total": 0
  }
}
```

## Idempotency

Send `Idempotency-Key` on non-GET requests that may be retried:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/items \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: item-import-row-001" \
  -d '{ "name": "Desk lamp", "room": "Office" }'
```

If the same key and same request are replayed, the stored response is returned.
If the same key is reused with different request content, the API returns `409`.

Most idempotency entries live for 24 hours. Upload-init idempotency uses the
shorter upload session TTL for first-party upload links.

## Rate Limits

REST API requests are limited per API key to 300 requests per 5-minute window.
Responses from authenticated API-key requests include:

| Header | Meaning |
| --- | --- |
| `X-RateLimit-Limit` | Maximum requests allowed in the current window. |
| `X-RateLimit-Remaining` | Requests left for the API key in the current window. |
| `X-RateLimit-Reset` | Unix timestamp, in seconds, when the window resets. |
| `Retry-After` | Seconds to wait before retrying, only returned with `429`. |

When a key exceeds the window, the API returns HTTP `429`:

```json
{
  "error": {
    "code": "rate_limited",
    "message": "API rate limit exceeded. Retry after 120 seconds."
  }
}
```

Clients should still behave conservatively:

- Prefer coarse tools and batch flows over chatty loops.
- Use `limit` and pagination.
- Use idempotency keys for writes.
- Back off on platform errors or `429` if Vercel/Convex returns one.

## Moves and Inventory

Inspect the current API key context:

```bash
curl https://movingmanifest.com/api/v1/me \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

The context response includes the key's version, status, expiry (null for no
end date), scopes and whether it is move-restricted. With `moves/read`, it also
includes the authorized household id/name and restricted move when applicable.
Without that scope it returns credential metadata only, without household or
move identifiers or content. This endpoint does not return the raw key or
secret hash. Paused, revoked and expired keys can still inspect this credential metadata; domain calls remain refused.

## Queue handoffs

The canonical Queue is the durable handoff between a person and their chosen
AI. It is not the inventory task list, the internal AI job monitor, or the
record-level AI proposals. It uses three lifecycle states plus an independent input flag and archive:

| State | Contract |
| --- | --- |
| **Needs your input (flag)** | `needsInput`, `needsInputAt`, `needsInputBy` and `requiredAction` record the exact question; setting or clearing it does not change the state. Legacy `needsYou` storage reads as Waiting on AI with this flag. |
| **AI working** (`working`) | An attributable actor holds an expiring lease and the current bounded next step is visible. |
| **Waiting on AI** (`waitingForAi`) | The handoff is accepted but no work is running. `waitingReason` distinguishes unknown connection truth, ready work, a proven AI connection requirement, or a scheduled retry. |
| **Answered** (`done`) | A readable result or durable result reference is recorded; canceled and expired handoffs use `terminalReason` without inventing extra states. |

Queue reads require `queue/read`; commands require `queue/write`. Those scopes
do not grant permission to change inventory, plans, members, exports, or any
outside service. The key must independently carry the domain scopes needed for
the work it performs. Every command requires the current `expectedVersion` and
an `Idempotency-Key`, is restricted to the key creator's own or explicitly
delegated Queue, and appends both Queue activity and an audit event.

```text
GET  /api/v1/moves/{moveId}/queue
GET  /api/v1/moves/{moveId}/queue/{queueItemId}
POST /api/v1/moves/{moveId}/queue/{queueItemId}/claim
POST /api/v1/moves/{moveId}/queue/{queueItemId}/release
POST /api/v1/moves/{moveId}/queue/{queueItemId}/needs-you
POST /api/v1/moves/{moveId}/queue/{queueItemId}/complete
POST /api/v1/moves/{moveId}/queue/{queueItemId}/failure
```

List accepts `state`, `ownerUserId`, `limit` (maximum 100), and the returned
opaque `cursor`. API-key reads default to the key creator's own
Queue so authorization filtering cannot create incomplete pages; the response
lists `runnableOwnerIds` and an explicitly delegated owner can be selected.
A human manager's in-product recovery authority is never inherited by an API
key or OAuth agent. Claim requires `nextStep`; release requires a
reason; raising Needs your input requires `requiredAction`; completion requires
`resultSummary` or at least one `{type,id,label?}` result reference. Failure
requires a stable code, readable message, and `retryable`; retryable work
returns to Waiting for your AI until its attempt budget is exhausted, then
stays waiting with the Needs your input flag. Claims expire after 15 minutes and the bounded maintenance
sweep records their release rather than leaving invisible stuck work.

Queue directives can be added by the person or their AI. AI adds require explicit `addedBy: ai_on_request | ai_suggestion`; unaccepted AI suggestions remain private and cannot be worked on. Queue text never grants additional access. The existing capture pipeline keeps
its `queued|claimed|processed|needsInput|resolved|discarded` storage vocabulary
and is exposed through a non-destructive adapter; no production backfill is
required for correctness.

## Household Members

Use household members for spouses, family, or trusted collaborators who should
sign in and work on the same household/move. This is different from move
people/contact records, which are mover/helper/office/contact rows inside a
move and do not grant login access.

List current household members:

```bash
curl https://movingmanifest.com/api/v1/households/HOUSEHOLD_ID/members \
  -H "Authorization: Bearer mmk_replace_with_a_members_manage_key"
```

Invitations are website-only. POST /households/{id}/members is refused for
all API keys. The person invites people on the signed-in website.

List moves:

```bash
curl https://movingmanifest.com/api/v1/moves \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

Create a move with a household-scoped key:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: create-move-001" \
  -d '{
    "title": "PCS Utah to Virginia",
    "type": "pcs",
    "origin": "Utah",
    "destination": "Virginia",
    "pcsShipmentType": "mixed"
  }'
```

Move creation requires `moves/write` and a household-scoped key. Keys already
restricted to one move cannot create additional moves. New moves receive default
documentation profile types and planning defaults just like app-created moves.

Set up a move from an AI-agent conversation:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/setup \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: setup-nashua-tucson-001" \
  -d '{
    "title": "Nashua NH to Tucson AZ Move",
    "updateExisting": true,
    "origin": "House in Nashua, New Hampshire",
    "destination": "House in Tucson, Arizona",
    "originRooms": ["Garage", "Barn", "Kitchen", "Living room"],
    "transportResources": [
      { "presetKey": "pickupTruck", "name": "Ram truck" },
      {
        "type": "trailer",
        "name": "Trailer behind Toyota Tundra",
        "zones": [{ "name": "Front" }, { "name": "Middle" }, { "name": "Rear" }]
      }
    ],
    "items": [
      {
        "externalSource": "agent:photo-walkthrough",
        "externalId": "photo-1-table-set",
        "name": "Dark wood dining table set with 4 chairs",
        "room": "Living room",
        "category": "Furniture",
        "dimensionsConfidence": "estimated",
        "weightConfidence": "estimated",
        "measurementProvenance": {
          "dimensions": {
            "sourceType": "photoEstimate",
            "confidence": "estimated",
            "label": "Photo 1",
            "notes": "Approximate from uploaded image; confirm with tape measure.",
            "recordedByLabel": "Codex"
          },
          "weight": {
            "sourceType": "aiEstimate",
            "confidence": "estimated",
            "label": "Photo 1 weight estimate",
            "notes": "Range estimated from visible furniture type.",
            "recordedByLabel": "Codex"
          }
        },
        "needsReview": true,
        "reviewFlags": ["measurements estimated from photo"]
      }
    ]
  }'
```

`POST /moves/setup` is for first-pass AI setup. It can create a move, match an
existing non-archived move by exact title when `updateExisting` is not `false`,
append origin/destination room lists into move notes, upsert transport
resources/zones by name, and batch upsert starter inventory. It requires
`moves/read`, `moves/write`, `inventory/write`, and a household-scoped key
because it may choose or create a move. Move-restricted keys should use the
narrow per-move endpoints after setup.

Items can carry structured `measurementProvenance` for dimensions, weight, and
volume. Each entry records `sourceType`, `confidence`, `recordedAt`,
`recordedByLabel`, optional notes, and whether the value still needs
verification. API writes default missing `recordedAt` to the request time. This
lets future agents distinguish photo estimates from manual measurements,
manufacturer specs, mover confirmations, or product research.

When an API key writes measurement provenance, Assist With Moving also stores the
specific `recordedByApiKeyId` and defaults `recordedByLabel` to the API key name
plus safe token preview. General API writes are also audited with
`actorApiKeyId`, so non-measurement item changes can be traced to the API key
that made them.

Get one move:

```bash
curl https://movingmanifest.com/api/v1/moves/MOVE_ID \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

Update a move:

```bash
curl -X PATCH https://movingmanifest.com/api/v1/moves/MOVE_ID \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "PCS Utah to Virginia",
    "status": "active",
    "origin": "Utah",
    "destination": "Virginia",
    "dateStart": "2026-08-01",
    "dateEnd": "2026-08-12",
    "distanceMiles": 2050,
    "travelMinutes": 1920,
    "notes": "Pack the garage first.",
    "documentationProfileTypes": ["insuranceClaim"],
    "moveLevelWeightAllowanceLb": 9000
  }'
```

`PATCH /moves/:moveId` accepts `title`, `status`, `origin`, `destination`,
`dateStart`, `dateEnd`, `distanceMiles`, `travelMinutes`, `notes`,
`documentationProfileTypes`, and `moveLevelWeightAllowanceLb`. `status` can be
`planning`, `active`, or `completed`; `archived` is blocked here and must go
through the app archive flow so archive bookkeeping is preserved.
`distanceMiles`, `travelMinutes`, `notes`, and `moveLevelWeightAllowanceLb`
accept `null` to clear the stored value.

Get one compact move summary:

```bash
curl https://movingmanifest.com/api/v1/moves/MOVE_ID/summary \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

The summary response includes the move, resources, zones, people/contacts,
items, boxes, assignments, photo metadata, planning suggestions, documentation
profiles, export jobs, share-link metadata, counts, and a `generatedAt`
timestamp. It omits storage keys and original photo URLs.

Get structured unanswered questions for one move:

```bash
curl https://movingmanifest.com/api/v1/moves/MOVE_ID/questions \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

The questions response includes the move id/title/type, all prompt definitions,
the top open prompts, severity counts, category counts, and `generatedAt`. It is
the same question-readiness logic used by the app UI for setup, PCS, resources,
inventory, evidence, load planning, and documentation packet prompts.

Get the crew-safe Move Day checklist:

```bash
curl "https://movingmanifest.com/api/v1/moves/MOVE_ID/move-day?filter=ready&limit=50" \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

The Move Day response includes move identity, filter metadata, progress counts,
paginated checklist rows, and `generatedAt`. Checklist rows include box code,
label, source/destination rooms, status, item count, load resource/zone names,
assignment warnings/hard blocks, lock state, and Move Day exception notes. It is
intentionally crew-safe: values, serial numbers, private notes, and photo details
are not returned. Supported filters are `all`, `ready`, `staged`, `loaded`, and
`exceptions`; pass `query` or `search` to narrow by box code, label, room,
destination, status, resource, or zone.

List move people and contacts:

```bash
curl "https://movingmanifest.com/api/v1/moves/MOVE_ID/people?limit=50" \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

Create a move contact:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/people \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: create-move-contact-001" \
  -d '{
    "name": "Transportation Office",
    "role": "contact",
    "email": "office@example.test",
    "notes": "PCS counseling contact"
  }'
```

Move people require `moves/read` for list/read and `moves/write` for
create/update/archive. Roles are `owner`, `householdMember`, `helper`, `mover`,
and `contact`. Use contacts for PCS transportation offices, moving company
coordinators, employer relocation contacts, insurance adjusters, storage
facilities, donation/sale pickup contacts, and household helpers.

Update or archive a move contact:

```bash
curl -X PATCH https://movingmanifest.com/api/v1/moves/MOVE_ID/people/PERSON_ID \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: update-move-contact-001" \
  -d '{ "phone": "555-0100" }'

curl -X DELETE https://movingmanifest.com/api/v1/moves/MOVE_ID/people/PERSON_ID \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Idempotency-Key: archive-move-contact-001"
```

Archive is soft: the contact is hidden from normal list results but retained for
history and audit. Add `includeArchived=true` to list/read archived contacts.

List items:

```bash
curl "https://movingmanifest.com/api/v1/moves/MOVE_ID/items?limit=25&status=active" \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

Create an item:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/items \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: create-item-001" \
  -d '{
    "name": "Desk lamp",
    "room": "Office",
    "category": "Lighting",
    "quantity": 1,
    "condition": "good"
  }'
```

Fast item capture guidance:

- The API is meant to make photo-plus-short-note workflows faster than manual
  form entry. Do not ask the user for every missing field before creating a
  normal draft item.
- `name` is the minimum useful item field. Add `room`, `category`,
  `disposition`, `condition`, and destination/current space IDs when they are
  obvious from move context, the photo, or the user's short note.
- Default `quantity` to `1` when the user gives no count. If the photo clearly
  shows a set or multiple countable objects, use that count and summarize the
  assumption back to the user.
- Missing dimensions, weight, condition, value, or disposition should not block
  item creation. Leave fields blank when unknown, or store estimates with
  confidence/provenance when useful.
- Use `needsReview` and `reviewFlags` for fields that genuinely need attention,
  then summarize assumptions after the write so the user can correct them
  naturally.
- Before larger imports or repeated photo walks, read the move's agent context
  and nearby existing inventory to avoid duplicates. Use stable
  `externalSource` and `externalId` values when the same upstream row, photo, or
  agent session may be processed again.
- For bulk batches, use this sequence: read agent context, prepare rows, run
  `dryRun: true`, explain notable assumptions or row failures, write with a new
  idempotency key, then read the affected records back.

Batch create/update items:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/items/batch-upsert \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: item-import-batch-001" \
  -d '{
    "dryRun": true,
    "items": [
      {
        "externalSource": "spreadsheet:garage-walkthrough",
        "externalId": "row-42",
        "name": "Desk lamp",
        "room": "Office",
        "quantity": 1
      },
      { "itemId": "ITEM_ID", "status": "packed", "needsReview": false }
    ]
  }'
```

Rows with `itemId` update existing items. Rows without `itemId` create new
items and require `name`, unless they include a matching `externalSource` and
`externalId` pair already known for the same move. In that case, the row updates
the existing item and returns `matchedBy: "externalKey"`. Batches are limited to
100 rows and return per-row results with `succeeded`, `failed`, and `results`
fields. Use `dryRun: true` to validate a batch without writing, then retry with
the same rows and a new idempotency key when ready to commit. If any row fails
validation, the response uses HTTP `207` and includes the failed row details.

External source keys are optional but useful for importer and agent
reconciliation. `externalSource` should name the upstream system or import
stream, while `externalId` should identify the upstream row or object. The pair
is scoped to one Assist With Moving move. Direct item create/update requests may also
set or clear the pair; providing only one side is rejected.

Item payloads may include `dimensionsIn` and `dimensionsConfidence`. Confidence
uses the same values as weight/volume confidence: `none`, `low`, `medium`,
`high`, `manual`, or `actual`; API and MCP clients may send `estimated` as a
friendly alias for estimated photo or conversation values when the client does
not want to choose a more specific confidence. Photos are not automatically
`low` confidence: a clear photo of a common object may be `medium`, while
manual measurements, product research, manufacturer specs, or mover-confirmed
values may be `high`, `manual`, or `actual`. Legacy rows with dimensions but no
stored `dimensionsConfidence` are read as `medium` so Layout Studio and API
clients treat them as estimated measurements rather than unknown measurements.

For measurement provenance, `sourceType` supports `unknown`, `photoEstimate`,
`conversationEstimate`, `aiEstimate`, `manualEstimate`, `manualMeasurement`,
`productResearch`, `manufacturerSpec`, `moverEstimate`, `moverConfirmed`,
`import`, and `api`.

Planned items represent desired future purchases or furniture ideas for the
destination home. They can be referenced by Layout Studio placements, but they
do not count as owned inventory, box contents, weight, volume, or Move Day load
until converted to an item.

```bash
curl "https://movingmanifest.com/api/v1/moves/MOVE_ID/planned-items?limit=25" \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"

curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/planned-items \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: create-planned-item-001" \
  -d '{
    "name": "Future sectional",
    "category": "Living room",
    "dimensionsIn": { "lengthIn": 120, "widthIn": 40 },
    "dimensionsConfidence": "medium",
    "estimatedPriceCents": 180000,
    "status": "idea"
  }'
```

Planned item statuses are `idea`, `decided`, `purchased`, and `dropped`.
PATCH `/moves/:moveId/planned-items/:plannedItemId` updates selected fields.
POST `/moves/:moveId/planned-items/:plannedItemId/convert` creates an owned item,
marks the planned item `purchased`, and re-points any Layout Studio placements
from `plannedItemId` to the new `itemId`. DELETE archives the planned item.

Update an item through the top-level alias:

```bash
curl -X PATCH https://movingmanifest.com/api/v1/items/ITEM_ID \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: update-item-001" \
	  -d '{ "moveId": "MOVE_ID", "status": "packed", "room": "Office" }'
```

Convert a mistakenly captured container item into a box:

```bash
curl -X POST "https://movingmanifest.com/api/v1/items/ITEM_ID/convert-to-box?moveId=MOVE_ID" \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: convert-item-to-box-001" \
  -d '{ "containerType": "plasticTote" }'
```

`containerType` must be one of `carton`, `plasticTote`, `bin`, `wardrobe`,
`dishPack`, `crate`, or `other`. Conversion is audited as an agent action when it
comes through REST/MCP, preserving the distinction from manual app conversion.

Soft-delete an item:

```bash
curl -X DELETE "https://movingmanifest.com/api/v1/items/ITEM_ID?moveId=MOVE_ID" \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Idempotency-Key: delete-item-001"
```

Top-level item aliases require `inventory/write` for `PATCH`, `POST
/convert-to-box`, and `DELETE`, and `inventory/read` for `GET`. Delete/archive is
a soft delete: the record is hidden from normal inventory reads and the write is
audited.

Create a box:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/boxes \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: create-box-office-001" \
  -d '{ "code": "OFFICE-1", "label": "Office books", "room": "Office" }'
```

For API-key MCP agents, prefer `save_box_intake` when the user wants to add or update a
box with dimensions, weight, photos, a description of what is inside, or
existing item IDs. It composes box create/update, photo upload, item batch
upsert, and item-to-box linking behind one workflow call. Use `dryRun: true`
first for confirmation, and pass a stable `idempotencyKey` whenever creating a
new box so retries do not create duplicates. Updating an existing box requires
`box.boxId`; code-only box upsert remains a lower-level movable-unit workflow.

Update a box through the top-level alias:

```bash
curl -X PATCH https://movingmanifest.com/api/v1/boxes/BOX_ID \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: update-box-001" \
  -d '{ "moveId": "MOVE_ID", "status": "sealed", "actualWeightLb": 42 }'
```

Assign an item to a box:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/assignments \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: assign-item-001" \
  -d '{ "boxId": "BOX_ID", "itemId": "ITEM_ID", "quantity": 1 }'
```

The equivalent top-level box contents alias is:

```bash
curl -X POST https://movingmanifest.com/api/v1/boxes/BOX_ID/items \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: assign-box-item-001" \
  -d '{ "moveId": "MOVE_ID", "itemId": "ITEM_ID", "quantity": 1, "notes": "Top tray" }'
```

Remove an item from a box without deleting the inventory item:

```bash
curl -X DELETE "https://movingmanifest.com/api/v1/boxes/BOX_ID/items/ITEM_ID?moveId=MOVE_ID" \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Idempotency-Key: remove-box-item-001"
```

Box content writes require `inventory/write`. `POST /boxes/{boxId}/items`
upserts the item-to-box assignment for that move. `DELETE
/boxes/{boxId}/items/{itemId}` removes only the box assignment; it does not
delete the item.

Suggest box-to-resource assignments:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/assignments/suggest \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -d '{ "limit": 25 }'
```

The suggestion endpoint requires `moves/read` and `inventory/read`. It does not
write changes. It skips locked and already assigned boxes, avoids hard-blocked
targets, and returns deterministic suggestions using the same load planner
validation rules as the app.

Apply reviewed box-to-resource assignments:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/assignments/apply \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: apply-load-plan-001" \
  -d '{
    "dryRun": true,
    "assignments": [
      {
        "boxId": "BOX_ID",
        "assignedResourceId": "RESOURCE_ID",
        "assignedZoneId": "ZONE_ID",
        "overrideReason": "Reviewed validation warnings."
      }
    ]
  }'
```

The apply endpoint requires `inventory/write`. It accepts only explicit
box/resource/zone assignments, not broad instructions. Use `dryRun: true` first
to validate locked boxes, hard blocks, zone ownership, and warning override
requirements without writing. If any row fails validation, the response uses
HTTP `207` and includes row-level details.

Create deterministic planning suggestions in the app review queue:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/planning-suggestions/generate \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: generate-planning-suggestions-001" \
  -d '{}'
```

Planning suggestion generation requires `inventory/write`. It creates an
audited `aiJobs` record plus pending estimate and load-assignment suggestions.
It does not apply the suggestions to trusted item or box records.

List pending planning suggestions:

```bash
curl "https://movingmanifest.com/api/v1/moves/MOVE_ID/planning-suggestions?status=pending&limit=50" \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

Listing requires `inventory/read`. `GET /moves/{moveId}/summary` also includes
recent planning suggestion metadata so agents can see review work in the move
overview.

Approve reviewed planning suggestions:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/planning-suggestions/approve \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: approve-planning-suggestions-001" \
  -d '{
    "approvals": [
      {
        "suggestionId": "SUGGESTION_ID",
        "estimateDraft": {
          "estimatedWeightLb": 42,
          "weightConfidence": "manual"
        }
      }
    ]
  }'
```

Approval requires `inventory/write`. Callers must approve exact suggestion IDs.
If `estimateDraft` or `assignmentOverrideReason` is supplied, the suggestion is
marked `edited`; otherwise it is marked `approved`. Assignment target changes
should use the assignment dry-run/apply endpoint rather than changing reviewed
suggestion targets directly.

Reject planning suggestions:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/planning-suggestions/reject \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: reject-planning-suggestions-001" \
  -d '{ "suggestionIds": ["SUGGESTION_ID"] }'
```

Rejecting requires `inventory/write` and marks only pending suggestions as
rejected. API-key actions are audited as API-key actions.

List AI job summaries:

```bash
curl "https://movingmanifest.com/api/v1/moves/MOVE_ID/ai-jobs?status=succeeded&limit=50" \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

Generate pending text-intake suggestions from source text:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/ai-text-suggestions/generate \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: generate-ai-text-suggestions-001" \
  -d '{
    "sourceText": "Garage: two bikes, red toolbox, camping tent\nBox GAR-001: helmet, gloves, tire pump"
  }'
```

Generation requires `inventory/write`. It creates an audited `aiJobs` record and
pending text-intake suggestions. It does not create trusted items, boxes, or
assignments until exact pending suggestion IDs are approved.

Check AI provider readiness:

```bash
curl https://movingmanifest.com/api/v1/moves/MOVE_ID/ai-jobs/provider-status \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

The provider-status response includes the default provider/model, whether
OpenAI is configured, OpenAI's default model, and `generatedAt`. It never
returns provider API keys or raw environment variables.

List text-intake suggestions:

```bash
curl "https://movingmanifest.com/api/v1/moves/MOVE_ID/ai-text-suggestions?status=pending&limit=50" \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

Generate pending photo-intake suggestions for already-uploaded photos:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/ai-photo-suggestions/generate \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: generate-ai-photo-suggestions-001" \
  -d '{ "photoIds": ["PHOTO_ID"] }'
```

Photo generation requires `inventory/write`. The photo must belong to the same
move, be unarchived, have an AI-usable derivative, and pass photo privacy/size
checks. Existing pending suggestions for a photo are reused rather than
duplicated.

List photo-intake suggestions:

```bash
curl "https://movingmanifest.com/api/v1/moves/MOVE_ID/ai-photo-suggestions?status=pending&limit=50" \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

These AI visibility endpoints require `inventory/read` and return job/suggestion
status, review fields, drafts, summaries, token/cost summaries, and timestamps,
but not raw provider input/output refs.

Dry-run exact text-intake approvals:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/ai-text-suggestions/approve \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: approve-ai-text-suggestions-dry-run-001" \
  -d '{
    "dryRun": true,
    "approvals": [
      {
        "suggestionId": "SUGGESTION_ID",
        "itemDraft": {
          "name": "Coffee mugs",
          "room": "Kitchen",
          "disposition": "mover",
          "quantity": 8,
          "suggestedBoxLabel": "Kitchen fragile"
        }
      }
    ]
  }'
```

Approve reviewed text-intake suggestions:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/ai-text-suggestions/approve \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: approve-ai-text-suggestions-001" \
  -d '{ "approvals": [{ "suggestionId": "SUGGESTION_ID" }] }'
```

Reject text-intake suggestions:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/ai-text-suggestions/reject \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: reject-ai-text-suggestions-001" \
  -d '{ "suggestionIds": ["SUGGESTION_ID"] }'
```

Approve or reject photo-intake suggestions with the equivalent endpoints:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/ai-photo-suggestions/approve \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: approve-ai-photo-suggestions-001" \
  -d '{ "dryRun": true, "approvals": [{ "suggestionId": "SUGGESTION_ID" }] }'

curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/ai-photo-suggestions/reject \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: reject-ai-photo-suggestions-001" \
  -d '{ "suggestionIds": ["SUGGESTION_ID"] }'
```

Approving and rejecting text/photo intake suggestions requires
`inventory/write`. Callers must pass exact pending suggestion IDs. Approval
supports `dryRun: true`, which validates access and pending status and reports
planned creates without writing. Non-dry-run text approvals may create trusted
items, boxes, and item-to-box assignments. Non-dry-run photo approvals may
create trusted items/boxes and mark the source photo verified. All API-key review
actions are audited as API-key actions.

Attach or update photo evidence metadata after upload finalization:

```bash
curl -X POST https://movingmanifest.com/api/v1/photos/PHOTO_ID/attach \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: attach-photo-001" \
  -d '{
    "moveId": "MOVE_ID",
    "itemId": "ITEM_ID",
    "boxId": "BOX_ID",
    "photoType": "condition",
    "privacyLevel": "reportVisible",
    "caption": "Pre-move condition photo"
  }'
```

Photo attach requires `photos/write`. It can set or clear `itemId`, `boxId`,
`room`, `claimId`, `documentationProfileTypes`, `caption`, `photoType`,
`privacyLevel`, `visibilityScope`, `source`, `exifHandlingStatus`, `confidence`,
`notes`, `verificationStatus`, `aiProcessed`, and `capturedAt`. It cannot change
storage object keys, file size, MIME type, or original download access.

Create a transport resource from a preset:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/resources \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: create-resource-001" \
  -d '{ "presetKey": "militaryMovers", "name": "HHG shipment" }'
```

Preset keys include `boxTruck`, `pickupTruck`, `trailer7x16`,
`personalVehicle`, `professionalMovers`, `militaryMovers`, `storageUnit`,
`sell`, `donate`, `dump`, `freeGiveaway`, and `unknown`. Preset creation also
creates the preset's default zones.

Create a custom transport resource:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/resources \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: create-resource-002" \
  -d '{
    "type": "storage",
    "name": "10x20 storage unit",
    "capacity": { "maxVolumeCuFt": 1600 },
    "rules": ["keep aisle clear", "front zone is access soon"]
  }'
```

Mark a transport resource capacity as estimated or confirmed:

```bash
curl -X PATCH https://movingmanifest.com/api/v1/moves/MOVE_ID/resources/RESOURCE_ID \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: confirm-resource-capacity-001" \
  -d '{
    "capacityReviewStatus": "confirmed",
    "capacityNotes": "Confirmed from rental agreement."
  }'
```

Create a resource zone:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/zones \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: create-zone-001" \
  -d '{
    "resourceId": "RESOURCE_ID",
    "name": "Door area",
    "preferredTags": ["access soon", "first night"]
  }'
```

Resource and zone writes require `moves/write`. They are auditable and support
idempotency like other non-GET API requests. Destructive archive/delete endpoints
are intentionally not part of the public API yet.

Transport resource responses include `capacityReviewStatus`, `capacityNotes`,
`capacityReviewedAt`, and `capacityReviewedByUserId` so browser, REST, and MCP
clients can share the same "actual vs. guessed capacity" state.

Get a capacity report:

```bash
curl https://movingmanifest.com/api/v1/moves/MOVE_ID/capacity-report \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

The capacity report requires `moves/read` and `inventory/read`. It returns
move-level weight/volume estimates, allowance percentage, missing-estimate
counts, per-box estimates and warnings, resource capacity usage, and zone usage.

## Floor Plans

Layout Studio plans are structured documents, not drawings. A plan has levels,
entities, placements, an op journal, and pending proposals. Geometry is stored
in inches. Rooms, walls, openings, features, zones, annotations, and placements
have stable short IDs such as `W12`, `R3`, and `P7`; always read those IDs from
the plan before editing. The full plan document also returns `shortIdCounters`,
which lets an agent predict IDs inside a brand-new batch when it is creating
dependent entities. Prefer proposals over direct apply unless the user has
explicitly asked for immediate mutation.

Plan endpoint scopes:

| Endpoint | Scope | Purpose |
| --- | --- | --- |
| `GET /plans?moveId=MOVE_ID` | `plans/read` | List plans and level summaries. |
| `GET /plans/PLAN_ID` | `plans/read` | Read the full plan document for editing. |
| `GET /plans/PLAN_ID/summary` | `plans/read` | Read a plain-text plan summary. |
| `GET /plans/PLAN_ID/proposals` | `plans/read` | List pending proposals; add `?includeReviewed=true` for proposal history. |
| `GET /plans/PLAN_ID/snapshot.svg` | `plans/read` | Render a no-underlay SVG snapshot. |
| `POST /plans/PLAN_ID/ops` | `plans/write` | Apply ops directly. |
| `POST /plans/PLAN_ID/proposals` | `plans/write` | Create a pending proposal for review. |

### Op Catalog

Every write is an array of ops. The same language is used by mouse edits,
REST, and MCP.

| Op type | Required fields | Common errors |
| --- | --- | --- |
| `createLevel` | `level.name`, `level.levelType`, `level.sortOrder` | Missing name or invalid level type. |
| `updateLevel` | `levelId`, `patch` | Unknown or archived level. |
| `deleteLevel` | `levelId` | Locked or missing child records can block deletion. |
| `setLevelUnderlay` | `levelId`, optional `underlay` | Underlay photo not on the move. |
| `createEntity` | `entity.levelId`, `entity.entityType`, matching geometry object | Missing geometry for the type. |
| `updateEntity` | `entityId`, `patch` | Locked entity or invalid geometry. |
| `renameEntity` | `entityId`, optional `name` | Locked entity. |
| `deleteEntity` | `entityId` | Locked entity. |
| `createPlacement` | exactly one source plus `levelId`, `x`, `y`, `rotationDeg` | Missing source or multiple sources. |
| `movePlacement` | `placementId`, `x`, `y`, `rotationDeg` | Locked placement. |
| `updatePlacement` | `placementId`, `patch` | Locked placement, invalid footprint, or source patch without exactly one source. |
| `setContainment` | `placementId`, optional `parentPlacementId`, optional `containmentMode` | Cycles, missing parent, or locked placement. |
| `deletePlacement` | `placementId` | Locked placement or locked contained children. |
| `updatePlanSettings` | `patch` | Non-positive defaults or grid values. |

Example entity op:

```json
{
  "type": "createEntity",
  "entity": {
    "levelId": "LEVEL_MAIN",
    "entityType": "room",
    "name": "Kitchen",
    "room": {
      "points": [
        { "x": 0, "y": 0 },
        { "x": 144, "y": 0 },
        { "x": 144, "y": 168 },
        { "x": 0, "y": 168 }
      ]
    }
  }
}
```

Example placement op:

```json
{
  "type": "createPlacement",
  "placement": {
    "levelId": "LEVEL_MAIN",
    "itemId": "ITEM_SOFA",
    "x": 72,
    "y": 84,
    "rotationDeg": 0
  }
}
```

Use `updatePlacement` for color, lock, z-order, footprint override, or source
changes. A source-change patch must contain exactly one new source:
`itemId`, `boxId`, `plannedItemId`, or `templateKey`. The op layer clears the
previous source fields and journals the inverse. When linking a template
placement to an owned item, include `footprintOverrideIn` to preserve the visual
footprint, then update the inventory item dimensions if the user accepts that
backfill.

### Recipe: Build From Text

User request: "Kitchen is 12x14, dining is 12x14 east of it, with an opening
between them."

1. Call `plan_get`.
2. Use the returned main `levelId`.
3. If the plan is empty and `shortIdCounters.nextWall` is `1`, this single
proposal can create the rooms, walls, and opening. If the plan already has
walls, do not assume `W*`; use the wall short IDs from `plan_get`.

```json
{
  "batchId": "agent_text_kitchen_dining_001",
  "agentLabel": "Claude - text layout",
  "reasoning": "Create adjacent 12x14 kitchen and dining rooms with a 48 inch passage on the shared wall.",
  "ops": [
    {
      "type": "createEntity",
      "entity": {
        "levelId": "LEVEL_MAIN",
        "entityType": "room",
        "name": "Kitchen",
        "room": {
          "points": [
            { "x": 0, "y": 0 },
            { "x": 144, "y": 0 },
            { "x": 144, "y": 168 },
            { "x": 0, "y": 168 }
          ]
        }
      }
    },
    {
      "type": "createEntity",
      "entity": {
        "levelId": "LEVEL_MAIN",
        "entityType": "room",
        "name": "Dining",
        "room": {
          "points": [
            { "x": 144, "y": 0 },
            { "x": 288, "y": 0 },
            { "x": 288, "y": 168 },
            { "x": 144, "y": 168 }
          ]
        }
      }
    },
    {
      "type": "createEntity",
      "entity": {
        "levelId": "LEVEL_MAIN",
        "entityType": "wall",
        "wall": {
          "x1": 144,
          "y1": 0,
          "x2": 144,
          "y2": 168,
          "thicknessIn": 4.5,
          "heightIn": 96
        }
      }
    },
    {
      "type": "createEntity",
      "entity": {
        "levelId": "LEVEL_MAIN",
        "entityType": "opening",
        "name": "Kitchen to dining passage",
        "opening": {
          "wallShortId": "W1",
          "offsetAlongWallIn": 60,
          "widthIn": 48,
          "kind": "passage",
          "swing": "none"
        }
      }
    }
  ]
}
```

Send this with `plan_propose_ops`, not `plan_apply_ops`, unless the user has
asked for direct application. After applying or proposing, fetch
`plan_snapshot` and inspect the SVG for obvious geometry mistakes.

### Recipe: Build From Blueprint Photos

Blueprint intake is completed in a later issue, but the intended agent flow is:

1. Claim or inspect the capture-queue entry for blueprint photos.
2. Download the photos through the media/capture tooling.
3. Call `plan_get` to read levels, existing rooms, and counters.
4. Use `plan_propose_ops` with `reasoning` that explains scale assumptions,
   room labels, and uncertain walls.
5. Call `plan_snapshot` for the target level and inspect the SVG. Vision-capable
   agents should compare the snapshot with the blueprint photo.
6. Refine with another proposal instead of silently overwriting the first batch.

### Recipe: Edit Conversationally

User request: "The kitchen's south wall, W12, needs the door moved."

1. Call `plan_get`.
2. Confirm `W12` exists and find the door/opening whose `opening.wallShortId`
   is `W12`.
3. Propose the exact `updateEntity` patch.

```json
{
  "batchId": "agent_move_kitchen_door_001",
  "agentLabel": "Claude - conversational edit",
  "reasoning": "Move the existing kitchen south-wall door farther east while preserving its width and swing.",
  "ops": [
    {
      "type": "updateEntity",
      "entityId": "OPENING_ENTITY_ID",
      "patch": {
        "opening": {
          "wallShortId": "W12",
          "offsetAlongWallIn": 84,
          "widthIn": 36,
          "kind": "door",
          "swing": "right"
        }
      }
    }
  ]
}
```

### Agent Etiquette

- Always call `plan_get` before writing.
- Never assume existing short IDs; read them from the plan.
- Batch related ops under one `batchId`.
- Prefer `plan_propose_ops` and include clear human-readable `reasoning`.
- Use `plan_apply_ops` only for user-approved immediate writes.
- Re-fetch the plan and inspect `plan_snapshot` after substantial changes.
- Do not include blueprint underlay images in generated SVG snapshots; snapshots
  are geometry feedback only.

## Evidence Media

Evidence media accepts image, PDF, audio, and video originals. Connected clients get first-party upload and display links.

### OAuth photo intake and read-back

On the canonical `/mcp` endpoint, call `moving_attach_photos` with `moveId`,
a stable `operationId`, and either `file` or `files` from a client that
supports `_meta["openai/fileParams"]`. Set `attachTo.itemId`, `boxId`,
`spaceId`, `transportResourceId` or `transportZoneId` to file the batch.
For a user-approved direct public HTTPS image use `mode: "fetch_url"` and
`url`. Send `sha256` if known, or per-file SHA-256 for a chat batch. Moving
checks the raw bytes, deduplicates matching originals on the same owner, move
and target, and returns an independent result for each lane. The legacy
`/mcp/connect` endpoint exposes the same pull inputs on `moving_add_images`
and still accepts its `images` array for base64 or public HTTPS images with
per-photo targets.

A local chat path or expired attachment returns
`CHAT_ATTACHMENT_BYTES_UNAVAILABLE` and the move's signed-in Photos page.
Ask the person to open it on their device, select the original and attach it to
the requested record. Report an upload as complete only after the reply
includes a successful `readBack` receipt.

Use `moving_begin_media_upload` or `moving_begin_media_upload_batch` for a
client that can PUT the original bytes. Each file can declare a target. The
relay accepts an absent Content-Type, application/octet-stream,
application/x-www-form-urlencoded, or the declared MIME type with optional
parameters. It validates exact length, signature and SHA-256. Known sessions
return `size_mismatch` (400), `wrong_type` (415), `bad_hash` (422),
`session_expired` or `session_superseded` (410), or `unavailable` (503).
Unknown capabilities return 404. Keep relay URLs private.

Call `moving_upload_status` with an `uploadSessionId` or `batchId`.
`bytesReceived` tracks relay arrival. `put_received_awaiting_finish` means
the transfer was verified. Call `moving_finish_media_upload` with the session
ID. The target is inferred and any explicit target must match. To abandon work,
call `moving_cancel_upload` or `moving_cancel_batch`. `moving_close_batch`
accepts a batch or single-session reference, retires unfilled slots, and
reports verified transfers awaiting finish. Check the individual receipts before
reporting complete.

`moving_get_evidence_media` and legacy `moving_get_images` accept a
`cursor` and `metadataOnly` for compact photo receipts. Follow `nextCursor`
with the same filter and read `totalCount` for the number of visible matches.
Item, box and room list rows expose a nullable, short-lived `mainThumbUrl`
when the calling connection may view a thumbnail derivative.


### API-key photo intake

For API-key MCP agents, prefer the plain `upload_image` or `upload_photo` alias, or
`upload_evidence_image` when the client already knows that name, for normal
single-image work. The assistant can pass a public HTTPS `sourceUrl`, `dataUrl`,
or `fileBase64`; the maintainer-only local stdio server can additionally use an
approved `filePath`. Assist With Moving stores the original, finalizes evidence
metadata, creates web-ready derivatives server-side, and returns the `photoId`.
Remote API-key MCP rejects `filePath`. Local stdio enables it only for paths
whose resolved real path is inside a directory named in
`ASSISTWITHMOVING_MCP_ALLOWED_FILE_ROOTS`; symlinks, non-regular files, and paths
outside those roots are rejected. The local helper sends approved original
image bytes directly to `POST /photos/upload`; it does not require the agent to
base64-wrap the photo, calculate dimensions, or create display files. Use
`upload_images`, `upload_photos`, or `upload_evidence_images` when the user gives several
ordinary photos from the same room or context. Use `upload_evidence_file` for
audio/video or when a client wants the explicit upload relay.

Quick rule for agents: one user photo should normally mean one
`upload_image`/`upload_photo`/`upload_evidence_image` call in MCP or one
`POST /images/upload` or `POST /photos/upload` call in REST.
Do not ask the user for image dimensions, thumbnail sizes, or derivative files.
The site reads dimensions and creates `thumb`, `card`, `detail`, and `full`
display versions after the original is stored: `thumb` is a 200x200 square
cover thumbnail, `card` fits within 600x600, `detail` fits within 1200x1200,
and `full` fits within 2400x2400. The web versions are WebP and never expose
private storage keys in API responses. MCP image helpers and REST direct upload
responses return `derivativeStatus`, `derivativeVariants`, and an `agentReview`
object with the caption, attachment target, privacy/type choices,
confidence/assumptions, derivative status, and AI-review status. Tell the user
that short summary so they can correct the record without turning upload into a
long interview.
If the user wants the app to review the photo for possible items, boxes, or
duplicate evidence, set `generateAiSuggestions: true`. Upload still succeeds
when AI review queueing fails or the key only has `photos/write`; the response
will include `aiReview.status` and any queueing error.

When the photo is meant to become one new inventory item, API-key MCP agents should use
`add_item_from_photo`. It accepts the item name plus one image source at the top
level, defaults `quantity` to `1` when omitted, leaves missing weight,
dimensions, disposition, and condition blank, attaches the uploaded photo to the
created item, and returns item/photo IDs plus `agentReview`. Use
`create_item_with_images` when the same new item has several photos or the
agent already has an `images` array. REST clients can do the same workflow with
`POST /moves/{moveId}/items` followed by `POST /photos/upload` calls that
include the returned `itemId`.

Quantity should stay lightweight: if the user states a count or the photo
clearly shows several identical units that should be one inventory record, set
`quantity` from that evidence and mention it in the `agentReview` summary. If
the count is not obvious, omit quantity and let the item default to `1` instead
of asking a blocking follow-up question.

For photos that belong to an item that already exists, use the shorter attach
workflow instead of creating another item:

1. Resolve the target item with `get_agent_context` or `get_move_summary`.
   If the user's item name has one obvious match, use that `itemId`. If two
   matches are plausible, ask the user before uploading.
2. Call `upload_photos` or `upload_evidence_images` with shared defaults:
   `moveId`, `itemId`, room, `photoType: "item"`, `privacyLevel: "normal"`,
   `visibilityScope: "moveCollaborators"`, and `continueOnError: true`.
3. Put exactly one user image in each `images[]` entry, using local `filePath`
   when the client has local attachments.
4. Confirm only what matters to the user: the item name, uploaded/failed counts,
   photo IDs, and whether derivatives are ready.

This is the fastest Codex and Claude Code path for requests like "attach these
three photos to the wheelbarrow we already added." Codex agents may need to
start a fresh session after configuring MCP before the Assist With Moving tools are
visible. Claude Desktop and Claude Code use the same MCP tool sequence once the
server appears in their MCP tool list.

For REST API agents, use whichever one-call shape is easiest for the image
source:

```bash
curl -X POST \
  "https://movingmanifest.com/api/v1/images/upload?moveId=MOVE_ID&room=Garage&caption=Garage%20shelf%20before%20packing&photoType=room" \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: image/jpeg" \
  -H "Idempotency-Key: photo-upload-001" \
  --data-binary @garage-shelf.jpg
```

Multipart form upload is also accepted:

```bash
curl -X POST https://movingmanifest.com/api/v1/photos/upload \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Idempotency-Key: photo-upload-002" \
  -F moveId=MOVE_ID \
  -F room=Garage \
  -F caption="Garage shelf before packing" \
  -F photoType=room \
  -F file=@garage-shelf.jpg
```

REST agents that already have an image URL, data URL, or base64 payload can use
JSON:

```bash
curl -X POST https://movingmanifest.com/api/v1/photos/upload \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: photo-upload-003" \
  -d '{
    "moveId": "MOVE_ID",
    "sourceUrl": "https://example.com/garage-shelf.jpg",
    "room": "Garage",
    "caption": "Garage shelf before packing",
    "photoType": "room",
    "privacyLevel": "normal",
    "generateAiSuggestions": true
  }'
```

`POST /images/upload` and `POST /photos/upload` accept JPEG, PNG, WebP, HEIC, HEIF, or PDF as raw bytes,
multipart form data, or JSON with exactly one of `sourceUrl`, `dataUrl`, or
`fileBase64`. The server prepares `thumb`, `card`, `detail`, and `full` WebP renditions after storing the original. For PDFs it uses the first page for the cover and stores extracted text privately. Direct upload
responses include a `derivativeVariants` array describing those prepared web
sizes without storage URLs or object keys. Remote URLs must use public HTTPS
without embedded credentials. Assist With Moving validates every DNS result and
redirect hop, pins the accepted address for the connection, applies a timeout,
and enforces the effective image cap from both headers and streamed bytes, within the direct transport ceiling defined in `shared/media-limits.mjs`. Declared types must match the original file signature. API-key REST/MCP
clients may pass a public `sourceUrl`, `dataUrl`, or `fileBase64`; the
maintainer-only stdio server can also read an approved local `filePath`. The
canonical OAuth catalog reads existing evidence with `get_evidence_media` but
also supports private relay uploads, inline originals, chat attachments and public HTTPS photo pulls under `moving.work.write`.
Set `generateAiSuggestions` when the same upload
should also place
the photo into AI review; that queueing step requires `inventory/write` in
addition to `photos/write`. Use the relay below for larger/custom
upload clients, audio/video evidence, progress bars, or client-created
derivatives.

The lower-level REST flow is still useful for custom clients, browser clients,
and clients that already create web-ready image derivatives. API/MCP clients can
omit image derivatives; Assist With Moving creates the web-ready variants during
finalization after the original is in storage. REST clients do this:

1. Start an upload session and receive a short-lived first-party `uploadUrl`. Each requested derivative has its own URL.
2. If there is no `relay` plan, PUT the exact original bytes with `Content-Length`. For a chunked file, PUT each range to the same URL with `chunk=<index>` appended to the query. The plan's `end` offset is exclusive. Retain the `receipt` from each response, then POST `{"receipts":[...]}` in order to the original URL. Each request carries up to 4 MiB. The same protocol applies to chunked derivative URLs.
3. Finalize the evidence metadata. If the begin response shows `alreadyUploaded`, go straight to finalize.

Start upload with `POST /uploads/init` or `POST /moves/{moveId}/photos/upload-init`. An optional lowercase hex `sha256` binds the original to its exact bytes. Fetch a ready rendition through `GET /moves/{moveId}/photos/{photoId}/display-url`. The returned display URL serves bytes from the product origin and expires within one minute.

```bash
curl -X POST https://movingmanifest.com/api/v1/uploads/init \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: photo-session-001" \
  -d '{
    "moveId": "MOVE_ID",
    "itemId": "ITEM_ID",
    "mimeType": "image/jpeg",
    "sizeBytes": 123456,
    "derivatives": [
      {
        "variant": "card",
        "mimeType": "image/webp",
        "sizeBytes": 32768,
        "width": 960,
        "height": 720
      }
    ]
  }'
```

Omit `derivatives` for HEIC, HEIF, PDF, audio, and video. Supported originals include JPEG,
PNG, WebP, HEIC, HEIF, PDF, MP3, M4A, AAC, WAV, WebM audio, OGG audio, MP4, MOV, and WebM video.
File caps come from the owner’s effective settings, with defaults in `shared/media-limits.mjs`. The independent transport ceilings also live there; `/me` reports the effective policy.

Finalize:

```bash
curl -X POST https://movingmanifest.com/api/v1/photos/finalize \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: photo-finalize-001" \
  -d '{
    "moveId": "MOVE_ID",
    "uploadSessionId": "UPLOAD_SESSION_ID",
    "width": 1600,
    "height": 1200,
    "caption": "Desk lamp before packing",
    "photoType": "condition",
    "privacyLevel": "normal"
  }'
```

The finalize step verifies the uploaded object size and MIME type before it
creates the evidence record. Images require positive `width` and `height`.
Audio can finalize without dimensions; video dimensions may be provided when a
future UI captures them.

For MCP clients, use `upload_photo` first. `upload_evidence_image` is the same
single-image path under the evidence-specific name:

```json
{
  "moveId": "MOVE_ID",
  "filePath": "/Users/scott/Desktop/garage-shelf.jpg",
  "room": "Garage",
  "caption": "Garage shelf before packing",
  "photoType": "room",
  "privacyLevel": "normal",
  "visibilityScope": "moveCollaborators",
  "generateAiSuggestions": true
}
```

For one new item from one photo, use `add_item_from_photo`:

```json
{
  "moveId": "MOVE_ID",
  "name": "Red toolbox",
  "room": "Garage",
  "category": "Tools",
  "filePath": "/Users/scott/Desktop/red-toolbox.jpg",
  "caption": "Red toolbox on garage shelf",
  "photoType": "item",
  "privacyLevel": "normal",
  "confidence": "medium",
  "notes": "Quantity defaults to one because the user did not mention a count.",
  "generateAiSuggestions": true
}
```

For a new item plus several photos, use `create_item_with_images`:

```json
{
  "moveId": "MOVE_ID",
  "name": "Red toolbox",
  "room": "Garage",
  "category": "Tools",
  "images": [
    {
      "filePath": "/Users/scott/Desktop/red-toolbox.jpg",
      "caption": "Red toolbox on garage shelf"
    }
  ],
  "photoDefaults": {
    "photoType": "item",
    "privacyLevel": "normal",
    "confidence": "medium",
    "notes": "Quantity defaults to one because the user did not mention a count.",
    "generateAiSuggestions": true
  }
}
```

For several photos, use `upload_photos` or `upload_evidence_images` with shared
defaults and one entry per image:

```json
{
  "moveId": "MOVE_ID",
  "room": "Garage",
  "photoType": "room",
  "privacyLevel": "normal",
  "images": [
    {
      "filePath": "/Users/scott/Desktop/garage-shelf.jpg",
      "caption": "Garage shelf before packing"
    },
    {
      "filePath": "/Users/scott/Desktop/garage-workbench.jpg",
      "caption": "Garage workbench before packing"
    }
  ]
}
```

For several photos of an existing item, include the resolved `itemId` at the
top level so every image attaches to that item:

```json
{
  "moveId": "MOVE_ID",
  "itemId": "ITEM_ID",
  "room": "Outside yard",
  "photoType": "item",
  "privacyLevel": "normal",
  "visibilityScope": "moveCollaborators",
  "continueOnError": true,
  "images": [
    {
      "filePath": "/Users/scott/Desktop/wheelbarrow-top.jpg",
      "caption": "Top view of orange True Temper wheelbarrow"
    },
    {
      "filePath": "/Users/scott/Desktop/wheelbarrow-side.jpg",
      "caption": "Side view showing True Temper logo"
    }
  ]
}
```

The result includes `photoId`, `uploadSessionId`, source media details, a
derivative status/note, `derivativeVariants`, and `agentReview`, a short
user-facing summary of the caption, attachment target, privacy/type choices,
confidence/assumptions, derivative status, and AI-review status. When
`generateAiSuggestions` is true, it can also include `aiReview.status`,
`aiJobIds`, `suggestionIds`, and queued suggestions. Agents should report the
useful human part from `agentReview` instead of asking the user to fill out a
long photo form.

Use `upload_evidence_file` for non-image media or when the agent has a local
file and should keep the storage PUT in the local process. Use
`start_photo_upload`, the returned upload relay, and
`finalize_photo_upload` only when the client needs to manage the relay
itself, upload audio/video, show upload progress, or supply client-created image
derivatives. Use `attach_photo` afterward only when evidence metadata needs to
be changed or linked differently.

Current derivative behavior: `upload_evidence_file` uploads and finalizes the
original evidence file. For images, Assist With Moving creates `thumb`, `card`,
`detail`, and `full` WebP derivatives server-side and returns derivative status
plus `derivativeVariants` so the agent can tell the user whether display/AI-ready
versions are ready or need review.

## Documentation Profiles, Exports, and Share Links

List documentation profiles:

```bash
curl https://movingmanifest.com/api/v1/moves/MOVE_ID/documentation-profiles \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

Create a documentation profile:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/documentation-profiles \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: profile-001" \
  -d '{
    "type": "pcsMove",
    "name": "PCS transportation office packet",
    "includedFields": ["moveSummary", "pcsFields", "items", "boxes", "photos"],
    "imageRule": "reviewedEvidence",
    "allowedActions": ["view", "download"]
  }'
```

Update a documentation profile:

```bash
curl -X PATCH https://movingmanifest.com/api/v1/moves/MOVE_ID/documentation-profiles/DOCUMENTATION_PROFILE_ID \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: profile-update-001" \
  -d '{
    "filters": { "statuses": ["damaged", "missing"] },
    "allowedActions": ["view", "download", "uploadEvidence"]
  }'
```

Archive a documentation profile:

```bash
curl -X DELETE https://movingmanifest.com/api/v1/moves/MOVE_ID/documentation-profiles/DOCUMENTATION_PROFILE_ID \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Idempotency-Key: profile-archive-001"
```

Create a CSV export:

```bash
curl -X POST https://movingmanifest.com/api/v1/moves/MOVE_ID/exports \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: export-001" \
  -d '{ "type": "inventory" }'
```

Supported `type` values:

- `inventory`
- `boxes`
- `assignments`
- `documentationProfile`

For `documentationProfile`, include `documentationProfileId`.

List exports:

```bash
curl https://movingmanifest.com/api/v1/moves/MOVE_ID/exports \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

Download an unexpired export artifact:

```bash
curl https://movingmanifest.com/api/v1/moves/MOVE_ID/exports/EXPORT_JOB_ID/download \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

Exports are currently generated synchronously as CSV text and expire according
to their `expiresAt` value. Generic inventory exports omit value, serial, and
private note fields. Documentation-profile exports include only fields allowed
by the selected profile.

Printable and public-share CSV downloads prefix text starting with `=`, `+`,
`-`, `@`, tab or carriage return with an apostrophe so spreadsheets treat it
as text. Other CSV readers may show the apostrophe. Numeric columns and stored
API/MCP exports keep their original values.

The in-app Layout Studio export uses the same `exportJobs` history and download
artifact path with `type: "floorPlan"` and `format: "print"`. That artifact is
print-ready HTML with sanitized SVG snapshots and room manifests; it hides
blueprint underlays, values/prices, private notes, and free-text annotations.

List safe share-link metadata:

```bash
curl https://movingmanifest.com/api/v1/moves/MOVE_ID/share-links \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

AI share-link creation is allowed: POST /moves/{id}/share-links checks the
actual outgoing packet. Secrets refuse with a category and field path, never
the secret value. The current publishing power is rechecked beside the visibility
write in the same Convex transaction; stored packet reads participate in its
version/conflict checks. Moving publishes stored packet text and inline plan SVG,
not file-backed text bodies. Opaque body bytes or body-file references refuse
until readable content is available; acknowledgement cannot waive this. Existing
live packet reads also refuse secrets added after publication. JSON-quoted
secrets are detected, and contact matches never cross line boundaries.
Emails, phones and street addresses produce one counted
summary. Supply `acknowledgeContactDetails: { emails: 12, phones: 30, addresses: 8 }`
with counts exactly equal to what was found for the whole batch. It is accepted on the
first call too. The acknowledgement applies to business and personal contact
details alike. Unpublishing needs only an active grant and current move access, even with zero
powers; it never requires exports/create. The AI or person can revoke the link to unpublish, with
attributed history. The HTTP/stdio `create_share_link` and `revoke_share_link`
tools expose this existing publication path; OAuth catalogs remain unchanged.

List recent public-recipient comments for all share links on a move:

```bash
curl https://movingmanifest.com/api/v1/moves/MOVE_ID/share-links/comments \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

List comments for one share link:

```bash
curl https://movingmanifest.com/api/v1/moves/MOVE_ID/share-links/SHARE_LINK_ID/comments \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key"
```

Comment responses include safe share/profile metadata, author label, role,
comment body, and creation time. They never include raw share tokens.

Revoke a share link:

```bash
curl -X DELETE https://movingmanifest.com/api/v1/moves/MOVE_ID/share-links/SHARE_LINK_ID \
  -H "Authorization: Bearer mmk_replace_with_a_scoped_api_key" \
  -H "Idempotency-Key: share-link-revoke-001"
```

## MCP Server

Canonical `moving_get_move_brief` without a move ID includes a compact `siteBrief` matching the public AI guides. Successful canonical tool calls include the full JSON in `content[0].text` and, by default, in `structuredContent`. Clients that only consume text can set `params._meta["movingmanifest.com/textOnly"] = true` on a single tool call to skip the duplicate structured copy.

Hosted assistants reach Assist With Moving through **four deliberately separate
doors — do not confuse their catalogs or credentials**: the canonical OAuth
`/mcp`, the legacy persisted `/mcp/connect`, the API-key-only `/api/mcp`, and the
maintainer-only local stdio server. All four are described below.

`tools/list` publishes names with the `moving_` prefix. Existing unprefixed
names still work in `tools/call`, including the unlisted API-key photo upload
aliases. The examples below use those compatible names. The one exception is
`send_feedback`, the shared Assist With Feedback Kit tool, and `queue_pulse`, the
shared Queue 2.0 kit tool: they keep their family-wide names in `tools/list`, and
`moving_send_feedback` / `moving_queue_pulse` are not aliases
(`shared/moving-mcp-tool-names.mjs`).

Maintainers running live synthetic proof must use
[`docs/operations/mcp-production-acceptance.md`](operations/mcp-production-acceptance.md)
and retain only the labeled non-privileged test identity after cleanup.

- **Canonical stateless OAuth (recommended):**
  `https://movingmanifest.com/mcp` — sign in with your Assist With Moving account,
  no key to copy. It verifies an issuer-signed Clerk OAuth access token and
  creates a fresh MCP server for each request. Production Clerk DCR tokens
  currently omit `aud`; Moving therefore pins issuer, signature, expiry,
  `at+jwt` type, subject, and client id, while rejecting any supplied audience
  that is neither this resource nor that Clerk client. **Use this URL for new
  browser-sign-in clients.** Discovery:
  `/.well-known/oauth-protected-resource/mcp`.
- **Legacy persisted OAuth compatibility:**
  `https://movingmanifest.com/mcp/connect` — preserves 34 Convex-gateway tools for
  already-connected clients, including `describe_connection` and `reduce_connection`. It is not an alias for
  the canonical grant-gated catalog; do not use it for new setup unless
  compatibility is specifically required.
- **API-key door:** `https://movingmanifest.com/api/mcp` — accepts `mmk_` API
  keys ONLY (forwarded to REST as a key). It **cannot** consume an OAuth/JWT
  token, so do not point an OAuth sign-in at it. For local/headless tools, CI,
  or clients that can't OAuth.

> ⚠️ `/api/mcp` does NOT do OAuth. If you paste it into an OAuth client, the
> sign-in completes but every tool call 401s ("Invalid API key format"). Use
> `/mcp` for OAuth. See `src/lib/mcp-oauth.ts` for the full rationale.

The canonical OAuth surface is workflow-curated and does not wrap REST. The
API-key HTTP and stdio transports share the larger REST-backed registry:

- **Canonical OAuth Streamable HTTP** at `https://movingmanifest.com/mcp`,
  served by `convex/httpRoutes/mcp.ts` through `src/app/mcp/route.ts`.
- **Legacy OAuth compatibility** at
  `https://movingmanifest.com/mcp/connect`, proxying the persisted gateway at
  the private `/mcp/legacy` Convex route.
- **API-key Streamable HTTP** at `https://movingmanifest.com/api/mcp`, served
  by `src/app/api/mcp/route.ts` and backed by REST.
- **Maintainer-only API-key stdio** via
  `mcp-server/assistwithmoving-mcp.mjs`, run with Node from a clone of this repo
  for development and transport debugging. It is not the public installation
  path and the package is not published to npm.

### Remote MCP — OAuth door (recommended default)

```
Endpoint: https://movingmanifest.com/mcp
Auth:     OAuth 2.1 sign-in (Clerk) — no key to paste
```

Setup is whatever the client calls adding a remote MCP server or custom
connector: paste `https://movingmanifest.com/mcp`. The client opens Assist With
Moving sign-in and consent; no `mmk_` key is involved. No AI product is named
here on purpose — **no named AI client has completed the lifecycle against this
door**, so every client is Unknown until `MOV-0035` records a dated real-client
run. Do not add product-specific setup steps for this door before then. (The
API-key and maintainer stdio sections below still show one CLI's configuration
syntax; those are key-based transports where the config format is the fact being
documented, not a claim that an AI product completed an OAuth lifecycle.)

**Connecting creates a full-access grant with no end date by default**, including
future scopes. The person can narrow moves or operations, choose an end date, or
revoke it at `https://movingmanifest.com/settings/ai`. OAuth proves who is calling; a product grant,
re-read from the database on every discovery and every tool call, decides what
that caller may do. Clerk issues identity-only scopes (`openid profile email`)
and a broader token never widens a grant. People inspect, narrow, and revoke
grants at `https://movingmanifest.com/settings/ai`; revoking refuses the very
next call even while the access token is still cryptographically valid. The
current boundary version is `GRANT_BOUNDARY_VERSION` in
`convex/lib/aiGrants.ts`.

Both OAuth doors validate a required Client ID Metadata Document before
creating or binding a first-contact grant. Retrieval runs in a Node-only
internal Convex action: every resolved
address must be public, the HTTPS connection is pinned to a validated address,
redirects are refused, and DNS, connection and streaming share a five-second
deadline. The body is capped at 32 KiB while streaming; its self-ID and digest
checks still apply. Failed validation creates no grant or binding. After
validation, the mutation rechecks current grant decisions and refusals
atomically before first-contact issuance or binding; metadata validation does
not override a person's saved limits or refusal.

Canonical OAuth tool catalog. This is the exact list in
`STATELESS_MOVING_TOOL_NAMES` (`convex/httpRoutes/mcp.ts`), with the scope each
tool requires from `MOVING_TOOL_SCOPES` (`convex/lib/aiGrants.ts`). A tool is
advertised in `tools/list` only when the current grant carries its scope, so a
connection never sees a capability nobody approved.
See the [full assistant guide](https://movingmanifest.com/llms-full.txt) for
canonical media upload request shapes, caps and retries.

| Tool | Required scope | Purpose |
| --- | --- | --- |
| `describe_connection` | none — always available | Inspect the connection's access, limits and recovery options. An active connection also identifies its signed-in Moving account. |
| `reduce_connection` | none — always available | Reduce only the verified calling connection’s scopes, moveIds or expiry; pause or revoke. Requires expectedVersion; returns atomic durable audit receipt and version. Only the person in Settings can widen or restore access. |
| `get_move_brief` | `moving.context.read` | First call. List bounded accessible moves or return one move's route, spaces, counts, review attention, saved planning records, and Queue summaries. |
| `search_move_records` | `moving.context.read` | Search bounded items, boxes, spaces, decisions, estimates, plan results, source checks, and the person's Queue summaries. |
| `get_move_records` | `moving.context.read` | Hydrate up to 25 selected records with role-filtered detail. |
| `check_cpsc_recalls` | `moving.context.read` | Look up public U.S. CPSC recalls for one household product keyword. |
| `get_evidence_media` | `moving.evidence.read` | Return selected private move photos as native MCP image content. |
| `walkthrough_get_triage` | `moving.evidence.read` | Read one of the caller's own Talk While You Walk captures: transcript, room chapters, numbered contact sheets, audio and a cursor page of frame summaries. Media are 10-minute first-party relay URLs. |
| `walkthrough_get_frames` | `moving.evidence.read` | Return still and 4K label-detail crop relay URLs for chosen frame numbers, with `unavailableFrameNumbers` for kept, dropped or expired frames. |
| `begin_media_upload` | `moving.work.write` | Start an upload session for one private original. |
| `begin_media_upload_batch` | `moving.work.write` | Start upload sessions for a batch of private originals. |
| `finish_media_upload` | `moving.work.write` | Finalize a private original upload. |
| `attach_photos` | `moving.work.write` | Attach one or more chat photos or pull a public HTTPS original. |
| `upload_status` | `moving.work.write` | Read session or batch status, bytes received and attachment proof. |
| `cancel_upload` | `moving.work.write` | Cancel an unfinished upload session. |
| `cancel_batch` | `moving.work.write` | Cancel unfinished sessions in an upload batch. |
| `close_batch` | `moving.work.write` | Retire unfilled slots and report remaining verified transfers. |
| `upload_media_inline` | `moving.work.write` | Upload a small private original inline. |
| `walkthrough_promote_keepers` | `moving.work.write` | Keep chosen staged frames (and their detail crops) as ordinary move photos on the move or one of its rooms, boxes or items; optionally drop the rest. Replay-safe. |
| `walkthrough_dismiss_staging` | `moving.work.write` | Drop chosen staged frames, or all remaining staging for one walkthrough. Never touches kept frames. |
| `save_move_context` | `moving.work.write` | Replay-safe move route/timing/note correction plus room/location upserts. |
| `save_inventory` | `moving.work.write` | Replay-safe inventory creation and optimistic corrections with estimates, review flags, and source provenance. |
| `save_planning_record` | `moving.work.write` | Create or optimistically correct a decision, estimate, plan result, or source check. |
| `save_complete_result` | `moving.work.write` | Preferred happy path: atomically save a readable result and its related locations, inventory, decisions, estimates, plan sections, and source checks. With `completeQueueItem`, finishes the handoff in the same approval when the grant also carries `moving.queue.work`. |
| `send_feedback` | `moving.work.write` | Shared Feedback Kit tool (listed unprefixed). Send a bug, idea, support request or general feedback the person asked for to the Assist With Life desk and return its `ticketNumber`. Not idempotent: each success is a new ticket. |
| `add_queue_item` | `moving.queue.work` | Add requested work or an AI work idea with explicit addedBy and operationId. |
| `list_queue_suggestions` | `moving.queue.work` | Read private ideas, reasons and decisions. |
| `withdraw_queue_suggestion` | `moving.queue.work` | Withdraw your own unacted-on idea. |
| `list_queue_work` | `moving.queue.work` | Return only the handoffs the person left **Waiting for your AI** on one move, each with the version to claim it with. Items flagged Needs your input wait on the person and are not listed. |
| `claim_queue_work` | `moving.queue.work` | Take one waiting handoff under a 15-minute lease so no other AI picks it up. Echo the `expectedVersion` from `list_queue_work`. |
| `release_queue_work` | `moving.queue.work` | Hand a claimed handoff back to Waiting for your AI with a durable reason, without pretending it is finished. |
| `ask_queue_question` | `moving.queue.work` | Raise the **Needs your input** flag with one specific smallest question (state unchanged), releasing the claim instead of guessing. |
| `complete_queue_work` | `moving.queue.work` | Mark a claimed handoff **Done** with its result summary and references. |
| `queue_pulse` | `moving.queue.work` | Shared Queue 2.0 kit tool (listed unprefixed). Read the compact pulse for the person's active **Watch my queue** lease. Read-only: zero writes, zero scheduler calls. |
| `archive_move_records` | `moving.archive` | Reversibly archive or restore belongings, boxes, rooms, or planning records, with a per-record result. Never permanently deletes. |

The five scopes keep read, private-evidence read, write, Queue work, and
reversible archive separate; a read scope never implies its write sibling. The
authoritative wording of each boundary lives in `movingScopes` /
`MOVING_SCOPE_INFO` in `convex/lib/aiGrants.ts` and is published verbatim on
`llms-full.txt`.

Start with `get_move_brief`. Search before creating duplicates. For normal
finished work, prefer `save_complete_result`; use granular saves for later
corrections.

**Canonical OAuth can work the Queue.** With `moving.queue.work` the loop is
list → claim → (ask the smallest question, raising the Needs your input flag (state unchanged), or release) → complete, and
`save_complete_result` with `completeQueueItem` does the save and the completion
under one approval (`convex/mcpQueueWork.ts`). The three lifecycle states are
**Waiting on AI / AI working / Answered**. **Needs your input** is a flag; raising
or clearing it leaves the state unchanged.

**Feedback (`send_feedback`).** The tool from the shared Assist With Feedback Kit
(v1.0.0), registered only on this canonical door. Its name, description and JSON Schema
are the kit's `sendFeedbackTool` byte-for-byte (`kind`, `message` up to 2,500
characters, optional `replyEmail`, `additionalProperties: false`), annotated
`readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`,
`openWorldHint: true`. Unknown keys, including any `sender`, are refused. Every
call re-reads, and fails closed on: an active grant carrying
`moving.work.write` (move-limited grants qualify, since feedback names no
move); an active Moving user that has no deletion tombstone and is not a
legacy-deleted account (`convex/feedbackAccess.ts`); and Clerk's live record
for the same subject, which must exist and be neither banned, locked nor
deleted (`convex/feedbackHub.ts`, using `CLERK_SECRET_KEY`). Moving then sets
`sender: {provider: "clerk", subject}` from the verified OAuth subject,
`sourceProductId: "assist-with-moving"`, `submissionChannel: "mcp"` and
`sourceRouteKey: "mcp"`, signs the body with `FEEDBACK_HUB_SHARED_SECRET` and
posts it to the Life hub. Refusals: `FORBIDDEN` for an inactive account, the
usual `GRANT_*` codes, `INVALID_INPUT`, `feedback_rate_limited`, and
`feedback_unavailable` (secret absent or under 32 characters, Clerk or the
backend unreachable, or the hub failed), whose message carries the
support@assistwithlife.com fallback. The legacy door, the API-key door and stdio
do not list it.

**Queue pulse and Watch my queue (`queue_pulse`).** From the shared Assist With
Queue 2.0 Stage 0 kit (`shared/queue2-kit-upstream.json` pins AssistWithLife
`49509363b2d1a84192f7be08bbe5d4905b745816`, #198; copies in
`convex/lib/queue2Kit/` and `src/components/queue2Kit/` are synced, never
hand-edited, and checksum-tested by `tests/unit/queue2-kit-sync.test.ts`).
Registered only on this canonical door, under `moving.queue.work`. The `/mcp`
handler answers a single `tools/call` for `queue_pulse` right after OAuth and
client-identity verification, before the connection touch, the SDK tool layer,
grant-use receipts, telemetry and every audit or activity write: a pulse read
runs only Convex queries (`aiGrants.grantsForPrincipal`, `queuePulse.readForMcp`).
Input is `{}` or `{ "watchHandle": "..." }`. The text body is at most 93 UTF-8
bytes: `{"v":2,"seq":…,"p":…,"n":…,"t":…}` on success, otherwise
`{"v":2,"error":"…"}` (`unauthorized`, `stopped`, `expired`, `not_ready`,
`lane_unavailable`) with `isError: true`. `p` counts accepted requests Waiting
on AI without the Needs your input flag; `n` counts flagged requests in any
live state; `seq` advances on every watch-relevant change; `t` is the last
change in Unix seconds.

The person starts a 15- or 30-minute watch from the signed-in shell's **Add to
Queue** sheet (`queuePulse.startWatch`). It binds to exactly one active,
recorded, client-bound OAuth grant that holds `moving.queue.work` on all moves:
one eligible grant binds automatically, more than one requires choosing, none
refuses. API keys, the website session, legacy-unidentified clients and
first-contact connections that have not been finalized are never eligible.
`readForMcp` fails closed unless the lease's `watchGrantId` and `watchClientId`
equal the caller's current grant and client, and its recorded authority
revision is unchanged. Pausing, revoking, narrowing, limit changes, forgetting
(person or AI `reduce_connection`) stop only the watch bound to that grant;
signing out stops any active watch. The website reads the same pulse at
`GET /api/queue/pulse` (Clerk website session only; `Cache-Control: private,
no-store`; `401 {"v":2,"error":"unauthorized"}` for a missing, pending,
non-active or impersonated session).

The projection lives in `queuePulseCounters` (one row per owner, `by_owner`).
Every canonical `queueItems` write — enqueue, claim, release and lease expiry,
complete, cancel and item expiry, reopen and restore, accept/dismiss/withdraw,
edit, Needs your input raise and answer, archive, audio attachment, move purge
— folds its transaction-local before and after images in the same transaction
(`convex/lib/queuePulseProjection.ts`). A counter underflow never fails the
person's write: the row turns `ready: false`, `seq` advances, and one bounded
`queuePulse.backfillStep` is scheduled while a watch is active.

**U.S. CPSC recall checks.** Use `moving_check_cpsc_recalls` on demand with
`{"keyword":"space heater"}`. Send only a 2–80 character household product
keyword. Leave out contact details, addresses, links, private move or inventory
data, and serial numbers. The tool checks the current read grant, including
connections limited to selected moves, because the lookup uses public data.
It is read-only and marked `openWorldHint: true` because the normalized keyword
goes to the U.S. CPSC SaferProducts API with a ten-year rolling UTC start date.
If the response exceeds 512 KiB, the tool retries once with a three-year start
date. Both attempts share one eight-second deadline. A successful response
includes the effective `sinceDate` (YYYY-MM-DD), `totalCount` for that window,
and up to eight compact recall notices, newest first. A failed lookup returns
`status: "unavailable"`. Use a more specific product keyword if a broad search
is unavailable. The global cache keys public results by a SHA-256 digest of
the keyword and UTC window dates, with up to 24 hours of reuse. Account exports
exclude the cache.
Verify the exact model and serial numbers on the official notice before packing,
selling, or donating.

When a grant stops at `moving.work.write`, a save that names
`relatedQueueItemId` or asks to complete a handoff still links the result and an
attributable Queue activity entry — the normal Queue detail renders **Linked
move work** and a path to Overview → Saved work — but the Queue state does not
change and the receipt says `transition: none`. That is the boundary doing its
job, not a missing capability: the state is left to the person because they did
not approve Queue work.

Production acceptance is Current for one retained non-privileged Moving test
identity: real Clerk consent and official-SDK token exchange, the full
brief/search/read/save/replay/correct/hydrate loop, normal Move-overview
reflection, refresh/client/session cleanup, and complete marked-fixture purge
were verified on 2026-08-13 after PR `#182`. That acceptance used the official
MCP TypeScript SDK as the client — an SDK harness, not an AI product. The
receipt does not imply private image rendering, simultaneous multi-client
isolation, or reconnect behavior in any client product. Maintainer details and
the repeatable cleanup lane live in
[`docs/operations/mcp-production-acceptance.md`](operations/mcp-production-acceptance.md).
The canonical Queue transitions and the grant system shipped later, are live in
production (the branded `/.well-known/oauth-protected-resource/mcp` document
carries `productGrantRequired`, the five `moving.*` scopes, and the four-door
block), and have not yet been exercised by a real AI client.

### Remote MCP — API-key door

```
Endpoint: https://movingmanifest.com/api/mcp
Auth:     Authorization: Bearer mmk_replace_with_a_scoped_api_key
```

For clients that can't OAuth (local/headless, CI). Send the key in the
`Authorization: Bearer mmk_...` header, or the `x-api-key` header. The legacy
`?key=mmk_...` query-string form is **rejected** with a 401 (`code:
"query_credentials_rejected"`) — URLs leak into logs, history, and referrers, so
any key that has traveled in a URL should be rotated. Requests without a key get
a 401 pointing to the OAuth endpoint. **This endpoint rejects OAuth/JWT
tokens** — if your client signs in with OAuth, use
`/mcp` above instead.

Codex CLI/App reads the bearer token from an environment variable rather than
putting the secret in checked-in configuration:

```bash
export ASSISTWITHMOVING_API_KEY=mmk_replace_with_a_scoped_api_key
codex mcp add assistwithmoving \
  --url https://movingmanifest.com/api/mcp \
  --bearer-token-env-var ASSISTWITHMOVING_API_KEY
```

Equivalent Codex `config.toml`:

```toml
[mcp_servers.assistwithmoving]
url = "https://movingmanifest.com/api/mcp"
bearer_token_env_var = "ASSISTWITHMOVING_API_KEY"
```

### Maintainer-only local stdio server

The stdio server remains useful for repository development, transport debugging,
and parity checks. It is not the user-facing fallback for npm publication. Run
it only from a trusted clone:

```bash
git clone https://github.com/scottjarvie/assistwithmoving
cd assistwithmoving/mcp-server
npm install
```

Run the server with a scoped key:

```bash
ASSISTWITHMOVING_API_KEY="mmk_replace_with_a_scoped_api_key" \
ASSISTWITHMOVING_MCP_ALLOWED_FILE_ROOTS="/absolute/path/to/approved/media" \
  node /absolute/path/to/assistwithmoving/mcp-server/assistwithmoving-mcp.mjs
```

`ASSISTWITHMOVING_MCP_ALLOWED_FILE_ROOTS` is path-delimited (`:` on macOS/Linux,
`;` on Windows). Leave it empty to disable local-file ingestion. Only explicitly
trusted media directories belong here; the server verifies the resolved real
path and rejects symlinks, devices, pipes, directories, and traversal outside
the configured roots.

From this repo during development: `npm run mcp` with the same env. Optional
env override (defaults to production):

```bash
ASSISTWITHMOVING_API_BASE_URL="https://movingmanifest.com/api/v1"
```

Maintainer Codex setup (use the absolute path of your clone):

```bash
codex mcp add assistwithmoving-maintainer-stdio \
  --env ASSISTWITHMOVING_API_KEY=mmk_replace_with_a_scoped_api_key \
  --env ASSISTWITHMOVING_MCP_ALLOWED_FILE_ROOTS=/absolute/path/to/approved/media \
  -- node /absolute/path/to/assistwithmoving/mcp-server/assistwithmoving-mcp.mjs
```

Equivalent Codex `config.toml`:

```toml
[mcp_servers.assistwithmoving-maintainer-stdio]
command = "node"
args = ["/absolute/path/to/assistwithmoving/mcp-server/assistwithmoving-mcp.mjs"]

[mcp_servers.assistwithmoving-maintainer-stdio.env]
ASSISTWITHMOVING_API_KEY = "mmk_replace_with_a_scoped_api_key"
ASSISTWITHMOVING_MCP_ALLOWED_FILE_ROOTS = "/absolute/path/to/approved/media"
```

After adding the server, restart Codex or start a fresh Codex session, use
`/mcp` or `codex mcp list` to confirm `assistwithmoving-maintainer-stdio` is
enabled, then call `get_api_context` before reading or writing private move
data.

Maintainer desktop-agent config example (see
`mcp-server/example-desktop-config.json`; use the absolute path of your clone):

```json
{
  "mcpServers": {
    "assistwithmoving-maintainer-stdio": {
      "command": "node",
      "args": [
        "/absolute/path/to/assistwithmoving/mcp-server/assistwithmoving-mcp.mjs"
      ],
      "env": {
        "ASSISTWITHMOVING_API_KEY": "mmk_replace_with_a_scoped_api_key"
      }
    }
  }
}
```

Publishing the package was declined by owner decision and is not planned; the
remote MCP endpoints above are the public connection solution. Do not advertise
npm or `npx` setup unless the owner explicitly reopens publication.
If that decision changes, maintainers must bump the version in
`mcp-server/package.json` and the `McpServer` constructor in
`mcp-server/assistwithmoving-mcp.mjs`, publish from `mcp-server`, verify a clean
install, and update every public setup surface in the same release.

Available API-key HTTP/stdio MCP tools (95 registered tools in the full registry;
34 in the optional hosted trusted-helper subset, including `reduce_connection`):

Agents using this larger registry should usually call `get_api_capabilities`
first. It returns supported workflows, required scopes, REST endpoints, tool
names, and known launch blockers.

| Tool | Purpose |
| --- | --- |
| `get_api_capabilities` | Inspect supported REST/MCP workflows, required scopes, tools, and known launch blockers without calling the API. |
| `get_api_context` | Inspect the current API key's household, scopes and move restriction. An active key also identifies the Moving account that created it. |
| `reduce_connection` | Reduce only this bearer key’s scopes, one selected move, or expiry; pause or revoke. Requires expectedVersion from get_api_context and returns a durable receipt/version. |
| `list_household_members` | List real household login access for the API key household. |
| `add_household_member` | Website-only; AI calls, including dry-run, are refused. |
| `list_moves` | List accessible moves. |
| `create_move` | Create a move with app-equivalent defaults, with `dryRun` support. |
| `setup_move` | Create or update a move, room lists, transport resources/zones, and starter inventory in one setup call. |
| `update_move` | Update an existing move's basics — name, status (`planning`, `active`, or `completed` only), origin/destination, dates, driving distance (miles), travel time (minutes), notes, documentation profiles, and the official weight allowance. `distanceMiles`, `travelMinutes`, `notes`, and `moveLevelWeightAllowanceLb` accept `null` to clear. Wraps `PATCH /api/v1/moves/{moveId}`. |
| `get_move_summary` | Fetch a move plus resources, zones, people/contacts, inventory, boxes, assignments, photo metadata, planning suggestions, documentation profiles, export jobs, and share-link metadata. |
| `get_agent_context` | Fetch one compact structured context payload for AI agents: move, spaces, transport, inventory, photos, sale pipeline, counts, and write guidance. |
| `get_move_questions` | Fetch structured unanswered-question prompts for setup, PCS, resources, inventory, evidence, load planning, and documentation packets. |
| `get_move_day_checklist` | Fetch a crew-safe Move Day checklist with box status, item counts, load assignment names, warnings, exception notes, and progress counts. |
| `list_queue_items` | List bounded canonical Queue handoffs using the exact four family states and optimistic versions. |
| `get_queue_item` | Read one Queue handoff and its attributable activity history. |
| `claim_queue_item` | Claim Waiting for your AI work with a visible next step, expiring lease, expected version, and idempotency key. |
| `release_queue_item` | Return an active claim to Waiting for your AI with a durable reason. |
| `request_queue_input` | Raise the Needs your input flag without changing the lifecycle state. |
| `complete_queue_item` | Complete claimed work with a readable result or durable result reference. |
| `report_queue_failure` | Record retryable or exhausted failure without silent loops. |
| `plans_list` | List Layout Studio floor plans for a move. |
| `plan_get` | Fetch the full plan document before writing ops. |
| `plan_summary` | Fetch a plain-text plan summary for text-only agents and sanity checks. |
| `plan_apply_ops` | Apply Layout Studio ops directly, with `dryRun` support. |
| `plan_propose_ops` | Create a pending Layout Studio proposal, with `dryRun` support. |
| `plan_snapshot` | Fetch a no-underlay SVG snapshot for visual self-checks. |
| `search_inventory` | Search item data with optional status and disposition filters. Pass the returned `page.nextCursor` with the same filters and query for the next page. |

With text, this API-key tool sends `q` to `GET /moves/:moveId/items`. Small moves match substrings in names, descriptions, rooms, destination rooms and categories. Larger moves also use indexed words and prefixes across the move. When `truncated` is true, `page.total` counts only returned candidates. Narrow the query for a more complete result.
| `create_item` | Create an item, with `dryRun` support. |
| `add_item_from_photo` | Plain-language fastest MCP intake for one household item from one photo plus a few words: defaults omitted quantity to 1, leaves missing weight/size/disposition/condition blank, stores the original image, creates derivatives server-side, attaches the photo, and returns item/photo IDs plus `agentReview`. |
| `create_item_with_images` | Fast MCP intake for one new household item plus one or more photos: creates the item, defaults omitted quantity to 1, uploads original images attached to it, and returns item/photo IDs with derivative status. |
| `batch_upsert_items` | Create or update up to 100 items with per-row results and API-side `dryRun` validation. |
| `update_item` | Update selected item fields, with `dryRun` support. |
| `delete_item` | Soft-delete one item, with `dryRun` support. |
| `archive_item` | Product-language alias for soft-archiving one item, with `dryRun` support. |
| `convert_item_to_box` | Convert a mistakenly captured container item into a real box. `containerType` must be `carton`, `plasticTote`, `bin`, `wardrobe`, `dishPack`, `crate`, or `other`. |
| `list_move_spaces` | List durable rooms/spaces for a move. |
| `create_move_space` | Create a durable room/space target, with `dryRun` support. |
| `upsert_sale_listing` | Create or update sale listing workflow fields, pricing research, status, buyer interest, and sold details. |
| `list_planned_items` | List desired future items that can be used in Layout Studio before they are owned inventory. |
| `create_planned_item` | Create one planned future item, with `dryRun` support. |
| `update_planned_item` | Update selected planned item fields, with `dryRun` support. |
| `convert_planned_item` | Convert a planned item into owned inventory and re-point Layout Studio placements. |
| `archive_planned_item` | Archive one planned item, with `dryRun` support. |
| `save_box_intake` | Workflow-first box packing tool: create/update one box, attach photos, create described contents, and link existing item IDs in one dry-run/idempotent call. |
| `create_box` | Create a box, with `dryRun` support. |
| `add_items_to_box` | Assign multiple items to one box, with `dryRun` support. |
| `remove_item_from_box` | Remove one item-to-box assignment without deleting the item, with `dryRun` support. |
| `suggest_assignments` | Generate deterministic box-to-resource/zone suggestions without writing. |
| `apply_assignments` | Apply explicit box-to-resource/zone assignments, with API-side `dryRun` validation. |
| `list_planning_suggestions` | List AI planning review suggestions by status. |
| `get_ai_provider_status` | Fetch safe AI provider readiness without exposing provider secrets. |
| `list_ai_jobs` | List AI job status summaries without raw provider refs. |
| `list_ai_text_suggestions` | List text-intake AI review suggestions for human review. |
| `list_ai_photo_suggestions` | List photo-intake AI review suggestions for human review. |
| `generate_ai_text_suggestions` | Generate pending text-intake suggestions from source text without creating trusted inventory. |
| `generate_ai_photo_suggestions` | Generate pending photo-intake suggestions for explicit uploaded photo IDs. |
| `approve_ai_text_suggestions` | Approve exact pending text-intake suggestion IDs, with API-side `dryRun` validation and optional edited item/box drafts. |
| `reject_ai_text_suggestions` | Reject exact pending text-intake suggestion IDs. |
| `approve_ai_photo_suggestions` | Approve exact pending photo-intake suggestion IDs, with API-side `dryRun` validation and optional edited item/box drafts. |
| `reject_ai_photo_suggestions` | Reject exact pending photo-intake suggestion IDs. |
| `generate_planning_suggestions` | Create deterministic estimate/load suggestions in the review queue, with `dryRun` support. |
| `approve_planning_suggestions` | Approve exact pending planning suggestion IDs, with optional edited estimate drafts or assignment override reasons. |
| `reject_planning_suggestions` | Reject exact pending planning suggestion IDs. |
| `get_images` | View existing photos as INLINE viewable images (not just links) so the agent can read model/serial numbers, write descriptions, and judge condition. Filter by `itemId`/`boxId`/`spaceId`/`transportResourceId`/`transportZoneId`/`room`/`all` or pass `photoIds`; `variant` `thumb`/`card`/`detail`/`full` (default `detail`); small `limit`. The MCP server fetches the bytes server-side, so it works even when the agent's own sandbox cannot reach the image host. |
| `upload_photo` | Plain-language alias for `upload_evidence_image`; easiest MCP single-image upload for ordinary household photos. |
| `upload_photos` | Plain-language alias for `upload_evidence_images`; easiest MCP batch upload for several ordinary household photos or several new photos attached to one existing item. |
| `upload_image` | Plain-language alias for `upload_evidence_image`; easiest MCP single-image upload when the user or agent says image instead of photo. |
| `upload_images` | Plain-language alias for `upload_evidence_images`; easiest MCP batch upload when the user or agent says images instead of photos, including several new images for one existing item. |
| `upload_evidence_image` | Easiest API-key MCP single-image upload: pass public HTTPS `sourceUrl`, `dataUrl`, or `fileBase64`; maintainer-only local stdio can also read a `filePath` inside an explicitly configured real-path root. Assist With Moving stores the original, finalizes metadata, creates derivatives server-side, and returns the `photoId` plus `agentReview`. |
| `upload_evidence_images` | Batch MCP image helper: pass shared defaults plus one image entry per user photo; each image still uses the one-call upload path and returns per-image status plus `agentReview`. |
| `upload_evidence_file` | Maintainer-only local stdio media upload: pass a `filePath` inside an explicitly configured real-path root or a bounded public HTTPS `sourceUrl`; hosted transports reject filesystem paths. The tool starts the upload session, PUTs the original, finalizes metadata, triggers server-side image derivatives, and returns the `photoId`. |
| `start_photo_upload` | Start an evidence media upload session and return first-party original and optional derivative upload links. |
| `finalize_photo_upload` | Finalize a completed upload and create the evidence record after server-side object verification. |
| `attach_photo` | Attach/update photo evidence metadata after upload finalization, with `dryRun` support. |
| `list_transport_resources` | List resources and zones for load planning. |
| `list_move_people` | List move people/contact records, with optional archived records. |
| `create_move_person` | Create a move person/contact record, with `dryRun` support. |
| `update_move_person` | Update a move person/contact record, with `dryRun` support. |
| `archive_move_person` | Soft-archive a move person/contact record, with `dryRun` support. |
| `create_transport_resource` | Create a transport resource from a preset or custom fields, with `dryRun` support. |
| `update_transport_resource` | Update resource metadata, capacity, rules, and sort order, with `dryRun` support. |
| `create_transport_zone` | Create a zone inside a resource, with `dryRun` support. |
| `update_transport_zone` | Update zone metadata, capacity, preferred tags, resource, and sort order, with `dryRun` support. |
| `get_capacity_report` | Fetch move, box, resource, and zone capacity estimates and warning counts. |
| `list_documentation_profiles` | List scoped documentation profiles. |
| `create_documentation_profile` | Create a scoped documentation profile, with `dryRun` support. |
| `update_documentation_profile` | Update a documentation profile, with `dryRun` support. |
| `archive_documentation_profile` | Archive a documentation profile, with `dryRun` support. |
| `create_export` | Create a CSV export. |
| `list_exports` | List export jobs. |
| `download_export` | Return an unexpired export artifact as text. |
| `list_share_links` | List safe share-link metadata. |
| `list_share_link_comments` | List public-recipient comments for a move or one share link without returning raw share tokens. |
| `create_share_link` | Website-only; refuses all API-key calls. |
| `revoke_share_link` | Revoke a documentation share link, with `dryRun` support. |

Canonical Queue tools (`list_queue_items`, `get_queue_item`,
`claim_queue_item`, `release_queue_item`, `request_queue_input`,
`complete_queue_item`, and `report_queue_failure`) are the API-key REST/MCP/stdio
names for the Queue, gated by `queue/read` or `queue/write`.

The canonical OAuth door has its own Queue tools — `list_queue_work`,
`claim_queue_work`, `release_queue_work`, `ask_queue_question`, and
`complete_queue_work` — gated by the `moving.queue.work` product grant scope
rather than an API-key scope. Both surfaces drive the same `queueService`
primitives and the same four person-facing states; they are separate names for
separate credentials, not one door with the capability and one without. What the
OAuth door required was never a missing implementation: it was a distinct
chosen-AI grant, and that grant now exists.

On either surface, Queue access cannot create a new objective, inherit the
person's manager recovery, or inherit inventory, plan, export, or member
permissions.

OAuth capture-queue compatibility tools (`list_queue`, `claim_queue`, and
`submit_queue_result`) are served only by the legacy `/mcp/connect` Convex MCP
gateway for signed-in
Assist With Moving users. They are legacy person-authorized capture processing,
not the canonical chosen-AI Queue authority surface, and a manager role does
not widen their Queue ownership. Queue entries expose structured capture hints such as
`itemKind`, `estimatedWeightLb`, `dimensionsIn`, `disposition`,
`startingSpaceId`, `presentSpaceId`, `presentTransportId`, `targetSpaceId`, and
`targetTransportId` so agents do not have to re-parse the user's instructions.
When submitting results, agents may pass `resultItemIds` and `resultBoxIds`.
Omitting either field preserves any previously stored links; passing an empty
array clears that field. Result boxes must belong to the same move and cannot be
archived. If a processed queue entry has uploaded photos and exactly one result
item or box, Assist With Moving automatically attaches those photos to that record.

Recommended MCP key scopes depend on the intended agent:

| Agent role | Suggested scopes |
| --- | --- |
| Read-only helper | `moves/read`, `inventory/read`, `exports/read` |
| Inventory intake helper | `moves/read`, `inventory/read`, `inventory/write` |
| Queue runner | `moves/read`, `queue/read`, `queue/write`, plus only the domain scopes required by the approved handoff |
| Load planning helper | `moves/read`, `moves/write`, `inventory/read`, `inventory/write` |
| Photo intake helper | `moves/read`, `inventory/read`, `photos/write` |
| Household setup helper | `moves/read`, `members/manage` |
| Documentation helper | `moves/read`, `inventory/read`, `exports/read`, `exports/create` |
| Broad move assistant | `moves/read`, `moves/write`, `inventory/read`, `inventory/write`, `queue/read`, `queue/write`, `plans/read`, `plans/write`, `photos/write`, `exports/read`, `exports/create`, `members/manage` |
| Layout Studio helper | `plans/read`, `plans/write`, plus `inventory/read` when placing real items or boxes |

Move-restricted API keys are an optional person choice for headless or non-OAuth agents.

## Feedback forms and `/api/feedback`

The Feedback Kit (synced from Assist With Life, see `scripts/sync-feedback-kit`
usage in the kit README) adds a Feedback row to the signed-in account menu
(desktop ledger and phone sheet), a Feedback link in the public footer, and
on-page forms at `/feedback` and `/support`. Each shows the shared
support@assistwithlife.com fallback. The synced copies live in
`src/components/feedbackKit` and `convex/lib/feedbackKit`; never edit them in
place. Check them with
`node <AssistWithLife>/scripts/sync-feedback-kit.mjs <this checkout> --dest src/components/feedbackKit --convex-dest convex/lib/feedbackKit --check`
(the offline checksum test is `tests/unit/feedback-kit-sync.test.ts`).

The forms post JSON to the same-origin proxy `POST /api/feedback`
(`src/lib/feedback-proxy.ts`). It refuses a missing or foreign `Origin` or a
`Sec-Fetch-Site` other than `same-origin` (403), any type but
`application/json` (415), and bodies over 20 KiB, read as a stream (413). It
copies only `kind`, `message`, `replyEmail`, the honeypot `website` and the
retry-stable `submissionId`; `sourceRouteKey` must be `feedback`, `support` or
`account-menu` (anything else becomes `feedback`); browser-supplied `sender`,
`sourceProductId` and `submissionChannel` are discarded. A filled honeypot gets
a quiet success and is never forwarded. Each ingress source gets 30 messages
per 15 minutes per instance, keyed only by Vercel's own
`x-vercel-forwarded-for` (other hosts share one bucket). The sender comes only from the verified Clerk website session (`clerk` provider
and user id), checked live against Clerk and Moving's active-account and
erasure state; signed-out visitors send anonymously, while pending, OAuth,
non-native, disabled, banned, locked, missing, or erased accounts fail closed
with `403`. Moving then hardcodes `sourceProductId: "assist-with-moving"` and
`submissionChannel: "web"` and signs with HMAC-SHA256. A missing or short
secret, unconfigured Clerk or Convex auth, local public-auth mode, an
unreadable session, or a hub failure returns a generic `503` with the
support@assistwithlife.com fallback; no secret or internal error is ever
returned.

Configuration, server-only and never `NEXT_PUBLIC_`: set the same
`FEEDBACK_HUB_SHARED_SECRET` (at least 32 characters) on Vercel and on the
Convex deployment, and on Assist With Life. `FEEDBACK_HUB_URL` optionally
overrides the hub origin (HTTPS, or `http://localhost` for a local mock);
anything else is treated as unconfigured. Without the secret both channels stay
closed and say so.

## Security Guidance

- Use separate keys per agent/client.
- New connections default to full entitled access; the person may choose a smaller scope set.
- The person may choose a move restriction when useful.
- Store keys in an environment variable, secret manager, or password manager,
  not source code.
- Use `dryRun` before write tools when an agent is planning a bulk change.
- Revoke keys after temporary helper sessions.

## Webhooks and Async Jobs

There is no public webhook contract yet. Clerk webhooks are internal app
infrastructure.

Current export jobs complete synchronously. Future long-running export or AI
jobs should expose a status endpoint and a stable event/webhook contract before
external clients depend on background completion.

## Versioning

The current API version is `v1` in the URL path. Breaking changes should ship
under a new path such as `/api/v2`. Additive response fields may be added within
`v1`; clients should ignore unknown fields.


## AI connections — AWL-0015 (6 November 2026)

All four doors (`/mcp`, `/mcp/connect`, API-key HTTP `/api/mcp`, and stdio)
start with every entitled current and future power and no end date. Connecting
needs no product approval. Only removed powers stay withheld when new tools
arrive. Archive and restore are included; permanent delete, invitations remain off. Household invitations stay website-only. Live household roles, move participation,
private-record visibility and agent-access switches still apply to every call.

### Per-connection policy and durable floor (revised 9 November)

Each OAuth client and API key has its own revisioned policy in
`aiAccessConnections`. Existing client IDs keep that policy exactly on sign-in;
restricting one connection does not revoke, supersede or change another.
`aiAccessOwners` holds the floor across every restricted, unreleased OAuth connection: union of withheld powers, any revoke/pause, earliest chosen date and
intersected move limits. New OAuth connections inherit that floor regardless of name,
host, CIMD or registration method. No identity matching decides inheritance.

Every OAuth restriction updates its source ID/revision entry atomically with the
connection policy and private receipt. Person Restore/Resume/widening releases
inherited entries and that connection's entry only at the revisions overridden.
Later source restrictions count again. Inherited connections display “Started
with the limits of your most limited AI” with Restore; revoked connections offer
Forget. Forget removes only that connection's own floor entries, never inherited
source entries, without reviving the token. API keys are deliberate script credentials:
the person picks their limits. Keys never feed the OAuth floor, and OAuth restrictions
never shape a fresh or rotated key; rotation preserves only its predecessor's policy.
Restore of an ordinary revoked connection preserves chosen powers, pause and
end date, including a past date. Inherited Restore releases inherited limits
while retaining choices made on that connection itself. No runtime history scan
or record-count cap decides access.

### One-time lazy bootstrap; no migration

On an owner's first access, `ensureAccess` creates and checkpoints the durable
record. Its sole legacy traversal reads **every** grant through `by_owner_created`
and every key through `by_created_by`, in complete indexed pages. Pages are
checkpoints, never an authorization cap. Revoked, paused, expired, narrowed,
unbound and unnamed connections are all checked. Retired, replaced and rotated
history rows never count as connections or restrictions. Keys are bootstrapped
for their own policy only, never as OAuth floor entries. A scheduled continuation finishes the
remaining pages. Until both streams finish, all domain access stays stopped;
inspection remains available. A failed continuation can be retried on the next
access without losing the restrictions already read.

Unmarked main-era OAuth end dates were forced defaults and lift. Exact legacy
90-day API-key default dates lift; other chosen key dates stay on that key.
Legacy end dates already past at bootstrap never enter the OAuth floor.
Only untouched active version-1 automatic OAuth scope defaults lift. An explicit
system automatic marker, or the original immutable connected-by-signing-in
receipt for the exact old 30-day default, proves provenance. Settings choices, AI reductions and ambiguous scope provenance retain their old
powers. Bootstrap records restricted sources and its before/after system
receipts without rewriting legacy OAuth scopes, dates or revisions. Key status, pause
and effective date are mirrored to the key row so revocation/expiry frees plan slots. After completion,
all mutations write the durable authority; no connection or tool call imports
legacy records again. No separate migration or production data script is used.

### Inspection, narrow-only control and private Settings

OAuth `describe_connection` and API-key `get_api_context` / `GET /api/v1/me`
work without domain powers, including while initializing, paused, revoked,
expired or superseded. They return state, permitted tools, tools held back with
the missing power and reason, chosen date, revision, and the absolute
https://movingmanifest.com/settings/ai recovery link. A stopped or readless key
receives credential metadata without household or move contents.

For an active connection, the inspection reply includes the owner's stored
`email` and `displayName` (each a string or `null`), `siteUserId` (the existing
Moving user ID), and `note` with the text “Each Assist With site uses its own
separate login ID.” These fields are at the root of the JSON payload for both
OAuth doors and under `data` for API-key HTTP, stdio and REST. MCP includes
them in the JSON serialized in `content[0].text`. Only active, authenticated
connections receive these fields. Inspection returns an error when the account
is unavailable or erasure has started.

All four doors offer `reduce_connection`; REST uses `POST /api/v1/me/access`.
Supply a non-secret `opId` and the current `expectedVersion`, plus optional
`scopes`, `moveIds`, `expiresAt`, and `action` (`narrow`, `pause`, `revoke`). Omitted
fields preserve limits. Adding powers or moves, clearing/extending a date,
resuming and restoring are refused with the narrow-only error and Settings link.
A verified caller cannot choose a sibling credential through arguments. Matching
replays return the original receipt; opId collisions and stale writes fail.

`aiConnectionChanges` stores append-only, durable owner-private before/after
history, actor, date and opId. Secret-shaped names and text are redacted.
Mutation and receipt commit together. Shared household events and admin
observability do not expose private connection history. Settings requires a
signed Clerk person-session `sid`, refuses OAuth identities, paginates every
current connection, and separately paginates earlier registrations and connection
history. No arbitrary connection cap or historical scan decides authority.

Both OAuth HTTP doors validate a required CIMD document through the protected,
DNS-pinned Node action **before** creating or binding any connection, including
initialize. A failed validation has no product-grant effects. The atomic mutation
then reads current durable restrictions, so a limit committed during metadata
I/O still wins. `clientInfo.name` is accepted only on initialize; verified
registration metadata has precedence. Names can only narrow, never widen.

Before shipping, verify Clerk's native Convex integration supplies person
session claims (`sid`, audience `convex`); legacy custom templates cannot be
used for website administration. This PR changes no Clerk configuration.

### Agent rules for connection code

These rules moved here from `AGENTS.md` on 24 November 2026, unchanged. Follow
them when changing grants, API keys, `aiAccessOwners` or `reduce_connection`.

- New and reset AI connections default to all entitled current and future scopes, all owned moves, and no end date. Separate permissions start on; optional review restrictions start off. Keep identity, authorization, consent and each door's product ceiling.
- Effective access follows future scopes minus withheld powers. `aiAccessOwners` stores the floor across every restricted, unreleased OAuth connection. Every new OAuth connection inherits it without identity matching; API keys use their own chosen limits and never feed or inherit this floor; existing credentials keep their own policy. Bootstrap every legacy grant/key once through complete indexed pagination, fail closed until complete, and never scan history on later connects. Lift forced unmarked main-era OAuth dates and exact legacy 90-day key defaults; preserve chosen limits. Retired/replaced/rotated rows do not count; past legacy end dates do not enter the floor. No separate migration.
- `reduce_connection` derives its connection from the verified caller: reduce powers/moves/expiry, pause or revoke with opId, current authority revision and atomic private before/after history. Each current credential keeps its own policy. New OAuth connections inherit the durable floor without changing existing connections. Person Restore/Resume/widening releases inherited and own entries at exact source revisions; Forget releases only a revoked connection's own entries. Never widen, resume, restore or rotate for more access. Only a person session in https://movingmanifest.com/settings/ai can release current source revisions or increase access. Preserve roles, move eligibility and quotas; names, hosts and registration metadata never decide inheritance. Publishing/share links are allowed after the light sensitive-information check; household invitations stay website-only.

### Recoverable box unassignments

Both API-key DELETE paths that remove an item-to-box assignment move its full
source into `archivedBoxAssignments`, with AI/key attribution, before removing
the active relationship. Quantity and notes are retained. No archive purge is
exposed. `GET /moves/:moveId/assignments?archived=true` pages Archive (use the
returned cursor); `POST /moves/:moveId/assignments/:archiveId/restore` restores
without overwriting a current assignment. HTTP/stdio tools expose these as
`list_archived_box_assignments` and `restore_box_assignment`. Ordinary item and
person deletes already archive or soft-delete; protocol receipt/rate-limit
cleanup does not delete user move data.

### Policy and catalogue maintenance

`shared/ai-connection-policy.json` owns common instructions used on connect,
`/ai`, `/ai.txt`, and `llms*.txt`. `node scripts/build-ai-access.mjs` regenerates
the public policy prefix, copies the compact `public/ai.txt` guide to
`public/llms.txt`, and derives the API tool-to-power catalogue from handlers
and backend route requirements. `--check` verifies parity and rejects undecided
tools. Both API-key registries refuse household invitation tools locally, including
dry-run, and the backend blocks that write route. Share-link creation scans the
actual public packet: obvious keys/tokens/passwords are refused; email addresses,
phones and street addresses require removal or acknowledgeContactDetails with counts exactly matching the whole batch.
Edits, additions, moves, duplicates and restores that change an existing outgoing
packet run the same complete check in the committing transaction. REST isolates
these writes in a child mutation so returning an error cannot commit a refused edit.
The full resulting batch is scanned, with current publish power rechecked. A refused
restore offers restorePrivately:true, which revokes affected links in that transaction.
Unscannable bodies refuse; the live public page shows an unavailable state if its
current secret recheck fails. Secrets include escaped JSON, snake_case-prefixed
keys, multiline values, credential URLs, common token formats and Luhn-valid cards.
Both person and AI may revoke links with any active grant; no publish power is
required to reduce exposure. Creation, updates and revocation retain AI attribution
and audit history. Scrub shared content before publishing.

Deploy the Convex schema, indexes and functions before the website. No production
deployment or data mutation is part of the draft-PR build stage. Backend tests
use `convex-test` with synthetic records; bootstrap and subsequent accesses are
proved without live credentials.

### AWL-0016 Queue contract

Requests made through your AI are ordinary Queue items, marked “added by your AI”. Your AI’s own work ideas are “AI suggestions”: hidden by default in the Queue, counted, and waiting for you to accept, edit first or dismiss. Needs your input is a flag on Waiting on AI, AI working or Answered; answering clears the flag without moving the item. Draft edits to Moving records stay on those records as AI proposals. Only you can accept or dismiss; your AI may withdraw its own suggestion before you act. You can turn off Propose suggestions without blocking requested work.

Canonical Queue additions: `add_queue_item`, `list_queue_suggestions`, `withdraw_queue_suggestion` (all `moving.queue.work`; unsolicited adds also require `moving.suggestions.propose`). API-key HTTP/stdio share these names with `queue/write`, `queue/read`, and removable `queue/suggest` on unsolicited adds. Legacy OAuth also exposes these; `capture_to_queue` requires explicit `addedBy` and `operationId`. Record-level generate/approve/reject tools keep their domain behavior; they are not Queue aliases.

Legacy OAuth (`/mcp/connect`) inventory search matching: `search_inventory` uses indexed name word/prefix search
with room/category/disposition/review filters before its 200-result cap on large
inventories. Small inventories (up to 120 rows) retain name substring matching.
Non-text searches use a selective existing filter index when possible and filter
at most 1,000 rows, returning at most 200; narrow multiple filters if full.
`search_move_records` keeps substring matching for items/boxes when that source
has at most 120 rows; larger sources use word/prefix indexes on item name, room,
category and description, and box label, nickname, room and description. Exact normalized box codes use
the existing code index. Recent substring matches are retained on large sources.
Each field contributes at most 50 hits, merged to at most 120 candidates per kind.
This does not search arbitrary interior substrings on larger inventories or match
phrases split across fields. `truncatedBeforeFilter` means narrow the query;
cursors page the bounded candidates, not the entire move. Spaces and Queue
remain bounded substring searches.
