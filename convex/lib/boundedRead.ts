// Bounded reads for whole-table and per-scope scans.
//
// Convex refuses a transaction that reads more than ~32k documents or 16 MiB.
// An unbounded `.collect()` on a growing table works until the day it doesn't,
// then the whole function fails. These helpers stop at a row cap AND at a byte
// budget shared by every scan in the transaction, and say honestly when the
// result is partial, so admin/observability views degrade to "N+" instead of
// crashing.

export type BoundedRows<T> = {
  rows: T[];
  /** True when more rows may exist than were read: counts derived from `rows` are lower bounds. */
  truncated: boolean;
};

/**
 * Bytes one transaction's bounded scans may read together. Kept well below
 * Convex's 16 MiB read limit so the rest of the function (auth, audit writes,
 * small point reads) always has room.
 */
export const defaultReadBudgetBytes = 8 * 1024 * 1024;

export type ReadBudget = {
  remainingBytes: number;
  /**
   * Scans sharing a budget run one after another (even when started together
   * in Promise.all), so at most one in-flight batch can overshoot the budget.
   */
  tail: Promise<void>;
};

/** One budget per transaction, shared by every bounded scan in it. */
export function createReadBudget(bytes = defaultReadBudgetBytes): ReadBudget {
  return { remainingBytes: bytes, tail: Promise.resolve() };
}

/** Fixed per-document allowance for Convex's own fields and encoding overhead. */
export const documentOverheadBytes = 128;

/** Exact UTF-8 byte length of a string, without allocating an encoded copy. */
export function utf8ByteLength(text: string) {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      // A surrogate pair is one 4-byte code point; a lone surrogate encodes
      // as 3 bytes (U+FFFD), so 4 is a safe upper bound either way.
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * Conservative size of one stored value: UTF-8 bytes for strings (so
 * multi-byte text is never undercounted), the real byte length of binary
 * values (ArrayBuffer and typed-array/DataView views, which JSON would report
 * as "{}"), 8 bytes per number/bigint, and a small per-field allowance for
 * keys and structure.
 */
export function estimateValueBytes(value: unknown, depth = 0): number {
  if (value === null || value === undefined) return 1;
  if (typeof value === "string") return utf8ByteLength(value) + 2;
  if (typeof value === "number" || typeof value === "bigint") return 8;
  if (typeof value === "boolean") return 1;
  if (value instanceof ArrayBuffer) return value.byteLength + 8;
  if (ArrayBuffer.isView(value)) return value.byteLength + 8;
  if (depth > 64) return 64 * 1024;
  if (Array.isArray(value)) {
    let bytes = 2;
    for (const item of value) bytes += estimateValueBytes(item, depth + 1) + 1;
    return bytes;
  }
  if (typeof value === "object") {
    let bytes = 2;
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      bytes += utf8ByteLength(key) + 4 + estimateValueBytes(item, depth + 1);
    }
    return bytes;
  }
  return 16;
}

/** Conservative size of a document as read, plus a fixed per-document overhead. */
export function estimateDocumentBytes(doc: unknown) {
  return estimateValueBytes(doc) + documentOverheadBytes;
}

type ScanSource<T> = AsyncIterable<T> | { take(n: number): Promise<T[]> };

function isAsyncIterable<T>(source: ScanSource<T>): source is AsyncIterable<T> {
  return typeof (source as AsyncIterable<T>)[Symbol.asyncIterator] === "function";
}

/**
 * Reads at most `cap` rows, stopping early when the shared byte budget runs
 * out. Query order is the caller's (use `.order("desc")` for newest first).
 */
export function takeBounded<T>(
  source: ScanSource<T>,
  cap: number,
  budget: ReadBudget = createReadBudget(),
): Promise<BoundedRows<T>> {
  const run = () => readBounded(source, cap, budget);
  const result = budget.tail.then(run, run);
  budget.tail = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function readBounded<T>(
  source: ScanSource<T>,
  cap: number,
  budget: ReadBudget,
): Promise<BoundedRows<T>> {
  const limit = Math.max(0, Math.floor(cap));
  if (!isAsyncIterable(source)) {
    // Plain `take` sources (tests, adapters): row cap only.
    const rows = await source.take(limit + 1);
    // Charge every fetched row, including the look-ahead row.
    for (const row of rows) {
      budget.remainingBytes -= estimateDocumentBytes(row);
    }
    return rows.length > limit
      ? { rows: rows.slice(0, limit), truncated: true }
      : { rows, truncated: false };
  }
  const rows: T[] = [];
  if (limit === 0 || budget.remainingBytes <= 0) {
    return { rows, truncated: true };
  }
  for await (const row of source) {
    // Every row the database hands back counts, including the look-ahead row
    // that only proves more exist.
    budget.remainingBytes -= estimateDocumentBytes(row);
    if (rows.length >= limit) {
      return { rows, truncated: true };
    }
    rows.push(row);
    if (budget.remainingBytes <= 0) {
      // The budget is spent: anything after this row was not read.
      return { rows, truncated: true };
    }
  }
  return { rows, truncated: false };
}

/** Names of every scan whose result hit its cap, in input order. */
export function truncatedKeys(scans: Record<string, { truncated: boolean }>) {
  return Object.entries(scans)
    .filter(([, scan]) => scan.truncated)
    .map(([key]) => key);
}

/**
 * Every output field derived from a capped scan. `derived` maps each scan name
 * to the totals, counts, distributions or lists computed from it, so a capped
 * source marks all of them as lower bounds or partial, never just its own count.
 */
export function cappedFields(
  scans: Record<string, { truncated: boolean }>,
  derived: Record<string, readonly string[]>,
) {
  const fields = new Set<string>();
  for (const key of truncatedKeys(scans)) {
    for (const field of derived[key] ?? [key]) fields.add(field);
  }
  return [...fields];
}
