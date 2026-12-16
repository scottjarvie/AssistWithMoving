/**
 * The packing manifest groups real boxes onto their destination rooms, counts
 * each room inline, and finds the boxes that need handling with the same
 * rules the server's mover packet uses.
 */
import { describe, expect, it } from "vitest";

import { buildMoverPacketPath } from "@/lib/mover-packet";
import {
  UNASSIGNED_ROOM_KEY,
  buildPackingManifest,
  manifestBoxState,
  manifestInputsFromBoxList,
  manifestRoomKey,
  matchesManifestFilter,
} from "@/lib/packing-manifest";
import { fixtureManifestInputs } from "../fixtures/packing-manifest";

describe("packing manifest", () => {
  it("maps box statuses onto the four manifest colours", () => {
    expect(["open", "packing"].map(manifestBoxState)).toEqual(["open", "open"]);
    expect(["sealed", "staged"].map(manifestBoxState)).toEqual(["packed", "packed"]);
    expect(manifestBoxState("loaded")).toBe("transit");
    expect(manifestBoxState("delivered")).toBe("arrived");
    expect(["missing", "damaged"].map(manifestBoxState)).toEqual(["exception", "exception"]);
  });

  it("keys rooms by their name, ignoring case and spacing", () => {
    expect(manifestRoomKey("Main  Bedroom ")).toBe("main-bedroom");
    expect(manifestRoomKey("main bedroom")).toBe("main-bedroom");
    expect(manifestRoomKey("Café")).toBe("cafe");
    expect(manifestRoomKey(undefined)).toBe(UNASSIGNED_ROOM_KEY);
    expect(manifestRoomKey("  ")).toBe(UNASSIGNED_ROOM_KEY);
    // A room literally called "No room" never collides with the unassigned block.
    expect(manifestRoomKey("No room")).not.toBe(UNASSIGNED_ROOM_KEY);
  });

  it("groups every box onto its destination room with inline counts", () => {
    const manifest = buildPackingManifest(fixtureManifestInputs());
    expect(manifest.rooms.map((room) => [room.name, room.total, room.ready, room.handling])).toEqual([
      ["Kitchen", 6, 4, 1],
      ["Main bedroom", 3, 3, 1],
      ["Office", 2, 2, 1],
      ["Nursery", 1, 0, 1],
      ["No room yet", 1, 0, 0],
    ]);
    expect(manifest.totals).toEqual({
      boxes: 13,
      rooms: 4,
      ready: 9,
      transit: 2,
      arrived: 2,
      handling: 4,
      unassigned: 1,
    });
    const kitchen = manifest.rooms[0];
    expect(kitchen.size).toBe("large");
    expect(manifest.rooms[1].size).toBe("wide");
    expect(manifest.rooms[2].size).toBe("unit");
    // Amber boxes lead their room, then codes in order.
    expect(kitchen.boxes.map((box) => box.code)).toEqual(["K-01", "K-02", "K-03", "K-04", "K-05", "K-06"]);
    expect(kitchen.boxes[0]).toMatchObject({ needsHandling: true, handling: ["fragile"], state: "packed" });
    expect(manifest.rooms.at(-1)).toMatchObject({ unassigned: true, key: UNASSIGNED_ROOM_KEY });
  });

  it("merges spellings of one room and skips archived boxes", () => {
    const manifest = buildPackingManifest([
      { id: "a", code: "A", status: "sealed", destinationRoom: "Den" },
      { id: "b", code: "B", status: "open", destinationRoom: " den " },
      { id: "c", code: "C", status: "archived", destinationRoom: "Den" },
      { id: "d", code: "D", status: "missing", destinationRoom: "Den" },
    ]);
    expect(manifest.rooms).toHaveLength(1);
    expect(manifest.rooms[0]).toMatchObject({ name: "Den", total: 3, ready: 1, handling: 1 });
  });

  it("filters by room and by needs handling", () => {
    const boxes = fixtureManifestInputs();
    const kitchen = boxes.filter((box) => matchesManifestFilter(box, { room: "kitchen" }));
    expect(kitchen.map((box) => box.code)).toEqual(["K-01", "K-02", "K-03", "K-04", "K-05", "K-06"]);
    const flagged = boxes.filter((box) => matchesManifestFilter(box, { handlingOnly: true }));
    expect(flagged.map((box) => box.code)).toEqual(["K-01", "B-12", "O-21", "N-31"]);
    expect(
      boxes.filter((box) => matchesManifestFilter(box, { room: "kitchen", handlingOnly: true })).map((box) => box.code),
    ).toEqual(["K-01"]);
    expect(
      boxes.filter((box) => matchesManifestFilter(box, { room: UNASSIGNED_ROOM_KEY })).map((box) => box.code),
    ).toEqual(["G-41"]);
  });

  it("derives handling flags from a box list's contents like the mover packet", () => {
    const item = {
      name: "Vase",
      status: "packed",
      condition: "good",
      disposition: "take",
      fragility: "high" as const,
      highValue: false,
      hazardousFlag: false,
      requiresPersonalTransport: false,
      planningDefaultKeys: ["firstNight"],
      needsReview: false,
      reviewFlags: [],
    };
    const [input] = manifestInputsFromBoxList([
      {
        box: { _id: "box_1", code: "V-1", status: "sealed", destinationRoom: "Hall", assignmentWarnings: ["over weight"] },
        contents: [{ item, membership: { quantity: 1 } }, null],
      },
    ]);
    expect(input).toMatchObject({ code: "V-1", flags: ["fragile", "first night"], warnings: ["over weight"] });
  });

  it("deep-links the mover packet to a room or to the amber filter", () => {
    expect(
      buildMoverPacketPath({ householdId: "h", moveId: "m", mode: "owner", room: "main-bedroom" }),
    ).toBe("/app/mover-packet?householdId=h&moveId=m&mode=owner&room=main-bedroom");
    expect(buildMoverPacketPath({ householdId: "h", moveId: "m", handlingOnly: true })).toBe(
      "/app/mover-packet?householdId=h&moveId=m&mode=movingCompany&focus=handling",
    );
  });
});
