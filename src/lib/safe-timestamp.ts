const MAX_DATE_MS = 8.64e15;

export type WhenInput = number | string | Date | null | undefined;

export function parseWhenMs(at: WhenInput): number | null {
  if (at === null || at === undefined) return null;

  let ms: number;
  if (typeof at === "number") {
    ms = at;
  } else if (at instanceof Date) {
    ms = at.getTime();
  } else if (typeof at === "string") {
    const trimmed = at.trim();
    if (!trimmed) return null;
    ms = Date.parse(trimmed);
  } else {
    return null;
  }

  if (!Number.isFinite(ms) || Math.abs(ms) > MAX_DATE_MS) {
    return null;
  }
  return ms;
}

export function safeIsoTimestamp(at: WhenInput): string | undefined {
  const safe = parseWhenMs(at);
  return safe === null ? undefined : new Date(safe).toISOString();
}

export function safeLocaleTimestamp(at: WhenInput, fallback = "—"): string {
  const safe = parseWhenMs(at);
  return safe === null ? fallback : new Date(safe).toLocaleString();
}
