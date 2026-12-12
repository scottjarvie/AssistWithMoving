"use client";

/**
 * An inline expand/collapse whose trigger is an icon, never a browser triangle.
 *
 * Law 23 (Taste Lab round 2): technical details get a code icon, help gets a
 * "?", steps get their number. The trigger is at least 44px, announces its
 * open state (aria-expanded + aria-controls), and the panel stays in the DOM
 * (hidden) so anything labelled inside it keeps its name.
 */
import { useId, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export type IconDisclosureProps = {
  icon: ReactNode;
  /** Visible words beside the icon. Leave out for an icon-only trigger; `label` then names it. */
  text?: ReactNode;
  /** The trigger's accessible name when there is no visible text, and its hover title. */
  label: string;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
  triggerClassName?: string;
  panelClassName?: string;
};

export function IconDisclosure({
  icon,
  text,
  label,
  children,
  defaultOpen = false,
  className,
  triggerClassName,
  panelClassName,
}: IconDisclosureProps) {
  const [open, setOpen] = useState(defaultOpen);
  const panel = useId();
  return (
    <div className={className} data-open={open || undefined}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        aria-label={text ? undefined : label}
        title={label}
        onClick={() => setOpen(!open)}
        className={cn(
          "group inline-flex min-h-11 min-w-11 items-center gap-2 rounded-md pr-1 text-left text-sm font-medium text-muted-foreground hover:text-foreground aria-expanded:text-foreground",
          text ? "" : "justify-center pr-0",
          triggerClassName,
        )}
      >
        <span
          aria-hidden="true"
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-card text-primary transition-colors group-aria-expanded:border-primary group-aria-expanded:bg-primary/10 [&>svg]:size-4"
        >
          {icon}
        </span>
        {text ? <span className="min-w-0">{text}</span> : null}
      </button>
      <div id={panel} hidden={!open} className={panelClassName}>
        {children}
      </div>
    </div>
  );
}
