"use node";

import { createHash } from "node:crypto";
import { ConvexError, v } from "convex/values";

import {
  CPSC_ATTRIBUTION,
  CPSC_DISCLAIMER,
  CPSC_KEYWORD_HELP,
  normalizeCpscKeyword,
  officialCpscRecallUrl,
} from "../shared/cpsc-recalls";
import { internal } from "./_generated/api";
import { action, internalAction, type ActionCtx } from "./_generated/server";
import { cpscPayloadFits, CPSC_MAX_RECALLS, type CpscRecallPayload } from "./lib/cpscRecallPayload";
import { mcpError, mcpPrincipalValidator, type McpPrincipal } from "./lib/mcpGrantAccess";

const CPSC_ORIGIN = "https://www.saferproducts.gov";
const CPSC_TIMEOUT_MS = 8_000;
const CPSC_RESPONSE_BYTES = 512 * 1_024;
const attribution = { attribution: CPSC_ATTRIBUTION, disclaimer: CPSC_DISCLAIMER };

type CpscRecallResult = typeof attribution & (
  | ({ status: "ok" } & CpscRecallPayload)
  | { status: "unavailable" }
);

function compactText(value: string, limit: number) {
  const text = value.replace(/[\p{C}\s]+/gu, " ").trim();
  return text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}…`;
}

function summaries(value: unknown, limit: number) {
  if (!Array.isArray(value)) throw new Error("Malformed CPSC recall details.");
  return compactText(value.map((detail: { Name?: unknown } | null) => {
    if (typeof detail?.Name !== "string") throw new Error("Malformed CPSC recall detail.");
    return detail.Name.trim();
  }).filter(Boolean).join("; "), limit);
}

function compactRecall(value: unknown): CpscRecallPayload["recalls"][number] {
  if (!value || typeof value !== "object") throw new Error("Malformed CPSC recall.");
  const record = value as Record<string, unknown>;
  const { RecallID, RecallNumber, RecallDate, Title, URL, Products, Hazards, Remedies } = record;
  if (typeof RecallID !== "number" || !Number.isSafeInteger(RecallID) || RecallID < 1 ||
      typeof RecallNumber !== "string" || !RecallNumber.trim() ||
      typeof Title !== "string" || !Title.trim() || typeof RecallDate !== "string" ||
      !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(RecallDate) || !Number.isFinite(Date.parse(RecallDate))) {
    throw new Error("Malformed CPSC recall.");
  }
  const recallDate = RecallDate.slice(0, 10);
  if (new Date(recallDate).toISOString().slice(0, 10) !== recallDate) {
    throw new Error("Malformed CPSC recall date.");
  }
  return {
    recallId: RecallID,
    recallNumber: compactText(RecallNumber, 32),
    recallDate,
    title: compactText(Title, 240),
    product: summaries(Products, 180),
    hazard: summaries(Hazards, 360),
    remedy: summaries(Remedies, 440),
    url: officialCpscRecallUrl(URL),
  };
}

async function readRecallBody(body: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<unknown> {
  const reader = body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let receivedBytes = 0;
  let text = "";
  signal.addEventListener("abort", cancel, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > CPSC_RESPONSE_BYTES) throw new Error("CPSC response exceeded the byte limit.");
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

export async function fetchCpscRecalls(keyword: string): Promise<CpscRecallPayload | null> {
  const url = new URL("/RestWebServices/Recall", CPSC_ORIGIN);
  url.searchParams.set("format", "json");
  url.searchParams.set("ProductName", keyword);
  if (url.origin !== CPSC_ORIGIN) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CPSC_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "AssistWithMoving/1.0 (+https://movingmanifest.com)",
        Accept: "application/json",
      },
      credentials: "omit",
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok || response.redirected || !response.body) {
      void response.body?.cancel().catch(() => {});
      return null;
    }
    const body = await readRecallBody(response.body, controller.signal);
    if (!Array.isArray(body)) return null;
    const matches = body.map(compactRecall).sort((a, b) =>
      b.recallDate.localeCompare(a.recallDate) || b.recallId - a.recallId);
    const payload = { totalCount: matches.length, recalls: matches.slice(0, CPSC_MAX_RECALLS) };
    while (!cpscPayloadFits(payload)) payload.recalls.pop();
    return payload;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function lookup(ctx: ActionCtx, input: string, principal?: McpPrincipal): Promise<CpscRecallResult> {
  const keyword = normalizeCpscKeyword(input);
  if (keyword === null) {
    if (principal) mcpError("INVALID_INPUT", CPSC_KEYWORD_HELP, "Retry with a household product keyword.");
    throw new ConvexError(CPSC_KEYWORD_HELP);
  }
  const key = createHash("sha256").update(keyword).digest("hex");
  const cached = await ctx.runQuery(internal.cpscRecallCache.read, { key, principal });
  if (cached) return { ...attribution, status: "ok", ...cached };

  const payload = await fetchCpscRecalls(keyword);
  if (!payload) return { ...attribution, status: "unavailable" };
  await ctx.runMutation(internal.cpscRecallCache.store, { key, payload });
  return { ...attribution, status: "ok", ...payload };
}

export const check = action({
  args: { keyword: v.string() },
  handler: (ctx, { keyword }): Promise<CpscRecallResult> => lookup(ctx, keyword),
});

export const checkForMcp = internalAction({
  args: { keyword: v.string(), principal: mcpPrincipalValidator },
  handler: (ctx, { keyword, principal }): Promise<CpscRecallResult> => lookup(ctx, keyword, principal),
});
