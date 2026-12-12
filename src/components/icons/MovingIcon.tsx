/**
 * @fileoverview One glyph from the Assist Icon Pack v2, drawn in Moving's
 * earth/route palette.
 *
 * Renders the same SVG as the pack's `PackIcon`, but only the glyphs listed in
 * `subset.json` exist, so a page ships a few hundred bytes of drawings instead
 * of all 380. It is a plain server-safe component (no hooks, no "use client"),
 * so on `/` the glyphs arrive as HTML and add no JavaScript. App code reaches
 * the pack only through here: `npm run check:icons` fails on a direct import.
 * Roles, palette and motion live in `./icon-pack.css` (imported by globals.css)
 * and the home stylesheet. Pattern: docs/design/icon-pack-adoption.md.
 */

import type { CSSProperties } from "react";

import { GLYPHS, STROKE_OVERRIDES, type MovingIconId } from "./glyphs.generated";

export type { MovingIconId } from "./glyphs.generated";

/**
 * Draw one subset glyph. Colours come from the `--icon-*` roles that
 * `.awm-pack-icon` sets; a surface can re-tune them through the
 * `--icon-pack-*` tokens (see the Connect band in icon-pack.css).
 *
 * Decorative by default. Pass `label` only when the icon carries meaning that
 * no adjacent text states.
 */
export function MovingIcon({ id, size = 24, label, className }: {
  id: MovingIconId;
  size?: number;
  label?: string;
  className?: string;
}) {
  const stroke = STROKE_OVERRIDES[id];
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width={size} height={size}
      fill="none" stroke="var(--icon-ink, currentColor)" strokeWidth="var(--icon-stroke-width, 1.5)"
      strokeLinecap="round" strokeLinejoin="round" focusable="false"
      role={label ? "img" : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : true}
      className={className ? `awm-pack-icon ${className}` : "awm-pack-icon"}
      data-icon={id}
      style={stroke === undefined ? undefined : ({ "--icon-stroke-width": stroke } as CSSProperties)}>
      {label && <title>{label}</title>}
      {GLYPHS[id]}
    </svg>
  );
}
