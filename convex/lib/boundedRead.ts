// Bounded reads for whole-table and per-scope scans.
//
// Convex refuses a transaction that reads more than ~32k documents or 16 MiB.
// An unbounded `.collect()` on a growing table works until the day it doesn't,
// then the whole function fails. These helpers read at most `cap` rows (one
// extra to detect overflow) and say honestly when the result is a lower bound,
// so admin/observability/billing views degrade to "N+" instead of crashing.

export type BoundedRows<T> = {
  rows: T[];
  /** True when more rows exist than were read: counts derived from `rows` are lower bounds. */
  truncated: boolean;
};

export async function takeBounded<T>(
  query: { take(n: number): Promise<T[]> },
  cap: number,
): Promise<BoundedRows<T>> {
  const limit = Math.max(0, Math.floor(cap));
  const rows = await query.take(limit + 1);
  if (rows.length > limit) {
    return { rows: rows.slice(0, limit), truncated: true };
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
