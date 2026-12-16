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

export function moverPacketFilename(mode: MoverPacketMode) {
  return `assistwithmoving-mover-${mode}.csv`;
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
