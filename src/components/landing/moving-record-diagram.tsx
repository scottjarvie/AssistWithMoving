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
    {/* The bracket runs from the first part's centre to the last one's, so all six read as one record. */}
    <div aria-hidden="true" className="mx-auto mt-2 w-2/3 sm:mt-3 sm:w-5/6">
      <div className="h-3 rounded-b-2xl border-x-2 border-b-2 border-primary sm:h-4" />
      <svg viewBox="0 0 16 22" className="mx-auto h-5 w-4 text-primary sm:h-6" fill="none" stroke="currentColor" strokeWidth="2"><path d="M8 0v20m-6-6 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </div>
    <p className="text-center font-semibold">Your move record · Assist With Moving</p>
    <p className="text-center text-sm text-muted-foreground">Save context, decisions and finished results. Return when the plan changes.</p>
  </div>;
}
