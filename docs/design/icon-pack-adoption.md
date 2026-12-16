# Assist Icon Pack v2.0.0 in Moving

Moving follows the fleet adoption (Plants #415, Finances #452). It ships only the glyphs Moving draws, server-rendered, in its own earth/route palette, with no change to cold JavaScript on `/`.

## Source (slimmed to Moving's own glyphs)

`src/components/iconPack/` started as an exact copy of Assist With Life's pack at `origin/main` `9f725882` (v2.0.0). The Taste Lab 2.0 icon diet (2026-12-16) slimmed it to the drawings Moving draws: Moving's 14 site glyphs (`site-icons-moving.tsx`) and the 3 Shared Core glyphs the subset uses (`icons.tsx`), with a matching `catalog.json`. Other sites' glyphs, `PackIcon`, `SmartAvatar` and the barrel were removed; `icon-pack-sync.json` records the slimmed files' checksums and says so. Regenerating from the slimmed source writes a byte-identical `glyphs.generated.tsx`.

To add a Shared Core or Moving glyph to the subset, copy its drawing and catalog slot from Assist With Life's pack, refresh the checksum record, then run `npm run icons:build`.

## Lean subset

App code never imports the pack source; only the generated subset ships.

1. [`src/components/icons/subset.json`](../../src/components/icons/subset.json) lists the ids Moving uses.
2. `npm run icons:build` reads the pack at build time and writes [`glyphs.generated.tsx`](../../src/components/icons/glyphs.generated.tsx) with only those glyphs.
3. [`MovingIcon`](../../src/components/icons/MovingIcon.tsx) renders them. It has no hooks and no `"use client"`, so on `/` the glyphs arrive as HTML. `id` is typed to the subset.

Subset (9): `moving-room`, `moving-inventory`, `moving-box`, `moving-truck`, `photo-library`, `share-action`, `moving-checklist`, `moving-fragile`, `copy-clipboard`.

`npm run check:icons` ([`scripts/icon-pack.mjs`](../../scripts/icon-pack.mjs)) runs in `npm run check` and as a step of Required CI. It fails closed if:

- the source isn't v2.0.0, a file differs from its SHA-256 record, or the folder holds a file the record doesn't name
- a subset id is unknown, uncrafted, listed twice or belongs to another site
- app code names a pack id the subset doesn't hold, or another site's id
- the generated file is stale
- anything under `src/` or `shared/` imports `iconPack` (static `import`/`export … from`, dynamic `import()` or `require()`)
- an icon tone falls below 3:1 on a surface it sits on, in Light or Dark

`tests/unit/icon-pack.test.ts` covers the same contract and the home render.

## Palette

Tokens in [`icon-pack.css`](../../src/components/icons/icon-pack.css), imported by `globals.css`:

| Token | Role | Light | Dark |
|---|---|---|---|
| `--icon-pack-ink` | outlines (the foreground) | `oklch(0.17 0.015 85)` | `oklch(0.955 0.006 95)` |
| `--icon-pack-accent` | sage route, the part that carries meaning | `oklch(0.45 0.1 156)` | `oklch(0.72 0.115 155)` |
| `--icon-pack-soft` | kraft wash behind | `oklch(0.94 0.035 80)` | `oklch(0.3 0.045 75)` |

The Connect band keeps one deep route green in both themes (`--connect-surface`, now used by its background too), with cream ink, amber accent and a lighter green wash. The checker measures ink and accent against background, card, secondary, muted and the wash in both themes, and against the Connect band. The lowest pair is Light accent on secondary, at 5.76:1.

Moving is still hard-locked to Dark (see the Site Guide); the Light tokens are ready for the light-mode switch and were previewed by removing `.dark`.

## Where glyphs appear on `/`

- **Record diagram:** each of the six parts labels its record type beside its approved hand drawing (glyph above the label on phones).
- **Example cards:** sample records are typed by glyph (carton, item, vehicle) instead of plain bullets. The same cards render on `/features`, `/faq`, `/ai` and in the on-demand ideas dialog, which don't all load the home stylesheet, so the row layout lives in utility classes on the elements themselves.
- **Reading links:** PCS moving (checklist) and Claims inventory (fragile).
- **Connect band:** the AI-connect glyph in the heading, which matters on phones where the band's drawing is hidden.
- **Copy a prompt:** a clipboard glyph in the disclosure.

The hand drawings stay; glyphs label, they don't replace.

## Motion

In [`home-drawn.css`](../../src/app/(marketing)/home-drawn.css), all inside `prefers-reduced-motion: no-preference`, moving only `translate`, `rotate` and `scale` for 150–200 ms:

- **Lift:** only under `(hover: hover) and (pointer: fine)`. Reading-link and prompt glyphs rise 2px and tilt −6°; record glyphs in an example card rise 1px; the Connect glyph tilts while its link is hovered.
- **Press:** `scale: 0.97` on real, enabled `<button>`s only (Copy, Ideas, FAQ actions). Links, including button-styled links, never press.

## Cost

Cold anonymous `/` production build, headless Chromium, 390×844 and 1280×800, Light and Dark: script count and JavaScript bytes are unchanged (0 B transferred, 0 B decoded). The HTML document grows by about 4 KiB gzipped, because the glyphs render as server markup. The ideas dialog, which loads only when someone opens it, already carried the example cards; it now also carries the subset glyphs.
