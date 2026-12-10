import { v, type Infer } from "convex/values";

export const CPSC_CACHE_PAYLOAD_BYTES = 16 * 1_024;
export const CPSC_MAX_RECALLS = 8;

export const cpscRecallPayload = v.object({
  sinceDate: v.optional(v.string()),
  totalCount: v.number(),
  recalls: v.array(v.object({
    recallId: v.number(),
    recallNumber: v.string(),
    recallDate: v.string(),
    title: v.string(),
    product: v.string(),
    hazard: v.string(),
    remedy: v.string(),
    url: v.union(v.string(), v.null()),
  })),
});

export type CpscRecallPayload = Infer<typeof cpscRecallPayload>;
export type WindowedCpscRecallPayload = CpscRecallPayload & { sinceDate: string };

export function cpscRecallDates(now = Date.now()) {
  function yearsAgo(years: number) {
    const date = new Date(now);
    const month = date.getUTCMonth();
    date.setUTCFullYear(date.getUTCFullYear() - years);
    // Keep February 29 searches in February when the target year is not leap.
    if (date.getUTCMonth() !== month) date.setUTCDate(0);
    return date.toISOString().slice(0, 10);
  }
  return { sinceDate: yearsAgo(10), retrySinceDate: yearsAgo(3) };
}

export function cpscPayloadFits(payload: CpscRecallPayload) {
  return payload.recalls.length <= CPSC_MAX_RECALLS &&
    new TextEncoder().encode(JSON.stringify(payload)).byteLength <= CPSC_CACHE_PAYLOAD_BYTES;
}
