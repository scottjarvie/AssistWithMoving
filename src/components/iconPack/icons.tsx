import type { ReactNode } from "react";
import { accent, ink, soft } from "./roles";
import { siteGlyphsMoving } from "./site-icons-moving";

/*
 * Assist Icon Pack v2.0.0, slimmed to the glyphs Moving draws (Taste Lab 2.0
 * icon diet). This is build-time source only: `npm run icons:build` reads it
 * and writes src/components/icons/glyphs.generated.tsx. App code never imports
 * it. Add a Shared Core glyph back from assistwithlife when the subset needs it.
 */

export const starterGlyphs = {
  "photo-library": <>
    <path d="m5.5 5.3 12.7-2.5a1.9 1.9 0 0 1 2.2 1.5l1.9 10.2a2 2 0 0 1-.6 1.9" />
    <rect fill={soft} x="2" y="7.8" width="17.2" height="13.1" rx="2.4" />
    <circle fill={ink} stroke="none" cx="6.6" cy="12" r="1.45" />
    <path fill={accent} stroke="none" d="m4.1 18.8 3-3a1 1 0 0 1 1.4 0l1.1 1.1 3.4-4.2q.7-.9 1.5.1l2.6 3.6v2.4Z" />
  </>,
  "share-action": <>
    <path fill={soft} d="M7.3 9H5.8a2.4 2.4 0 0 0-2.4 2.4v7.5a2.4 2.4 0 0 0 2.4 2.4h12.4a2.4 2.4 0 0 0 2.4-2.4v-7.5A2.4 2.4 0 0 0 18.2 9h-1.5" />
    <path stroke={accent} strokeWidth="2.15" d="M12 15.4V2.6m-4 4 4-4 4 4" />
  </>,
  "copy-clipboard": <>
    <path d="M7.6 4.7a2.3 2.3 0 0 1 2.3-2.3h8.7a2.3 2.3 0 0 1 2.3 2.3v9.6a2.3 2.3 0 0 1-2.3 2.3" />
    <rect fill={soft} x="3.1" y="6.9" width="13.2" height="14.7" rx="2.3" />
    <path stroke={accent} strokeWidth="1.95" d="M6.7 12h6m-6 4.3h4.15" />
  </>,
} satisfies Record<string, ReactNode>;

/** Moving's crafted site pack glyphs, keyed by their catalog slot ID. */
export const siteGlyphs: Readonly<Record<string, ReactNode>> = siteGlyphsMoving;

/** The crafted glyph for a kept Shared Core or Moving slot, or null otherwise. */
export function starterGlyph(id: string): ReactNode {
  if (Object.hasOwn(starterGlyphs, id)) return starterGlyphs[id as keyof typeof starterGlyphs];
  return Object.hasOwn(siteGlyphs, id) ? siteGlyphs[id] : null;
}
