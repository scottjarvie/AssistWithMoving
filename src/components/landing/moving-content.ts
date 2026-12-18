import type { MovingPrompt } from "./moving-prompts";

// Parts follow the current moving loop. Each carries one prompt to copy, shown
// on /features beside the part and together on /ai/ideas.
export const movingParts: readonly (MovingPrompt & {
  tags: string;
  ai: string;
  kept: string;
})[] = [
  {
    title: "Start the move",
    topic: "Places",
    tags: "Moves · Places",
    ai: "Helps frame where, when and why.",
    kept: "Move context, places and saved planning results.",
    level: 1,
    icon: "moving-checklist",
    prompt: "Set up my move: where from, where to, when, and what we still have to decide.",
  },
  {
    title: "Know what goes where",
    tags: "Items · Rooms",
    ai: "Helps organize belongings and estimates.",
    kept: "Rooms, owners, disposition, values and review flags.",
    level: 1,
    icon: "moving-inventory",
    prompt: "Which items still aren’t in a box, and which of them leave first?",
  },
  {
    title: "Pack and label",
    topic: "Pack",
    tags: "Boxes · Items",
    ai: "Suggests box contents and spots duplicates.",
    kept: "Box codes, contents and printable QR labels.",
    level: 2,
    icon: "moving-box",
    prompt: "Give these boxes short codes, list what is inside each one, and flag any duplicates.",
  },
  {
    title: "Plan the load",
    tags: "Loads · Boxes",
    ai: "Helps think through assignments and capacity.",
    kept: "Transport resources, trips, assignments and capacity warnings.",
    level: 3,
    icon: "moving-truck",
    prompt: "Split our boxes between the truck and the car. Keep personal and first-night things with us.",
  },
  {
    title: "Keep the proof",
    topic: "Papers",
    tags: "Evidence · Items",
    ai: "Helps organize photos and source checks.",
    kept: "Private photos, condition notes and supporting evidence.",
    level: 2,
    icon: "photo-library",
    prompt: "Which valuable items are missing a photo, a receipt or a serial number?",
  },
  {
    title: "Prepare a handoff",
    tags: "Packets · Evidence",
    ai: "Helps prepare documentation for the right recipient.",
    kept: "Scoped documentation profiles and packet exports.",
    level: 2,
    icon: "share-action",
    prompt: "Draft what belongs in a mover packet, and leave out private values.",
  },
  {
    title: "Pick up again",
    tags: "Moves · Queue",
    ai: "Returns to the context you have saved.",
    kept: "Questions, Queue work and saved results.",
    level: 2,
    icon: "moving-room",
    prompt: "What did we decide last time, what changed since, and what is still open?",
  },
];
export const movingKeeps = [
  ["Moves", "The dates, places and context for one move."],
  [
    "Places",
    "Origins, destinations and the spaces your belongings pass through.",
  ],
  ["Items", "Belongings with owners, disposition, values and evidence."],
  ["Boxes", "Short codes, contents and QR labels for packed belongings."],
  ["Loads", "Transport resources, trips and box assignments."],
  ["Evidence", "Private photos and source records connected to your move."],
  ["Packets", "Documentation scoped to the person receiving it."],
] as const;
