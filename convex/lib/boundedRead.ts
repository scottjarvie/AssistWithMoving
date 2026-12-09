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

/**
 * Conservative size of a document as read. Convex bills stored size; JSON
 * text is a close upper-ish estimate for the plain values documents hold.
 */
export function estimateDocumentBytes(doc: unknown) {
  try {
    return JSON.stringify(doc)?.length ?? 0;
  } catch {
    return 1024;
  }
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
    for (const row of rows.slice(0, limit)) {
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
    if (rows.length >= limit) {
      return { rows, truncated: true };
    }
    budget.remainingBytes -= estimateDocumentBytes(row);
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
