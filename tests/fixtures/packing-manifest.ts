/**
 * A small, realistic move for the packing manifest and the mover packet:
 * four destination rooms, one box with no room yet, a few handling flags.
 * Built through the same pure rules the server uses (`convex/lib/moverPacket`).
 */
import {
  buildMoverReadinessChecklist,
  moverBoxExceptionLevel,
  type MoverPacketMode,
} from "../../convex/lib/moverPacket";
import type { MoverPacket } from "@/components/printable-mover-packet";

type FixtureBox = {
  code: string;
  status: string;
  room?: string;
  destinationRoom?: string;
  flags?: string[];
  warnings?: string[];
  truck?: boolean;
  contents?: Array<[string, number]>;
};

export const fixtureBoxes: FixtureBox[] = [
  { code: "K-01", status: "sealed", room: "Kitchen", destinationRoom: "Kitchen", flags: ["fragile"], truck: true, contents: [["Wine glasses", 12]] },
  { code: "K-02", status: "sealed", room: "Kitchen", destinationRoom: "Kitchen", truck: true, contents: [["Pans", 4]] },
  { code: "K-03", status: "packing", room: "Kitchen", destinationRoom: "Kitchen", contents: [["Spices", 20]] },
  { code: "K-04", status: "loaded", room: "Kitchen", destinationRoom: "Kitchen", truck: true, contents: [["Mixer", 1]] },
  { code: "K-05", status: "staged", room: "Pantry", destinationRoom: "Kitchen", truck: true, contents: [["Cans", 18]] },
  { code: "K-06", status: "open", room: "Kitchen", destinationRoom: "Kitchen" },
  { code: "B-11", status: "delivered", room: "Bedroom", destinationRoom: "Main bedroom", truck: true, contents: [["Lamps", 2]] },
  { code: "B-12", status: "sealed", room: "Bedroom", destinationRoom: "Main bedroom", flags: ["high value"], truck: true, contents: [["Jewelry box", 1]] },
  { code: "B-13", status: "delivered", room: "Bedroom", destinationRoom: "Main bedroom", truck: true },
  { code: "O-21", status: "sealed", room: "Office", destinationRoom: "Office", flags: ["do not move"], contents: [["Passports", 1]] },
  { code: "O-22", status: "loaded", room: "Office", destinationRoom: "Office", truck: true, contents: [["Monitor", 2]] },
  { code: "N-31", status: "packing", room: "Nursery", destinationRoom: "Nursery", flags: ["first night"], contents: [["Crib sheets", 3]] },
  { code: "G-41", status: "open", room: "Garage" },
];

export function fixtureManifestInputs() {
  return fixtureBoxes.map((box, index) => ({
    id: `box_${index}`,
    code: box.code,
    status: box.status,
    room: box.room,
    destinationRoom: box.destinationRoom,
    flags: box.flags ?? [],
    warnings: box.warnings ?? [],
  }));
}

/** A 144-character room name with no break opportunity (the reviewer's worst case). */
export const UNBROKEN_ARABIC_ROOM = "غرفةالنومالرئيسيةفيالطابقالثانيبجانبالشرفة".repeat(4).slice(0, 144);

/**
 * A bigger, harsher move: 99 boxes across every status, rooms whose names
 * differ only by punctuation, and (optionally) a 144-character unbroken
 * Arabic room. Kitchen holds exactly one box that needs handling (B-001).
 */
export function fixtureBigBoxes(count = 99, { arabicRoom = false } = {}): FixtureBox[] {
  const statuses = ["sealed", "loaded", "delivered", "packed", "open", "staged", "missing", "damaged"];
  const rooms = ["Suite 1.2", "Suite 1/2", "Office", "Nursery", arabicRoom ? UNBROKEN_ARABIC_ROOM : "Den"];
  return Array.from({ length: count }, (_, index) => {
    const code = `B-${String(index + 1).padStart(3, "0")}`;
    if (index === 0) {
      return { code, status: "sealed", room: "Origin", destinationRoom: "Kitchen", flags: ["fragile"], truck: true, contents: [["Glasses", 6]] };
    }
    if (index < 6) {
      return { code, status: ["sealed", "loaded", "delivered", "packed", "staged"][index - 1], room: "Origin", destinationRoom: "Kitchen", truck: true, contents: [["Pans", index]] };
    }
    const status = statuses[index % statuses.length];
    return {
      code,
      status,
      room: "Origin",
      destinationRoom: index % 17 === 0 ? undefined : rooms[index % rooms.length],
      flags: index % 5 === 0 ? ["fragile", "high value"] : undefined,
      warnings: index % 11 === 0 ? ["over weight"] : undefined,
      truck: index % 3 !== 0,
      contents: [["Towels", (index % 4) + 1]],
    };
  });
}

export function fixtureMoverPacket(
  mode: MoverPacketMode = "movingCompany",
  boxes: FixtureBox[] = fixtureBoxes,
): MoverPacket {
  const showContents = mode !== "loadCrew";
  const allBoxes = boxes.map((box, index) => {
    const flags = box.flags ?? [];
    const warnings = box.warnings ?? [];
    const assignedResource = box.truck ? "26 ft truck" : undefined;
    return {
      boxId: `box_${index}`,
      code: box.code,
      label: undefined,
      room: box.room,
      destinationRoom: box.destinationRoom,
      status: box.status,
      assignedResource,
      assignedZone: box.truck ? (index % 2 ? "Nose" : "Tail") : undefined,
      itemCount: (box.contents ?? []).reduce((sum, [, quantity]) => sum + quantity, 0),
      estimatedWeightLb: 20,
      estimatedVolumeCuFt: 1.5,
      flags,
      warnings,
      exceptionLevel: moverBoxExceptionLevel({ flags, warnings, assignedResource }),
      contents: showContents
        ? (box.contents ?? []).map(([name, quantity], item) => ({
            itemId: `item_${index}_${item}`,
            name,
            quantity,
            room: box.room,
            destinationRoom: box.destinationRoom,
            status: "packed",
            condition: "good",
            flags,
            private: undefined,
          }))
        : [],
    };
  });
  const summary = {
    boxCount: allBoxes.length,
    itemCount: allBoxes.reduce((sum, box) => sum + box.itemCount, 0),
    clearCount: allBoxes.filter((box) => box.exceptionLevel === "clear").length,
    attentionCount: allBoxes.filter((box) => box.exceptionLevel === "attention").length,
    blockerCount: allBoxes.filter((box) => box.exceptionLevel === "blocker").length,
    unassignedCount: allBoxes.filter((box) => !box.assignedResource).length,
  };
  const visibility = {
    contentsShown: showContents,
    privateFieldsShown: mode === "owner",
    valuesHidden: mode !== "owner",
    serialsHidden: mode !== "owner",
    privateNotesHidden: mode !== "owner",
  };
  const truckBoxes = allBoxes.filter((box) => box.assignedResource);
  return {
    mode,
    generatedAt: 1_765_000_000_000,
    move: { title: "Nashua move", origin: "Boston, MA", destination: "Nashua, NH", dateStart: "2027-07-15", dateEnd: "2027-07-18" },
    visibility,
    summary,
    readinessChecklist: buildMoverReadinessChecklist({
      mode,
      visibility,
      summary,
      counts: {
        boxesWithoutDestinationCount: allBoxes.filter((box) => !box.destinationRoom).length,
        boxesWithHandlingFlagsCount: allBoxes.filter((box) => box.flags.length).length,
        boxesWithWarningsCount: allBoxes.filter((box) => box.warnings.length).length,
        boxesNotHandoffReadyCount: allBoxes.filter((box) => ["open", "packing"].includes(box.status)).length,
      },
    }),
    sections: {
      resources: [
        {
          resourceId: "resource_truck",
          name: "26 ft truck",
          type: "truck",
          zones: [
            { zoneId: "resource_truck:any", name: "Any zone", boxes: truckBoxes.filter((box) => !box.assignedZone) },
            { zoneId: "zone_nose", name: "Nose", boxes: truckBoxes.filter((box) => box.assignedZone === "Nose") },
            { zoneId: "zone_tail", name: "Tail", boxes: truckBoxes.filter((box) => box.assignedZone === "Tail") },
          ],
        },
      ],
      unassigned: allBoxes.filter((box) => !box.assignedResource),
      attention: allBoxes.filter((box) => box.exceptionLevel !== "clear"),
      allBoxes,
    },
  } as unknown as MoverPacket;
}
