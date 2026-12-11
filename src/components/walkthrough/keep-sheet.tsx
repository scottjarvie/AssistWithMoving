"use client";

import { useMemo, useState } from "react";
import { Check } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type KeepTargets = {
  move: { id: string; label: string };
  spaces: { id: string; label: string }[];
  boxes: { id: string; label: string; room: string | null }[];
  items: { id: string; label: string; room: string | null }[];
};

type Kind = "move" | "space" | "box" | "item";
const KINDS: { kind: Kind; label: string }[] = [
  { kind: "move", label: "Move" },
  { kind: "space", label: "Room" },
  { kind: "box", label: "Box" },
  { kind: "item", label: "Item" },
];

/** Where kept frames go: the move itself, one of its rooms, a box, or an item. */
export function KeepSheet({ open, frameCount, targets, busy, onCancel, onConfirm }: {
  open: boolean;
  frameCount: number;
  targets: KeepTargets | undefined;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (recordId: string, dismissRemaining: boolean) => void;
}) {
  const [kind, setKind] = useState<Kind>("space");
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [dropRest, setDropRest] = useState(false);

  const options = useMemo(() => {
    if (!targets) return [];
    const all = kind === "move" ? [{ ...targets.move, room: null }]
      : kind === "space" ? targets.spaces.map((space) => ({ ...space, room: null }))
        : kind === "box" ? targets.boxes : targets.items;
    const needle = query.trim().toLowerCase();
    return (needle ? all.filter((option) => `${option.label} ${option.room ?? ""}`.toLowerCase().includes(needle)) : all).slice(0, 80);
  }, [targets, kind, query]);

  const selectedLabel = targets && chosen
    ? [targets.move, ...targets.spaces, ...targets.boxes, ...targets.items].find((option) => option.id === chosen)?.label
    : null;

  function reset() { setQuery(""); setChosen(null); setDropRest(false); }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) { reset(); onCancel(); } }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Keep {frameCount} {frameCount === 1 ? "frame" : "frames"}</DialogTitle>
          <DialogDescription>They become ordinary photos on what you choose. Label close-ups come along.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3 px-4">
          <div role="tablist" aria-label="Keep on" className="grid grid-cols-4 rounded-md border border-border p-0.5 text-sm">
            {KINDS.map((option) => (
              <button key={option.kind} role="tab" type="button" aria-selected={kind === option.kind}
                onClick={() => { setKind(option.kind); setChosen(option.kind === "move" ? targets?.move.id ?? null : null); setQuery(""); }}
                className={cn("min-h-10 rounded", kind === option.kind ? "bg-secondary font-medium" : "text-muted-foreground hover:text-foreground")}>
                {option.label}
              </button>
            ))}
          </div>

          {kind !== "move" ? (
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Find a ${kind === "space" ? "room" : kind}`}
              aria-label={`Find a ${kind === "space" ? "room" : kind}`} className="h-11" />
          ) : null}

          <ul role="listbox" aria-label="Choices" className="max-h-64 space-y-0.5 overflow-y-auto">
            {!targets ? <li className="px-2 py-3 text-sm text-muted-foreground">Loading…</li> : null}
            {targets && !options.length ? (
              <li className="px-2 py-3 text-sm text-muted-foreground">
                {query ? "Nothing matches." : kind === "space" ? "No rooms yet — keep on the move instead." : `No ${kind === "box" ? "boxes" : "items"} yet.`}
              </li>
            ) : null}
            {options.map((option) => (
              <li key={option.id} role="option" aria-selected={chosen === option.id}>
                <button type="button" onClick={() => setChosen(option.id)}
                  className={cn("flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-2 text-left text-sm", chosen === option.id ? "bg-secondary" : "hover:bg-muted")}>
                  <span className="min-w-0 truncate">{option.label}{option.room ? <span className="text-muted-foreground"> · {option.room}</span> : null}</span>
                  {chosen === option.id ? <Check aria-hidden className="size-4 shrink-0 text-primary" /> : null}
                </button>
              </li>
            ))}
          </ul>

          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={dropRest} onChange={(event) => setDropRest(event.target.checked)} className="size-4 accent-[var(--primary)]" />
            Drop the frames I didn&apos;t pick from this walk
          </label>
        </div>

        <DialogFooter className="sm:flex-row sm:justify-end">
          <Button variant="ghost" size="touch" onClick={() => { reset(); onCancel(); }}>Cancel</Button>
          <Button size="touch" disabled={!chosen || busy} onClick={() => { if (chosen) { onConfirm(chosen, dropRest); reset(); } }}>
            {busy ? "Keeping…" : selectedLabel ? `Keep on ${selectedLabel}` : "Keep"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
