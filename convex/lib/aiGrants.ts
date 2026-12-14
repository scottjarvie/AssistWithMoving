/**
 * The Moving product grant boundary.
 *
 * OAuth proves *who* is calling. A grant, read fresh from this database on
 * every discovery and every call, decides *what* they may do. That split is
 * the whole point: a token cannot be un-issued, but a grant can be revoked and
 * the very next call refused.
 *
 * Nothing in this module trusts a token scope. Clerk currently issues
 * identity-only scopes (`openid profile email`), and even if it issued more,
 * the product ceiling below is what applies. A broader token never widens a
 * chosen grant; full-access grants follow the current catalog.
 */
import { ConvexError } from "convex/values";
import { isSupportedConnectionExpiry } from "./connectionReduction";

/**
 * Bumped whenever the consent text, scope meanings, or ceiling lists change.
 * Stored on each grant so a person can later see exactly what they approved,
 * rather than today's rendering of it.
 */
export const GRANT_BOUNDARY_VERSION = "2026-11-09";

export const movingScopes = [
  "moving.context.read",
  "moving.evidence.read",
  "moving.work.write",
  "moving.queue.work",
  "moving.archive",
  "moving.suggestions.propose",
] as const;

/** Explicit consent protocol; old forms must reload rather than guess intent. */
export const GRANT_CONSENT_POLICY = "explicit-intent-v1";
export function grantCatalogFingerprint(scopes: readonly string[] = movingScopes) {
  return JSON.stringify([GRANT_BOUNDARY_VERSION, [...scopes].sort()]);
}
export function requireCurrentConsent(policy?: string, fingerprint?: string) {
  if (policy !== GRANT_CONSENT_POLICY || fingerprint !== grantCatalogFingerprint()) {
    throw new ConvexError("AI connection choices have changed. Reload Settings → AI connections, review the current permissions and end date, then try again.");
  }
}
export function explicitScopes(scopes: readonly MovingScope[], intent?: "full" | "chosen") {
  if (intent !== "full" && intent !== "chosen") {
    throw new ConvexError("Reload AI connections and explicitly choose full access or chosen permissions.");
  }
  const selected = [...new Set(scopes)];
  if (!selected.length || selected.some(scope => !movingScopes.includes(scope))) {
    throw new ConvexError("Choose at least one current Assist With Moving permission.");
  }
  if (intent === "full" && (selected.length !== movingScopes.length || movingScopes.some(scope => !selected.includes(scope)))) {
    throw new ConvexError("Full access must include the current permission catalog. Reload and review your choices.");
  }
  return intent === "full" ? [...movingScopes] : selected;
}
export function explicitExpiry(intent: "none" | "chosen" | undefined, days: number | null | undefined, now: number) {
  if (intent === "none" && (days === undefined || days === null)) return undefined;
  if (intent === "chosen" && typeof days === "number") return chosenExpiry(days, now);
  throw new ConvexError("Reload AI connections and explicitly choose an end date or no end date.");
}

/** Frozen legacy baseline: never extend this when adding new scopes. */
export const LEGACY_FULL_SCOPE_BASELINE = [
  "moving.context.read", "moving.evidence.read", "moving.work.write",
  "moving.queue.work", "moving.archive",
] as const;

type ScopeGrant = { scopes: readonly string[]; scopeChoice?: "full" | "chosen"; withheldScopes?: readonly string[] };
export function effectiveScopeChoice(grant: ScopeGrant): "full" | "chosen" {
  return grant.withheldScopes !== undefined ? (grant.withheldScopes.length ? "chosen" : "full") : grant.scopeChoice ?? "chosen";
}

/** Full connections include future catalog additions; chosen ones never widen. */
export function effectiveScopes(grant: ScopeGrant): readonly string[] {
  return movingScopes.filter(scope => !(grant.withheldScopes ?? (grant.scopeChoice === "full" ? [] : LEGACY_FULL_SCOPE_BASELINE.filter(scope => !grant.scopes.includes(scope)))).includes(scope));
}

export function effectiveExpiry(grant: {
  expiresAt?: number; expiryChoice?: "none" | "chosen" | "automatic";
}) {
  return grant.expiresAt;
}

/** Validate a duration only after the caller has established explicit intent. */
export function chosenExpiry(days: number | undefined, now: number) {
  if (days === undefined) return undefined;
  if (!Number.isFinite(days) || days < 1 || !Number.isInteger(days)) {
    throw new ConvexError("Choose a whole number of days of at least 1.");
  }
  const expiresAt = now + days * 86_400_000;
  if (!isSupportedConnectionExpiry(expiresAt)) throw new ConvexError("Choose an end date within the supported date range.");
  return expiresAt;
}

export type MovingScope = (typeof movingScopes)[number];

export type MovingScopeInfo = {
  scope: MovingScope;
  /** Plain-language label a person reads before approving. */
  label: string;
  /** What approving this actually allows. */
  grants: string;
  /** The explicit boundary. Read scopes must never imply their write sibling. */
  doesNotImply: string;
  writes: boolean;
};

/**
 * The five canonical scopes, with their does-not-imply boundaries stated as
 * product copy rather than as a comment. `/settings/ai`, the consent snapshot,
 * `/ai`, and the plain-text AI guides all render from this one array.
 */
export const MOVING_SCOPES: readonly MovingScopeInfo[] = [
  {scope:"moving.suggestions.propose",label:"Propose suggestions",grants:"Add your AI’s own work ideas privately to your Queue for you to decide.",doesNotImply:"It never allows an AI to accept, dismiss or work an unaccepted suggestion. Requested work remains available when this is off.",writes:true},
  {
    scope: "moving.context.read",
    label: "Read the move context you choose",
    grants:
      "Route, dates, rooms and places, belongings and boxes, decisions, estimates, saved plan results, source checks, and summaries of your Queue — for the moves you select.",
    doesNotImply:
      "It does not open your private photos or files, change anything, claim or complete Queue work, archive a record, export, or share.",
    writes: false,
  },
  {
    scope: "moving.evidence.read",
    label: "Open the private photos and files for that work",
    grants:
      "The private move evidence needed for the approved work, returned as protected content through Moving rather than a storage link.",
    doesNotImply:
      "It does not allow uploading, sharing, publishing, exporting, or reaching evidence outside the moves you selected. Reading context does not include this — it is a separate permission you can turn off.",
    writes: false,
  },
  {
    scope: "moving.work.write",
    label: "Save the work you asked for",
    grants:
      "Saving move context, inventory, decisions, estimates, plan sections, source checks, and one complete reviewed result — replay-safe, so a retry corrects instead of duplicating.",
    doesNotImply:
      "It does not claim or complete Queue handoffs, archive or delete anything, manage people, export, share, or take any action outside Moving.",
    writes: true,
  },
  {
    scope: "moving.queue.work",
    label: "Work the Queue handoffs you hand over",
    grants:
      "Listing the work actually waiting for your AI, claiming and releasing it, asking you the smallest Needs you question, and marking it Done with its result attached.",
    doesNotImply:
      "It does not widen what your AI may read or write. A Queue instruction is what you want, never permission — the grant decides the data and the operations.",
    writes: true,
  },
  {
    scope: "moving.archive",
    label: "Retire records that turned out to be wrong",
    grants:
      "Reversible archive and restore for belongings, boxes, rooms and places, and planning records. You can put any of it back.",
    doesNotImply:
      "It does not permanently delete anything, delete your account, archive a whole move, export, or publish. Permanent deletion stays a signed-in action you take yourself.",
    writes: true,
  },
] as const;

export function scopeInfo(scope: MovingScope): MovingScopeInfo {
  const info = MOVING_SCOPES.find((entry) => entry.scope === scope);
  if (!info) throw new Error(`Unknown Moving scope ${scope}`);
  return info;
}

/**
 * The product ceiling. No grant, and no token however broad, reaches any of
 * this. These are enforced structurally — there is simply no tool for them —
 * and published so a person can read the limit rather than infer it.
 */
export const NEVER_EXPOSED = [
  "Another household's or another person's moves, belongings, evidence, or Queue, without exception.",
  "A storage link to a private photo or file. Evidence is returned through Moving or not at all.",
  "Evidence outside the moves you selected on this connection.",
  "Your account identity, sign-in details, API keys, or another connection's grant.",
  "Sensitive move details for a participant whose role does not already see them.",
] as const;

export const NEVER_PERMITTED = [
  "Permanently delete anything, or delete your account. Archive is the destructive default and it is reversible.",
  "Archive a whole move. That stays a signed-in action you take yourself.",
  "Publish, share, create a share link, or export your move.",
  "Invite, remove, or change the access of anyone in your household.",
  "Contact a mover, marketplace, employer, insurer, or government office; book, buy, sign, pay, or message on your behalf.",
  "Grant itself authority, widen its own grant, or inherit another connection's grant.",
  "Turn a Queue instruction into permission. Missing authority becomes the smallest Needs you question.",
] as const;

/**
 * Tool → required scope. A tool absent from this catalog has no scope and is
 * refused before its arguments are looked at, so adding a tool without
 * deciding its authority fails closed rather than open.
 */
export const MOVING_TOOL_SCOPES: Readonly<Record<string, MovingScope>> = {
  get_move_brief: "moving.context.read",
  search_move_records: "moving.context.read",
  get_move_records: "moving.context.read",
  check_cpsc_recalls: "moving.context.read",
  get_evidence_media: "moving.evidence.read",
  save_move_context: "moving.work.write",
  begin_media_upload: "moving.work.write",
  begin_media_upload_batch: "moving.work.write",
  upload_media_inline: "moving.work.write",
  finish_media_upload: "moving.work.write",
  attach_photos: "moving.work.write",
  upload_status: "moving.work.write",
  cancel_upload: "moving.work.write",
  cancel_batch: "moving.work.write",
  close_batch: "moving.work.write",
  walkthrough_get_triage: "moving.evidence.read",
  walkthrough_get_frames: "moving.evidence.read",
  walkthrough_promote_keepers: "moving.work.write",
  walkthrough_dismiss_staging: "moving.work.write",
  save_inventory: "moving.work.write",
  save_planning_record: "moving.work.write",
  save_complete_result: "moving.work.write",
  send_feedback: "moving.work.write",
  add_queue_item: "moving.queue.work",
  list_queue_suggestions: "moving.queue.work",
  withdraw_queue_suggestion: "moving.queue.work",
  list_queue_work: "moving.queue.work",
  claim_queue_work: "moving.queue.work",
  release_queue_work: "moving.queue.work",
  ask_queue_question: "moving.queue.work",
  complete_queue_work: "moving.queue.work",
  queue_pulse: "moving.queue.work",
  archive_move_records: "moving.archive",
};

export function scopeForTool(toolName: string): MovingScope | null {
  return MOVING_TOOL_SCOPES[toolName] ?? null;
}

/**
 * Error language for the grant boundary. Every message must be answerable by
 * the person without naming another owner, another record, or whether one
 * exists — a refusal that leaks is still a leak.
 */
export const GRANT_ERRORS = {
  noGrant: {
    code: "GRANT_REQUIRED",
    message:
      "This connection is stopped or has not finished its first access check. Call describe_connection for its actual state.",
    recovery:
      "Only the person can restore access at https://movingmanifest.com/settings/ai.",
  },
  revoked: {
    code: "GRANT_REVOKED",
    message: "That grant was revoked in Assist With Moving.",
    recovery:
      "Only the person can restore this connection at https://movingmanifest.com/settings/ai.",
  },
  expired: {
    code: "GRANT_EXPIRED",
    message: "That grant has expired.",
    recovery:
      "Only the person can clear or extend the end date at https://movingmanifest.com/settings/ai.",
  },
  outOfScope: {
    code: "GRANT_SCOPE_MISSING",
    message: "This grant does not include the operation you asked for.",
    recovery:
      "Only the person can restore this power at https://movingmanifest.com/settings/ai.",
  },
  outOfMoveScope: {
    code: "GRANT_MOVE_MISSING",
    message: "This grant does not cover that move.",
    recovery:
      "Only the person can restore access to this move at https://movingmanifest.com/settings/ai.",
  },
  unknownTool: {
    code: "GRANT_SCOPE_MISSING",
    message: "That operation is not part of this Assist With Moving connection.",
    recovery: "Call get_move_brief and use only the tools this connection lists.",
  },
} as const;

export type GrantErrorKey = keyof typeof GRANT_ERRORS;

/** Same marker the stateless transport already decodes into {code,message,recovery}. */
const MCP_ERROR_MARKER = "MCP_MOVING_ERROR:";

export function grantError(key: GrantErrorKey): never {
  throw new ConvexError(`${MCP_ERROR_MARKER}${JSON.stringify(GRANT_ERRORS[key])}`);
}

/** The shape the enforcement path needs. Deliberately narrower than the row. */
export type GrantDecisionInput = {
  scopes: readonly string[];
  scopeChoice?: "full" | "chosen";
  expiryChoice?: "none" | "chosen" | "automatic";
  moveScope: "allMoves" | "selectedMoves";
  moveIds: readonly string[];
  status: "active" | "revoked";
  pausedAt?: number;
  withheldScopes?: readonly string[];
  expiresAt?: number;
};

/**
 * Find the grant that permits an operation on its own.
 *
 * A person may hold several grants — a narrow one for a client they trust
 * less, a wider one for a client they trust more. Scopes are never summed
 * across grants: two half-permissions do not make a whole one. A grant limited
 * to selected moves cannot be walked sideways by naming a different move, and
 * naming no move at all is refused rather than read as "any".
 */
export function findPermittingGrant<T extends GrantDecisionInput>(
  grants: readonly T[],
  scope: MovingScope,
  moveId: string | undefined | null,
  now: number,
): T | null {
  for (const grant of grants) {
    if (grant.status !== "active" || grant.pausedAt !== undefined) continue;
    const expiry = effectiveExpiry(grant);
    if (expiry !== undefined && expiry <= now) continue;
    if (!effectiveScopes(grant).includes(scope)) continue;
    // Explicit null is for public lookups with no move records. Omitted IDs
    // still fail closed for tools that need move access.
    if (grant.moveScope === "selectedMoves" && moveId !== null) {
      if (!moveId || !grant.moveIds.includes(moveId)) continue;
    }
    return grant;
  }
  return null;
}

/**
 * The consent snapshot stored on a grant at approval time. Rendering today's
 * copy for a grant approved months ago would quietly rewrite what the person
 * agreed to, so the text is frozen into the row instead.
 */
export type ConsentSnapshotEntry = {
  scope: string;
  label: string;
  grants: string;
  doesNotImply: string;
};

export function buildConsentSnapshot(
  scopes: readonly MovingScope[],
): ConsentSnapshotEntry[] {
  return MOVING_SCOPES.filter((info) => scopes.includes(info.scope)).map(
    (info) => ({
      scope: info.scope,
      label: info.label,
      grants: info.grants,
      doesNotImply: info.doesNotImply,
    }),
  );
}

/** One description of the boundary, shared by product UI and agent-facing docs. */
export function describeGrantBoundary() {
  return {
    boundaryVersion: GRANT_BOUNDARY_VERSION,
    consentPolicyVersion: GRANT_CONSENT_POLICY,
    catalogFingerprint: grantCatalogFingerprint(),
    scopes: MOVING_SCOPES.map((info) => ({ ...info })),
    neverExposed: [...NEVER_EXPOSED],
    neverPermitted: [...NEVER_PERMITTED],
  };
}
