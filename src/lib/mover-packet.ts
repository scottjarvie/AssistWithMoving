export type MoverPacketMode = "movingCompany" | "loadCrew" | "owner";

export function buildMoverPacketPath({
  householdId,
  moveId,
  mode = "movingCompany",
  room,
  handlingOnly,
}: {
  householdId: string;
  moveId: string;
  mode?: MoverPacketMode;
  /** A destination-room key from `manifestRoomKey`: the packet opens on that room. */
  room?: string | null;
  /** Open on the boxes that need handling. */
  handlingOnly?: boolean;
}) {
  const params = new URLSearchParams({ householdId, moveId, mode });
  if (room) params.set("room", room);
  if (handlingOnly) params.set("focus", "handling");
  return `/app/mover-packet?${params.toString()}`;
}

/**
 * The CSV name says what the copy covers: `…-owner.csv` for the whole packet,
 * `…-owner-kitchen-needs-handling.csv` for one room's handling boxes.
 */
export function moverPacketFilename(
  mode: MoverPacketMode,
  scope?: { roomName?: string | null; handlingOnly?: boolean },
) {
  const parts = [`assistwithmoving-mover-${mode}`];
  if (scope?.roomName) {
    const room = scope.roomName
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);
    parts.push(room || "room");
  }
  if (scope?.handlingOnly) parts.push("needs-handling");
  return `${parts.join("-")}.csv`;
}

/** The one-word mode name for the phone toolbar. */
export function moverModeShortLabel(mode: MoverPacketMode) {
  switch (mode) {
    case "movingCompany":
      return "Movers";
    case "loadCrew":
      return "Crew";
    case "owner":
      return "Owner";
  }
}

export function moverModeLabel(mode: MoverPacketMode) {
  switch (mode) {
    case "movingCompany":
      return "Moving company";
    case "loadCrew":
      return "Load crew";
    case "owner":
      return "Owner private";
  }
}
