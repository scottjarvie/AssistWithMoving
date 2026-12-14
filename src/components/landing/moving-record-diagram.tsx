import { MovingIcon, type MovingIconId } from "@/components/icons/MovingIcon";
import { MovingDrawing } from "./moving-drawings";

// Each part keeps its approved hand drawing; the pack glyph labels the record type.
const parts: readonly (readonly [string, MovingIconId])[] = [
  ["Places & rooms", "moving-room"],
  ["Items", "moving-inventory"],
  ["Cartons", "moving-box"],
  ["Loads", "moving-truck"],
  ["Evidence", "photo-library"],
  ["Packets", "share-action"],
];

export function MovingRecordDiagram() {
  return <div className="mt-4 rounded-xl border border-border bg-card p-3 sm:mt-8 sm:p-6">
    <div className="grid grid-cols-3 gap-3 text-center sm:grid-cols-6">
      {parts.map(([label, icon], i) => <div key={label} className="min-w-0">
        <div className="mx-auto max-w-28"><MovingDrawing kind={i} /></div>
        <span className="moving-part-label text-sm font-medium"><MovingIcon id={icon} size={18} />{label}</span>
      </div>)}
    </div>
    <svg viewBox="0 0 600 48" className="mx-auto mt-2 h-7 w-full sm:mt-3 sm:h-10 text-primary" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M60 2q0 18 80 18h160M540 2q0 18-80 18H300M300 2v38m-8-9 8 9 8-9" strokeLinecap="round" /></svg>
    <p className="text-center font-semibold">Your move record · Assist With Moving</p>
    <p className="text-center text-sm text-muted-foreground">Save context, decisions and finished results. Return when the plan changes.</p>
  </div>;
}
