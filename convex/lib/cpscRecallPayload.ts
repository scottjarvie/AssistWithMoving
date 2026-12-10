import { v, type Infer } from "convex/values";

export const CPSC_CACHE_PAYLOAD_BYTES = 16 * 1_024;
export const CPSC_MAX_RECALLS = 8;

export const cpscRecallPayload = v.object({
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

export function cpscPayloadFits(payload: CpscRecallPayload) {
  return payload.recalls.length <= CPSC_MAX_RECALLS &&
    new TextEncoder().encode(JSON.stringify(payload)).byteLength <= CPSC_CACHE_PAYLOAD_BYTES;
}
