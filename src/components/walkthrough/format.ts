export function clock(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function frameLabel(frameNumber: number) {
  return `#${String(frameNumber).padStart(2, "0")}`;
}

/** "6 days left", "Last day", "Under an hour left". */
export function timeLeft(expiresAt: number, now: number) {
  const ms = expiresAt - now;
  if (ms <= 0) return "Cleaning up";
  const hours = ms / 3_600_000;
  if (hours < 1) return "Under an hour left";
  if (hours < 24) return `${Math.ceil(hours)} hours left`;
  const days = Math.ceil(hours / 24);
  return days === 1 ? "Last day" : `${days} days left`;
}

export function walkedAt(timestamp: number) {
  return new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(timestamp);
}

export function allowanceLabel(seconds: number) {
  return seconds < 60 ? `${Math.round(seconds)} seconds` : clock(seconds);
}
