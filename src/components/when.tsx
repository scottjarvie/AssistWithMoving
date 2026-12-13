"use client";

import { useEffect, useState } from "react";

import { shortTime } from "@/components/ai-stamp";

/**
 * Taste Law 17: "2d ago" for a month, then the date. The exact local time is
 * on hover and in the accessible name. Only for data that arrives in the
 * browser; a server-rendered date needs a fixed time zone instead.
 */
export function When({
  at,
  prefix,
  className,
}: {
  at: number;
  prefix?: string;
  className?: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const clock = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(clock);
  }, []);
  const exact = new Date(at).toLocaleString();
  return (
    <time
      dateTime={new Date(at).toISOString()}
      title={exact}
      className={className}
    >
      {prefix ? `${prefix} ` : ""}
      {shortTime(at, now)}
    </time>
  );
}
