"use client";

import { useEffect, useRef } from "react";

import { cn } from "@/lib/utils";

export function FilePickFeedback({
  refusal,
  checking = false,
  reveal = true,
  className,
}: {
  refusal?: string | null;
  checking?: boolean;
  reveal?: boolean;
  className?: string;
}) {
  const alert = useRef<HTMLParagraphElement>(null);
  const visibleRefusal = checking ? null : refusal;

  useEffect(() => {
    if (reveal && visibleRefusal) {
      alert.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }, [reveal, visibleRefusal]);

  if (!checking && !visibleRefusal) return null;

  return (
    <p
      ref={alert}
      role={checking ? "status" : "alert"}
      className={cn("wrap-anywhere text-sm text-muted-foreground", className)}
    >
      {checking ? "Checking file limit…" : visibleRefusal}
    </p>
  );
}
