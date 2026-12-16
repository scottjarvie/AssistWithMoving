import type { ReactNode } from "react";
import { accent, ink, soft } from "./roles";

/*
 * Moving's own site pack glyphs from Assist Icon Pack v2.0.0 (batch 3). Other
 * sites' glyphs were removed in the Taste Lab 2.0 icon diet; the full pack
 * lives in assistwithlife. Same grammar as the Shared Core: a 24x24 canvas,
 * rounded ink strokes over a soft fill, the accent on the meaningful part.
 */

// All ink and soft layers precede the accents, including inherited strokes.
const tile = <rect fill={soft} x="2.5" y="2.5" width="19" height="19" rx="6" />;

export const siteGlyphsMoving = {
  // Moving · parcel seams, room plans and delivery day
  "moving-box": <>
    <path fill={soft} d="M2.5 6.8 12 2.3l9.5 4.5v10.4L12 21.7l-9.5-4.5Z" />
    <path d="M2.6 6.8 12 11.3l9.4-4.5M12 11.3v10.4" />
    <path fill={accent} stroke="none" d="M6 8.4 15.8 4l3 1.4-9.7 4.8v4.7l-1.6-1.8-1.5.4Z" />
  </>,
  "moving-room": <>
    <path fill={soft} stroke="none" d="M3 3h18v18H3Z" />
    <path d="M11.5 21H3V3h18v18M3 12h6m3-9v5" />
    <path fill={soft} d="M11.5 21v-9.5A9.5 9.5 0 0 1 21 21" />
    <path fill={accent} stroke="none" d="M13.25 13.6a7.35 7.35 0 0 1 5.7 5.7h-5.7Z" />
  </>,
  "moving-inventory": <>
    <rect fill={soft} x="2" y="12.6" width="10" height="8.2" rx="1.3" />
    <rect fill={soft} x="12" y="12.6" width="10" height="8.2" rx="1.3" />
    <path d="M7 12.8v2.5m10-2.5v2.5" />
    <path fill={accent} stroke="none" d="M6.7 4.5Q6.7 3 8.2 3H11v3.1h2V3h2.8q1.5 0 1.5 1.5v6.3H6.7Z" />
  </>,
  "moving-label": <>
    <g transform="translate(1.6 1.55) scale(.87) rotate(-34 12 12)">
      <path fill={soft} d="M2.3 11.1 7.4 5.7h12.9q2 0 2 2v8.6q0 2-2 2H7.4l-5.1-5.4q-.8-.9 0-1.8Z" />
      <circle cx="7.2" cy="12" r="1.45" />
      <path fill={accent} stroke="none" d="M11 8.4h2.3v7.2H11Zm3.7 0h1.2v7.2h-1.2Zm2.5 0h2.3v7.2h-2.3Z" />
    </g>
  </>,
  "moving-fragile": <>
    <path fill={soft} d="M5.9 2.7h12.2L17.4 9a5.45 5.45 0 0 1-10.8 0Z" />
    <path d="M12 14v7m-4.6.2h9.2" />
    <path fill={accent} stroke="none" d="M8.1 7q2.3.7 4.4-.1t3.5-.5l-.5 2.4a3.54 3.54 0 0 1-7-.1Z" />
  </>,
  "moving-truck": <>
    <path fill={soft} d="M4 17.5H2V6q0-1.8 1.8-1.8H14v13.3H8m6-9.7h4.1q1.1 0 1.6 1l2.3 4.1v4.6h-1.6m-4.4 0h-2" />
    <path d="M14 12.9h7.9" />
    <path fill={ink} stroke="none" fillRule="evenodd" d="M9 18.3a2.9 2.9 0 1 1-5.8 0 2.9 2.9 0 1 1 5.8 0Zm-1.9 0a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z" />
    <path fill={ink} stroke="none" fillRule="evenodd" d="M21.1 18.3a2.9 2.9 0 1 1-5.8 0 2.9 2.9 0 1 1 5.8 0Zm-1.9 0a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z" />
    <path fill={accent} stroke="none" d="M4.3 8.1h2.9v2h1.5v-2h3v6.8H4.3Z" />
  </>,
  "moving-storage-unit": <>
    <path fill={soft} d="M2.4 21V8.1L12 2.6l9.6 5.5V21Z" />
    <path d="M6 21V9.5h12V21M6.1 13h11.8" />
    <path fill={accent} stroke="none" d="M7.8 15h3.4v1.6h1.6V15h3.4v4H7.8Z" />
  </>,
  "moving-checklist": <>
    <path fill={soft} d="M10.2 21H5q-2 0-2-2V5.5q0-2 2-2h11.6q2 0 2 2v5.8" />
    <path d="m6.1 8.4 1.2 1.2 2.3-2.7m2.4 1.5h3.4m-9.3 5.8 1.2 1.2 2.3-2.7" />
    <path fill={accent} stroke="none" d="M11.1 16.4 17 11.5l5.8 4.9-1.2 1V22H18v-3.6h-2V22h-3.7v-4.6Z" />
  </>,
  "moving-quote": <>
    <path fill={soft} d="M4.3 2.6h15.4v18.8l-3.85-2.3L12 21.4l-3.85-2.3-3.85 2.3Z" />
    <path d="M7.6 6.7h8.8m-8.8 3.6h4.7m2.9 0h1.2" />
    <rect fill={accent} stroke="none" x="7.2" y="13.3" width="9.6" height="3.1" rx="1.3" />
  </>,
  "moving-handoff": <>
    <path fill={soft} stroke="none" d="M4 9.4a8.8 8.8 0 0 1 15.8-1L15.9 10q-5.8-4-11.9-.6Z" />
    <path d="M4 9.4a8.8 8.8 0 0 1 15.8-1m.6-4.2-.2 4.7-4.4-.7M10 16h11.7m-2.2.2v4.2m-3.8-4.2v2.5" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M12.3 16.2a5.35 5.35 0 1 1-10.7 0 5.35 5.35 0 1 1 10.7 0Zm-6 0a1.35 1.35 0 1 1-2.7 0 1.35 1.35 0 1 1 2.7 0Z" />
  </>,
  "moving-donation": <>
    <path fill={soft} d="M4.3 12H19.7v7q0 2-2 2H6.3q-2 0-2-2Z" />
    <path d="M4.3 12 1.9 7.9M19.7 12l2.4-4.1M10 15.4h4" />
    <path fill={accent} stroke="none" d="M12 10.7C9.9 9.2 6.6 7 6.6 4.9c0-2.8 3.7-3.7 5.4-1.1 1.7-2.6 5.4-1.7 5.4 1.1 0 2.1-3.3 4.3-5.4 5.8Z" />
  </>,
  "moving-avatar-room": <>
    {tile}
    <path strokeWidth="1.35" d="M7 16.7V18m10-1.3V18M5.6 12q0-1.7 1.55-1.7T8.7 12v1.2h6.6V12q0-1.7 1.55-1.7T18.4 12v4.7H5.6Z" />
    <path fill={accent} stroke="none" d="M6.9 8.5q.1-2.7 2.7-2.7h4.8q2.6 0 2.7 2.7-2.9 0-3.2 3.1h-3.8q-.3-3.1-3.2-3.1Z" />
  </>,
  "moving-avatar-box": <>
    {tile}
    <path strokeWidth="1.4" d="M5.8 9.3 8 6.4h8l2.2 2.9V18H5.8ZM6 9.5h12" />
    <path fill={accent} stroke="none" d="M10.2 5.9h3.6v6.3L12 11l-1.8 1.2Z" />
    <rect fill={accent} stroke="none" x="8.6" y="13.7" width="6.8" height="2.5" rx=".6" />
  </>,
  "moving-avatar-mover": <>
    {tile}
    <path strokeWidth="1.35" d="M5.1 14.1h13.8v-2.5l-2.1-3h-3.4v5.3" />
    <circle fill={ink} stroke="none" cx="7.9" cy="17" r="1.65" />
    <circle fill={ink} stroke="none" cx="16.6" cy="17" r="1.65" />
    <rect fill={accent} stroke="none" x="4.9" y="6" width="7" height="6.5" rx="1.3" />
  </>,
} satisfies Record<string, ReactNode>;
