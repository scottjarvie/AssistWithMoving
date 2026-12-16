/**
 * The packing manifest: every box grouped onto its destination room, the way a
 * floor plan reads on move day. Pure and data-only so the home, the move
 * summary, the Packets page and the printable mover packet all draw the same
 * rooms from the same rules (see `components/packing-manifest/`).
 *
 * Colours follow one meaning each: forest = packed or arrived, sky = in
 * transit, amber = needs handling, neutral outline = still open or no room yet.
 */
import {
  moverFlagsForItem,
  type MoverPacketItemInput,
} from "../../convex/lib/moverPacket";

export type ManifestBoxState =
  | "open"
  | "packed"
  | "transit"
  | "arrived"
  | "exception";

export type ManifestBoxInput = {
  id: string;
  code: string;
  status: string;
  room?: string | null;
  destinationRoom?: string | null;
  /** Handling flags from the box's contents ("fragile", "do not move" …). */
  flags?: readonly string[];
  /** Load-plan warnings and hard blocks. */
  warnings?: readonly string[];
};

export type ManifestBox = {
  id: string;
  code: string;
  state: ManifestBoxState;
  fromRoom?: string;
  handling: string[];
  needsHandling: boolean;
};

export type ManifestRoom = {
  key: string;
  name: string;
  /** Boxes with no destination room yet share one neutral block. */
  unassigned: boolean;
  boxes: ManifestBox[];
  total: number;
  /** Sealed, staged, loaded or delivered. */
  ready: number;
  arrived: number;
  handling: number;
  /** Floor-plan footprint: bigger rooms take more graph cells. */
  size: "unit" | "wide" | "large";
};

export type PackingManifest = {
  rooms: ManifestRoom[];
  totals: {
    boxes: number;
    rooms: number;
    ready: number;
    transit: number;
    arrived: number;
    handling: number;
    unassigned: number;
  };
};

/**
 * Boxes with no destination room. Named rooms always start with
 * `ROOM_KEY_PREFIX`, so no room name can ever produce this key.
 */
export const UNASSIGNED_ROOM_KEY = "none";
const ROOM_KEY_PREFIX = "r:";
export const MANIFEST_STATE_LABEL: Record<ManifestBoxState, string> = {
  open: "open",
  packed: "packed",
  transit: "in transit",
  arrived: "arrived",
  exception: "missing or damaged",
};

export function manifestBoxState(status: string): ManifestBoxState {
  switch (status) {
    case "sealed":
    case "staged":
    case "packed":
      return "packed";
    case "loaded":
      return "transit";
    case "delivered":
      return "arrived";
    case "missing":
    case "damaged":
      return "exception";
    default:
      return "open";
  }
}

function cleanRoom(value?: string | null) {
  const trimmed = value?.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Collision-proof key for a destination room: the room's own name, folded
 * only for case, spacing and Unicode form ("Main  Bedroom " and "main bedroom"
 * are one room; "Suite 1.2" and "Suite 1/2" stay two). It round-trips through
 * the packet URL (`room=`), so it never drops characters.
 */
export function manifestRoomKey(room?: string | null) {
  const name = cleanRoom(room);
  if (!name) return UNASSIGNED_ROOM_KEY;
  return `${ROOM_KEY_PREFIX}${name.normalize("NFC").toLowerCase()}`;
}

const READY: ReadonlySet<ManifestBoxState> = new Set([
  "packed",
  "transit",
  "arrived",
]);

function roomSize(total: number): ManifestRoom["size"] {
  if (total >= 6) return "large";
  if (total >= 3) return "wide";
  return "unit";
}

export function toManifestBox(input: ManifestBoxInput): ManifestBox {
  const state = manifestBoxState(input.status);
  const handling = Array.from(
    new Set([...(input.flags ?? []), ...(input.warnings ?? [])]),
  );
  return {
    id: input.id,
    code: input.code,
    state,
    fromRoom: cleanRoom(input.room),
    handling,
    needsHandling: handling.length > 0 || state === "exception",
  };
}

export function buildPackingManifest(
  inputs: readonly ManifestBoxInput[],
): PackingManifest {
  const rooms = new Map<string, ManifestRoom>();
  for (const input of inputs) {
    if (input.status === "archived") continue;
    const key = manifestRoomKey(input.destinationRoom);
    let room = rooms.get(key);
    if (!room) {
      room = {
        key,
        name: cleanRoom(input.destinationRoom) ?? "No room yet",
        unassigned: key === UNASSIGNED_ROOM_KEY,
        boxes: [],
        total: 0,
        ready: 0,
        arrived: 0,
        handling: 0,
        size: "unit",
      };
      rooms.set(key, room);
    }
    const box = toManifestBox(input);
    room.boxes.push(box);
    room.total += 1;
    if (READY.has(box.state)) room.ready += 1;
    if (box.state === "arrived") room.arrived += 1;
    if (box.needsHandling) room.handling += 1;
  }

  const ordered = Array.from(rooms.values())
    .map((room) => ({
      ...room,
      size: roomSize(room.total),
      boxes: room.boxes.sort(compareBoxes),
    }))
    .sort(
      (a, b) =>
        Number(a.unassigned) - Number(b.unassigned) ||
        b.total - a.total ||
        a.name.localeCompare(b.name),
    );

  const all = ordered.flatMap((room) => room.boxes);
  return {
    rooms: ordered,
    totals: {
      boxes: all.length,
      rooms: ordered.filter((room) => !room.unassigned).length,
      ready: all.filter((box) => READY.has(box.state)).length,
      transit: all.filter((box) => box.state === "transit").length,
      arrived: all.filter((box) => box.state === "arrived").length,
      handling: all.filter((box) => box.needsHandling).length,
      unassigned:
        ordered.find((room) => room.unassigned)?.total ?? 0,
    },
  };
}

/** Handling boxes first, then by code, so amber flags sit at the top of a room. */
function compareBoxes(a: ManifestBox, b: ManifestBox) {
  return (
    Number(b.needsHandling) - Number(a.needsHandling) ||
    a.code.localeCompare(b.code, undefined, { numeric: true })
  );
}

export type ManifestFilter = {
  room?: string | null;
  handlingOnly?: boolean;
};

/** Apply the room and "needs handling" filters to any box carrying its rooms. */
export function matchesManifestFilter(
  box: Pick<ManifestBoxInput, "destinationRoom" | "status" | "flags" | "warnings">,
  filter: ManifestFilter,
) {
  if (filter.room && manifestRoomKey(box.destinationRoom) !== filter.room) {
    return false;
  }
  if (filter.handlingOnly) {
    const state = manifestBoxState(box.status);
    const flagged =
      (box.flags?.length ?? 0) > 0 || (box.warnings?.length ?? 0) > 0;
    if (!flagged && state !== "exception") return false;
  }
  return true;
}

type ContentEntry = {
  item: Omit<MoverPacketItemInput, "quantity">;
  membership: { quantity: number };
} | null;

/**
 * The same handling flags the mover packet computes on the server, for pages
 * that already hold `boxes.listForMove` (box plus its contents).
 */
export function manifestInputsFromBoxList(
  rows: ReadonlyArray<{
    box: {
      _id: string;
      code: string;
      status: string;
      room?: string;
      destinationRoom?: string;
      assignmentWarnings?: string[];
      assignmentHardBlocks?: string[];
    };
    contents: ReadonlyArray<ContentEntry>;
  }>,
): ManifestBoxInput[] {
  return rows.map(({ box, contents }) => ({
    id: box._id,
    code: box.code,
    status: box.status,
    room: box.room,
    destinationRoom: box.destinationRoom,
    flags: Array.from(
      new Set(
        contents.flatMap((entry) =>
          entry
            ? moverFlagsForItem({
                ...entry.item,
                quantity: entry.membership.quantity,
              })
            : [],
        ),
      ),
    ),
    warnings: [
      ...(box.assignmentWarnings ?? []),
      ...(box.assignmentHardBlocks ?? []),
    ],
  }));
}
