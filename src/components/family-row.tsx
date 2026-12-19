"use client";

import { useFamilyRailEdge } from "@/components/tasteKit/TasteKit";
import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { familySites, lifeDirectory, type FamilySite } from "@/lib/family";

// The roster opener ships as a plain button; Radix Dialog/Popover behind
// FamilySurface load only when someone reaches for it (public pages carry
// this row in their footer, so it stays out of the first page load).
const loadSurface = () => import("@/components/family-surface");
const FamilySurface = lazy(() => loadSurface().then((module) => ({ default: module.FamilySurface })));

function luminance(hex: string) {
  const rgb = hex.match(/[a-f\d]{2}/gi)!.map(value => parseInt(value,16)/255).map(value => value <= .04045 ? value / 12.92 : ((value+.055)/1.055)**2.4);
  return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
}
function dotStyle(site: FamilySite): CSSProperties {
  const light = luminance(site.color);
  // Both the rail and roster backgrounds; neutral if either falls below 3:1.
  return {"--family-dot-light": (.80)/(light+.05) >= 3 ? site.color : "var(--muted-foreground)", "--family-dot-dark": (light+.05)/(.025+.05) >= 3 ? site.color : "var(--muted-foreground)"} as CSSProperties;
}
function SiteContent({site, roster = false}: {site: FamilySite; roster?: boolean}) {
  const current = site.slug === "moving";
  return <><span aria-hidden="true" style={dotStyle(site)} className={`family-dot ${site.status === "In design" ? "family-dot-hollow" : ""}`} /><span>{site.subject}{roster && <small>{current ? "you are here" : site.status === "In design" ? "in the works" : "live"}</small>}</span>{!roster && current && <small className="family-here">HERE</small>}{!roster && site.status === "In design" && <small>soon</small>}</>;
}
/** The blank start of the next entry: room for the fade without touching a name. */
const RAIL_TAIL = 8;

/**
 * The widest the rail may be so that, before anyone scrolls it, its last
 * visible entry shows its whole name instead of fading to one letter.
 */
export function wholeNameRailWidth(entryEnds: readonly number[], available: number) {
  const last = entryEnds.filter((end) => end + RAIL_TAIL <= available).at(-1);
  return last === undefined ? available : last + RAIL_TAIL;
}

export function FamilyRow() {
  const rail = useRef<HTMLUListElement>(null);
  useFamilyRailEdge(rail);
  const [overflow, setOverflow] = useState(true);
  useEffect(() => {
    const node = rail.current;
    if (!node) return;
    const measure = () => {
      node.style.maxWidth = "";
      // Zero-width/hidden rails have not proved that every entry is visible.
      if (node.clientWidth <= 0) return;
      const overflows = node.scrollWidth > node.clientWidth + 1;
      setOverflow(overflows);
      if (!overflows) return;
      const start = node.getBoundingClientRect().left - node.scrollLeft;
      const ends = Array.from(node.children, (entry) => entry.getBoundingClientRect().right - start);
      node.style.maxWidth = `${wholeNameRailWidth(ends, node.clientWidth)}px`;
    };
    measure();
    // Names change width when the web font replaces its fallback.
    void document.fonts?.ready.then(measure);
    if (typeof ResizeObserver === "undefined") return;
    // Watch the row, not the rail: measuring changes the rail's own width.
    const observer = new ResizeObserver(measure);
    observer.observe(node.parentElement ?? node);
    return () => observer.disconnect();
  }, []);
  return <nav aria-label="Assist With family" className="family-row awk-familyrail">
    <ul ref={rail} className="family-rail awk-familyrail-track" onFocusCapture={event => {
      if (event.target instanceof HTMLAnchorElement) event.target.scrollIntoView({block:"nearest",inline:"nearest"});
    }}>
      <li className="family-kicker">Assist With</li>
      {familySites.map(site => <li key={site.slug}>{site.slug === "moving" ? <span className="family-entry family-current" aria-current="page"><SiteContent site={site}/></span> : site.href ? <a className="family-entry" href={site.href}><SiteContent site={site}/></a> : <span className="family-entry"><SiteContent site={site}/></span>}</li>)}
      <li><a className="family-entry" href={lifeDirectory}>Life · all spaces</a></li>
    </ul>
    {overflow && <div className="family-pin awk-familyrail-all"><LazyRoster label={`All ${familySites.length}`} trigger={<>All {familySites.length}<ChevronDown aria-hidden="true" /></>} /></div>}
  </nav>;
}

function LazyRoster({ label, trigger }: { label: string; trigger: ReactNode }) {
  const [requested, setRequested] = useState(false);
  const opener = <Button size="icon-touch" variant="ghost" className="family-all" aria-label={label} aria-haspopup="dialog" aria-expanded={requested}
    onPointerEnter={() => void loadSurface()} onFocus={() => void loadSurface()} onTouchStart={() => void loadSurface()}
    onClick={() => setRequested(true)}>{trigger}</Button>;
  if (!requested) return opener;
  return <Suspense fallback={opener}><FamilySurface label={label} title={`Assist With · ${familySites.length} sites`} roster defaultOpen trigger={trigger}>
    {close => <div className="family-roster-grid">{familySites.map(site => site.slug === "moving" ? <span key={site.slug} className="family-entry family-current" aria-current="page"><SiteContent site={site} roster/></span> : site.href ? <a key={site.slug} href={site.href} className="family-entry" onClick={close}><SiteContent site={site} roster/></a> : <span key={site.slug} className="family-entry"><SiteContent site={site} roster/></span>)}<a className="family-entry family-life" href={lifeDirectory} onClick={close}>Life · all spaces</a></div>}
  </FamilySurface></Suspense>;
}
