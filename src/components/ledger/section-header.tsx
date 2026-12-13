/**
 * The "Ledger line" section header (Taste Law 31, Scott's pick 2026-12-12):
 * glyph · title · count · hairline that fades right · action. Space and type
 * separate sections, so nothing here draws a frame or a tint.
 *
 * A plain component (no hooks), so server and client pages share it. It is kept
 * free of Moving specifics so the pattern can be lifted into the taste kit.
 */
import type { ReactNode } from "react";
import Link from "next/link";

import "./section-header.css";

export type SectionHeaderAction = {
  href: string;
  label: string;
  /** Say more than the visible word when "Add" alone is ambiguous. */
  ariaLabel?: string;
};

export function SectionHeader({
  id,
  title,
  as: Heading = "h2",
  glyph,
  count,
  countLabel,
  action,
  extraActions,
  sub,
  className,
}: {
  /** Goes on the heading; point the section's `aria-labelledby` at it. */
  id: string;
  title: ReactNode;
  as?: "h2" | "h3";
  /** A 20px decorative icon. Dropped first on very narrow phones. */
  glyph?: ReactNode;
  /** A finished string or a number. Leave out while the total is unknown. */
  count?: number | string;
  /** The spoken count, with its noun and period: "9 moves this week". */
  countLabel?: string;
  action?: SectionHeaderAction;
  /** More destinations or controls; each must be at least 44×44. */
  extraActions?: ReactNode;
  /** One short line under the title. */
  sub?: ReactNode;
  className?: string;
}) {
  return (
    <div className={className ? `ledger ${className}` : "ledger"}>
      <div className="ledger-head">
        {glyph ? (
          <span className="ledger-glyph" aria-hidden="true">
            {glyph}
          </span>
        ) : null}
        <Heading className="ledger-title" id={id}>
          {title}
        </Heading>
        {count !== undefined ? (
          <span
            className="ledger-count"
            data-zero={count === 0 || count === "0" ? "" : undefined}
          >
            <span aria-hidden={countLabel ? "true" : undefined}>
              {typeof count === "number" ? count.toLocaleString("en-US") : count}
            </span>
            {countLabel ? <span className="sr-only">{countLabel}</span> : null}
          </span>
        ) : null}
        <span className="ledger-rule" aria-hidden="true" />
        {extraActions}
        {action ? (
          <Link
            className="ledger-action"
            href={action.href}
            prefetch={false}
            aria-label={action.ariaLabel}
          >
            {action.label}
            <span aria-hidden="true">›</span>
          </Link>
        ) : null}
      </div>
      {sub ? <p className="ledger-sub">{sub}</p> : null}
    </div>
  );
}
