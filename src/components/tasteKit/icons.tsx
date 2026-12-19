// assist-taste-kit-icons v0.3.0 sha256:6eb2f461a2549a3e06dd59840fe33c5b9d00f3107721130533820005f72710c7
// Synced from assistwithlife shared/taste-kit/icons.tsx. Do not edit here; change it upstream and re-sync.
import type { CSSProperties, ReactNode } from "react";

/**
 * The Taste Kit glyph set: universal icons only, drawn on lucide's 24px grid so they sit beside
 * lucide icons in Tailwind sites and replace hand-drawn ones in plain-CSS sites. Stroke width
 * follows `--icon-stroke` (1.75 by default) through the `.awk-icon` class.
 */
export const TASTE_ICONS_VERSION = "0.3.0";

const PATHS = {
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm9 16-4.35-4.35",
  sort: "M7 4v16m0 0-3-3m3 3 3-3M17 20V4m0 0-3 3m3-3 3 3",
  filter: "M4 5h16l-6 7.5V19l-4 1.5v-8L4 5Z",
  "view-table": "M4 5h16v14H4V5Zm0 5h16M4 15h16M10 5v14",
  "view-list": "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  "view-grid": "M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm9 0h7v7h-7v-7Z",
  plus: "M12 5v14M5 12h14",
  more: "M5.5 12h.01M12 12h.01M18.5 12h.01",
  share: "M12 3v12m0-12-4 4m4-4 4 4M6 11H5v10h14V11h-1",
  download: "M12 4v11m0 0-4-4m4 4 4-4M5 19h14",
  copy: "M9 9h11v11H9V9Zm-4 6H4V4h11v1",
  check: "m5 12.5 4.5 4.5L19 7",
  link: "M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1",
  expand: "m6 9 6 6 6-6",
  collapse: "m6 15 6-6 6 6",
  open: "M5 12h14m0 0-6-6m6 6-6 6",
  close: "M6 6l12 12M18 6 6 18",
  back: "m15 6-6 6 6 6",
  calendar: "M5 6h14v14H5V6Zm0 5h14M9 3v4m6-4v4",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4.5V12l3 2",
  camera: "M4 8h3.5L9 5.5h6L16.5 8H20v11H4V8Zm8 2.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z",
  image: "M4 5h16v14H4V5Zm0 11 4.5-4.5 4 4L15 13l5 4.5M15.5 9.5h.01",
  video: "M3.5 6.5h12v11h-12v-11Zm12 4 5-3v9l-5-3",
  mic: "M12 3.5a3 3 0 0 0-3 3V12a3 3 0 0 0 6 0V6.5a3 3 0 0 0-3-3ZM6 11.5a6 6 0 0 0 12 0M12 17.5V21",
  file: "M14 3.5H6.5v17h11V7L14 3.5Zm0 0V7h3.5",
  info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 8v5m0-8.5h.01",
  help: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-2.6 6.6a2.7 2.7 0 1 1 3.6 2.6c-.6.3-1 .8-1 1.5v.6m0 3h.01",
  person: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm-7 16a7 7 0 0 1 14 0",
  source: "M6 4h9l3 3v13H6V4Zm3 7h6M9 15h6",
  depth: "M12 4 3.5 8.5 12 13l8.5-4.5L12 4Zm-8.5 8L12 16.5 20.5 12M3.5 15.5 12 20l8.5-4.5",
  context: "M15.5 7.5 8.6 14.4a2 2 0 0 0 2.8 2.8l7-7a4 4 0 0 0-5.66-5.66l-7 7a6 6 0 0 0 8.49 8.49L19 15.2",
  send: "M12 19V5m0 0-6 6m6-6 6 6",
  theme: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 0v16",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2.5v2m0 15v2M2.5 12h2m15 0h2M5.3 5.3l1.4 1.4m10.6 10.6 1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4",
  moon: "M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z",
  feedback: "M5 5h14v11H9l-4 4V5Zm4 4h6m-6 3h4",
  settings: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm7.4 3a7.4 7.4 0 0 0-.1-1.3l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2.2-1.3L14.4 3h-4l-.4 2.4a7.6 7.6 0 0 0-2.2 1.3l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.6l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2.2 1.3l.4 2.4h4l.4-2.4a7.6 7.6 0 0 0 2.2-1.3l2.4 1 2-3.4-2-1.6c.1-.4.1-.9.1-1.3Z",
  archive: "M4 5h16v4H4V5Zm1 4v10h14V9M10 13h4",
  edit: "M5 19h3.5L19 8.5 15.5 5 5 15.5V19Zm8.5-12 3.5 3.5",
  pause: "M8 5h3v14H8V5Zm5 0h3v14h-3V5Z",
  play: "M7 4.5 19 12 7 19.5v-15Z",
} as const;

/** "ai" is Jack (Law 50) and "pro" is the diamond: both are drawn by their own component below. */
export type TasteIconName = keyof typeof PATHS | "ai" | "pro";
export const TASTE_ICON_NAMES = [...Object.keys(PATHS), "ai", "pro"] as TasteIconName[];

/** Filled glyphs read better solid at 12–20px; every other glyph is a stroke. */
const FILLED: ReadonlySet<string> = new Set(["play", "pause"]);

export function TasteIcon({
  name,
  size = 20,
  className,
  style,
}: {
  name: TasteIconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  if (name === "ai") return <AiMark size={nearestAiMarkSize(size)} tone="mono" decorative className={className} style={style} />;
  if (name === "pro") return <UniversalProDiamond size={size} decorative className={className} style={style} />;
  const filled = FILLED.has(name);
  return (
    <svg
      className={["awk-icon", className].filter(Boolean).join(" ")}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke={filled ? "none" : "currentColor"}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      style={style}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/**
 * The family's one Pro mark (Scott: "some sort of universally recognized pro icon… change the
 * color of it based on the site"). A faceted diamond in `currentColor`; `.awk-pro` tints it with
 * the site's accent ink, so every site shows the same shape in its own colour.
 */
export function UniversalProDiamond({
  size = 16,
  title = "Pro",
  decorative = false,
  withLabel = false,
  className,
  style,
}: {
  size?: number;
  title?: string;
  /** True when a visible word already says "Pro"; the glyph is then hidden from assistive tech. */
  decorative?: boolean;
  /** Show the word "Pro" beside the diamond. */
  withLabel?: boolean;
  className?: string;
  style?: CSSProperties;
}): ReactNode {
  const glyph = (
    <svg
      className="awk-pro-glyph"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
      role={decorative || withLabel ? undefined : "img"}
      aria-label={decorative || withLabel ? undefined : title}
      aria-hidden={decorative || withLabel ? true : undefined}
      focusable="false"
    >
      <path d="M7 4h10l4 5.5L12 20 3 9.5 7 4Z" fill="currentColor" fillOpacity="0.16" />
      <path d="M3 9.5h18M7 4l2.5 5.5L12 20l2.5-10.5L17 4M9.5 9.5 12 4l2.5 5.5" />
    </svg>
  );
  return (
    <span className={["awk-pro", className].filter(Boolean).join(" ")} style={style} data-awk-pro="">
      {glyph}
      {withLabel ? <span className="awk-pro-word">{title}</span> : null}
    </span>
  );
}

// =============================================================================================
// Jack, the family's one AI mark (Taste Law 50, kit 0.3.0)
// =============================================================================================

export type AiMarkSize = 16 | 20 | 24 | 32 | 48;
export type AiMarkTone = "color" | "mono";

/**
 * Jack's small drawings: the canonical head (Scott, r4-52) knocked out of one colour, each on its
 * own pixel grid so the eyes and grin stay open. The holes are real holes, so he takes any
 * background. From 24px up the canonical drawing is used as it is.
 */
const JACK_SMALL: Record<16 | 20, string> = {
  16: "M5 0h6a3 3 0 0 1 3 3v1h.7A1.3 1.3 0 0 1 16 5.3v1.4A1.3 1.3 0 0 1 14.7 8H14v1a3 3 0 0 1-3 3H9v3a1 1 0 0 1-2 0v-3H5a3 3 0 0 1-3-3V8h-.7A1.3 1.3 0 0 1 0 6.7V5.3A1.3 1.3 0 0 1 1.3 4H2V3a3 3 0 0 1 3-3ZM5 3.5v2a1 1 0 0 0 2 0v-2a1 1 0 0 0-2 0ZM9 4v1a1 1 0 0 0 2 0V4a1 1 0 0 0-2 0ZM5.1 8h5.8q.6 0 .5.6Q10.9 11 8 11T4.6 8.6Q4.5 8 5.1 8Z",
  20: "M6 0h8a4 4 0 0 1 4 4v1h.4A1.6 1.6 0 0 1 20 6.6v1.8a1.6 1.6 0 0 1-1.6 1.6H18v1a4 4 0 0 1-4 4h-3v4a1 1 0 0 1-2 0v-4H6a4 4 0 0 1-4-4v-1h-.4A1.6 1.6 0 0 1 0 8.4V6.6A1.6 1.6 0 0 1 1.6 5H2V4a4 4 0 0 1 4-4ZM6 4v3a1 1 0 0 0 2 0V4a1 1 0 0 0-2 0ZM12 4.5v2a1 1 0 0 0 2 0v-2a1 1 0 0 0-2 0ZM6.5 10h7q.7 0 .6.7Q13.6 14 10 14t-4.1-3.3Q5.8 10 6.5 10Z",
};

/** The canonical head with its ears joined on, and the eyes and grin cut out of it. */
const JACK_KNOCKOUT =
  "M45 13.5C56 12.5 70 12.5 81 13.5 92 14.4 98.6 20.4 99.7 31.5L99.9 36H104a6.5 6.5 0 0 1 6.5 6.5v11a6.5 6.5 0 0 1-6.5 6.5h-3.9L100 62C99.5 74 93 80.5 81 81.5 70 82.5 56 82.5 45 81.5 33 80.5 26.5 74 26 62l-.1-2H22a6.5 6.5 0 0 1-6.5-6.5v-11A6.5 6.5 0 0 1 22 36h4.1l.2-4.5C27.4 20.4 34 14.4 45 13.5ZM44 31v12a4.5 4.5 0 0 0 9 0V31a4.5 4.5 0 0 0-9 0ZM73 33.75v8.5a4.5 4.5 0 0 0 9 0v-8.5a4.5 4.5 0 0 0-9 0ZM46 57.5h34q2.5 0 2.2 2.5C81 69.5 73.5 75 63 75S45 69.5 43.8 60q-.3-2.5 2.2-2.5Z";

/** The canonical head in full colour, exactly as drawn in the family's `jack-head.svg`. */
function JackHead() {
  return (
    <>
      <rect className="awk-jack-ink" fill="#3f5bb8" x="15.5" y="36" width="16" height="24" rx="6.5" />
      <rect className="awk-jack-ink" fill="#3f5bb8" x="94.5" y="36" width="16" height="24" rx="6.5" />
      <path className="awk-jack-ink" fill="#3f5bb8" d="M45 13.5C56 12.5 70 12.5 81 13.5 93 14.5 99.5 21 100 33 100.5 42 100.5 53 100 62 99.5 74 93 80.5 81 81.5 70 82.5 56 82.5 45 81.5 33 80.5 26.5 74 26 62 25.5 53 25.5 42 26 33 26.5 21 33 14.5 45 13.5Z" />
      <rect className="awk-jack-face" fill="#fcfbf5" x="44" y="26.5" width="9" height="21" rx="4.5" />
      <rect className="awk-jack-face" fill="#fcfbf5" x="73" y="29.25" width="9" height="17.5" rx="4.5" />
      <path className="awk-jack-face" fill="#fcfbf5" d="M46 57.5h34q2.5 0 2.2 2.5C81 69.5 73.5 75 63 75S45 69.5 43.8 60q-.3-2.5 2.2-2.5Z" />
      <path className="awk-jack-tongue" fill="#e6c55c" d="M53 71.2q10-7 20 0-4.5 3.8-10 3.8t-10-3.8Z" />
    </>
  );
}

/** The drawing for any asked size: never below 16px, where his eyes would close. */
export function nearestAiMarkSize(size: number): AiMarkSize {
  return size < 18 ? 16 : size < 22 ? 20 : size < 28 ? 24 : size < 40 ? 32 : 48;
}

/**
 * The family's one AI mark (Scott: "jack will replace all instances where we have a little bot icon
 * representing that the ai did something"). At 16 and 20px he is one colour and takes the ink
 * around him; from 24px up he is in full colour, with `--awk-jack` swapping the blue. `tone`
 * overrides that from 24px up; below it there is no room for colour, so he is always mono.
 *
 * His chin sits three quarters of the way down every drawing: on a line of text the head stands on
 * the baseline and the cord hangs below it, like a descender. Use him only where an AI did, or will
 * do, the work, and never twice in one row.
 */
export function AiMark({
  size = 16,
  tone,
  title = "AI",
  decorative = false,
  className,
  style,
}: {
  size?: AiMarkSize;
  /** "color" from 24px up, "mono" (the ink around him) at 16 and 20. */
  tone?: AiMarkTone;
  /** His accessible name when no nearby word says whose work it is. */
  title?: string;
  /** True when a visible word beside him already says it; he is then hidden from assistive tech. */
  decorative?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const small = size === 16 || size === 20;
  const drawn: AiMarkTone = small ? "mono" : tone ?? "color";
  return (
    <svg
      className={["awk-icon awk-aimark", className].filter(Boolean).join(" ")}
      width={size}
      height={size}
      viewBox={small ? `0 0 ${size} ${size}` : "13 8 100 100"}
      fill="currentColor"
      fillRule={small ? "evenodd" : undefined}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : title}
      aria-hidden={decorative ? true : undefined}
      focusable="false"
      style={style}
      data-awk-ai={drawn}
      data-micro-jack={size === 16 ? "" : undefined}
    >
      {small ? (
        <path fillRule="evenodd" d={JACK_SMALL[size]} />
      ) : drawn === "mono" ? (
        <>
          <path d="M63 80v21" fill="none" stroke="currentColor" strokeWidth="7" strokeLinecap="round" />
          <path fillRule="evenodd" d={JACK_KNOCKOUT} />
        </>
      ) : (
        <>
          <path className="awk-jack-cord" d="M63 78v23" fill="none" stroke="#3f5bb8" strokeWidth="6" strokeLinecap="round" />
          <JackHead />
        </>
      )}
    </svg>
  );
}

/**
 * Jack plus a few words: "AI suggested", "Your AI's", "Marked by Claude". The words carry the
 * meaning, so Jack is decorative here. It replaces each site's own robot or spark pill.
 */
export function AiPill({
  label = "AI suggested",
  className,
  style,
}: {
  label?: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span className={["awk-aipill", className].filter(Boolean).join(" ")} style={style}>
      <AiMark size={16} decorative />
      <span>{label}</span>
    </span>
  );
}

/**
 * Jack's long form: his cord runs to a plug that seats in the site's own icon. For Connect your AI,
 * an empty Queue, a first-run card or the AI help page, at most once per page. The cord stretches
 * to the space it has; nothing else does, so the drawing keeps its line weight at every width.
 * 80px tall on phones, 96px from 640px up.
 */
export function JackPlug({
  siteIcon,
  siteName,
  title,
  decorative = false,
  className,
  style,
}: {
  /** The site's own icon: an svg or img that fills its square. */
  siteIcon: ReactNode;
  siteName?: string;
  /** Defaults to "Your AI, plugged into <siteName>". */
  title?: string;
  /** True when the heading beside it already says the same thing. */
  decorative?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      className={["awk-jackplug", className].filter(Boolean).join(" ")}
      style={style}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : title ?? `Your AI, plugged into ${siteName ?? "this site"}`}
      aria-hidden={decorative ? true : undefined}
    >
      <svg className="awk-jackplug-jack" viewBox="2 0 56 64" focusable="false" aria-hidden="true">
        <path className="awk-jackplug-cord" d="M30 40v8q0 11 13 11h15" />
        <g transform="translate(-6.5 -5) scale(.575)">
          <JackHead />
        </g>
      </svg>
      <svg className="awk-jackplug-run" viewBox="0 0 100 64" preserveAspectRatio="none" focusable="false" aria-hidden="true">
        <path className="awk-jackplug-cord" vectorEffect="non-scaling-stroke" d="M0 59C28 59 24 16 46 16 68 16 60 47 80 47 93 47 88 32 100 32" />
      </svg>
      <svg className="awk-jackplug-plug" viewBox="172 0 26 64" focusable="false" aria-hidden="true">
        <g transform="translate(183 32) rotate(90) scale(.27)">
          <path fill="currentColor" d="M-38-9h76q3 0 3 3V0a41 41 0 0 1-82 0v-6q0-3 3-3Z" />
          <path d="M-21-6v-38M21-6v-38" fill="none" stroke="currentColor" strokeWidth="18" strokeLinecap="round" />
        </g>
      </svg>
      <span className="awk-jackplug-site" aria-hidden="true">{siteIcon}</span>
    </div>
  );
}
