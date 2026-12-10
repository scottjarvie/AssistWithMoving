// assist-walkthrough-v2-convex-lifecycle v2.0.0 sha256:43cf574577c7156334f876b06c9263caef84f30cb609c121ec4987021dca7947
// Synced from assistwithlife shared/walkthrough-v2/convexLifecycle.ts. Do not edit here; change it upstream and re-sync.
import {
  WALKTHROUGH_MAX_CANDIDATES, planKeeperPromotions, planStagingSweep,
  type StagedWalkthroughCandidate, type StagingAsset, type WalkthroughPromotionRequest,
} from "./walkthroughV2Core";

export const WALKTHROUGH_V2_LIFECYCLE_VERSION = "2.0.0";
export const WALKTHROUGH_MAX_SWEEP_BATCH = 100;
export const WALKTHROUGH_DEFAULT_PAGE_SIZE = 20;

const id = { type: "string", minLength: 1, maxLength: 256, pattern: "^\\S+$" } as const;
const cursor = { ...id, maxLength: 1024 } as const;
const limit = { type: "integer", minimum: 1, maximum: WALKTHROUGH_MAX_CANDIDATES, default: WALKTHROUGH_DEFAULT_PAGE_SIZE } as const;
const frameNumber = { type: "integer", minimum: 1, maximum: WALKTHROUGH_MAX_CANDIDATES } as const;
const frameNumbers = { type: "array", minItems: 1, maxItems: WALKTHROUGH_MAX_CANDIDATES, uniqueItems: true, items: frameNumber } as const;
const flag = { type: "boolean", default: false } as const;

function objectSchema<P, K extends keyof P>(properties: P, required: readonly K[]) {
  return { type: "object", properties, required, additionalProperties: false } as const;
}

export const walkthroughGetTriageTool = {
  name: "walkthrough_get_triage",
  description: "Read a walkthrough's transcript, chapters, numbered contact sheets and a page of compact frame summaries. Continue with nextCursor and the same walkthroughId.",
  inputSchema: objectSchema({ walkthroughId: id, cursor, limit }, ["walkthroughId"]),
} as const;

export const walkthroughGetFramesTool = {
  name: "walkthrough_get_frames",
  description: "Get original still and optional detail crop URLs for the requested frame numbers. Continue with nextCursor and the same walkthroughId and frameNumbers.",
  inputSchema: objectSchema({ walkthroughId: id, frameNumbers, cursor, limit }, ["walkthroughId", "frameNumbers"]),
} as const;

const keeperSchema = objectSchema({ frameNumber, recordId: id }, ["frameNumber", "recordId"]);
export const walkthroughPromoteKeepersTool = {
  name: "walkthrough_promote_keepers",
  description: "Keep selected frames and their detail crops on existing records. Supply each frame number once. Optionally dismiss the remaining staged frames.",
  inputSchema: objectSchema({
    walkthroughId: id,
    keepers: { type: "array", minItems: 1, maxItems: WALKTHROUGH_MAX_CANDIDATES, items: keeperSchema },
    dismissRemaining: flag,
  } as const, ["walkthroughId", "keepers"]),
} as const;

export const walkthroughDismissStagingTool = {
  name: "walkthrough_dismiss_staging",
  description: "Dismiss selected staged frames by number. Omit frameNumbers to dismiss every remaining staged frame and contact sheet for this walkthrough.",
  inputSchema: objectSchema({ walkthroughId: id, frameNumbers }, ["walkthroughId"]),
} as const;

export const walkthroughMcpTools = [
  walkthroughGetTriageTool, walkthroughGetFramesTool, walkthroughPromoteKeepersTool, walkthroughDismissStagingTool,
] as const;

type Schema =
  | { readonly type: "string"; readonly minLength: number; readonly maxLength: number; readonly pattern: string }
  | { readonly type: "integer"; readonly minimum: number; readonly maximum: number }
  | { readonly type: "boolean" }
  | { readonly type: "array"; readonly minItems: number; readonly maxItems: number; readonly uniqueItems?: boolean; readonly items: Schema }
  | { readonly type: "object"; readonly properties: Readonly<Record<string, Schema>>; readonly required: readonly string[] };

type SchemaValue<S extends Schema> =
  S extends { type: "string" } ? string :
    S extends { type: "integer" } ? number :
      S extends { type: "boolean" } ? boolean :
        S extends { type: "array"; items: infer I extends Schema } ? SchemaValue<I>[] :
          S extends { type: "object"; properties: infer P extends Record<string, Schema>; required: readonly (infer K)[] }
            ? { [Key in keyof P as Key extends K ? Key : never]-?: SchemaValue<P[Key]> }
              & { [Key in keyof P as Key extends K ? never : Key]?: SchemaValue<P[Key]> }
            : never;

function accepts(schema: Schema, value: unknown): boolean {
  switch (schema.type) {
    case "string":
      return typeof value === "string" && value.length >= schema.minLength && value.length <= schema.maxLength &&
        new RegExp(schema.pattern, "u").test(value) && !/\s/u.test(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value) && value >= schema.minimum && value <= schema.maximum;
    case "boolean":
      return typeof value === "boolean";
    case "array":
      if (!Array.isArray(value) || value.length < schema.minItems || value.length > schema.maxItems) return false;
      for (const item of value) if (!accepts(schema.items, item)) return false;
      return !schema.uniqueItems || new Set(value).size === value.length;
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
      const prototype: unknown = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) return false;
      return schema.required.every((key) => Object.hasOwn(value, key)) &&
        Object.entries(value).every(([key, item]) => Object.hasOwn(schema.properties, key) && accepts(schema.properties[key], item));
    }
  }
}

function validate<S extends Schema>(schema: S, value: unknown, tool: string): SchemaValue<S> {
  if (!accepts(schema, value)) throw new Error(`Invalid arguments for ${tool}.`);
  return value as SchemaValue<S>;
}

export function validateWalkthroughGetTriage(args: unknown) {
  const tool = walkthroughGetTriageTool;
  const input = validate(tool.inputSchema, args, tool.name);
  return { ...input, limit: input.limit ?? WALKTHROUGH_DEFAULT_PAGE_SIZE };
}

export function validateWalkthroughGetFrames(args: unknown) {
  const tool = walkthroughGetFramesTool;
  const input = validate(tool.inputSchema, args, tool.name);
  return { ...input, limit: input.limit ?? WALKTHROUGH_DEFAULT_PAGE_SIZE };
}

export function validateWalkthroughPromoteKeepers(args: unknown): WalkthroughPromotionRequest {
  const tool = walkthroughPromoteKeepersTool;
  const input = validate(tool.inputSchema, args, tool.name);
  if (new Set(input.keepers.map((keeper) => keeper.frameNumber)).size !== input.keepers.length) {
    throw new Error("Each keeper must have a unique frame number.");
  }
  return { ...input, dismissRemaining: input.dismissRemaining ?? false };
}

export function validateWalkthroughDismissStaging(args: unknown) {
  const tool = walkthroughDismissStagingTool;
  return validate(tool.inputSchema, args, tool.name);
}

/**
 * Supply an indexed query on staged assets with an expiresAt <= through upper bound.
 * Repeat after each committed batch to process the rest of the index.
 */
export async function selectExpiredStagingBatch<T extends StagingAsset>(
  queryExpired: (through: number) => { take(limit: number): Promise<readonly T[]> },
  now: number,
  limit = WALKTHROUGH_MAX_SWEEP_BATCH,
): Promise<T[]> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > WALKTHROUGH_MAX_SWEEP_BATCH) {
    throw new RangeError("A staging sweep batch must contain 1 to 100 rows.");
  }
  if (!Number.isFinite(now)) throw new RangeError("A staging sweep requires a finite timestamp.");
  const rows = await queryExpired(now).take(limit);
  if (rows.length > limit) throw new Error("The expiry reader exceeded the requested batch size.");
  return planStagingSweep(rows, now);
}

export type KeeperPromotionPlan = ReturnType<typeof planKeeperPromotions>;

/** Check and commit in the same host mutation. Commit moves storage references and writes cleanup jobs atomically. */
export async function applyKeeperPromotions(
  candidates: readonly StagedWalkthroughCandidate[],
  request: WalkthroughPromotionRequest,
  now: number,
  commit: (plan: KeeperPromotionPlan) => Promise<void>,
) {
  const plan = planKeeperPromotions(candidates, request, now);
  if (plan.promote.length || plan.dismiss.length) await commit(plan);
  return {
    promoted: plan.promote.map(({ asset }) => asset.frameNumber),
    alreadyKept: plan.alreadyKept,
    dismissed: plan.dismiss.map((asset) => asset.frameNumber),
  };
}
