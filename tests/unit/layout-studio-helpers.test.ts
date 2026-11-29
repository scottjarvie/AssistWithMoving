import { describe, expect, it } from "vitest";

import {
  autoEntityLabel,
  besidePlacementPoint,
  buildFitReport,
  clamp,
  defaultFeatureSize,
  degreesToRadians,
  displayLabel,
  editDraftOrthogonalOrigin,
  editDraftToOp,
  entityBounds,
  entityMetric,
  featureLocalToWorld,
  featureWorldToLocal,
  fencePostPositions,
  fitPlacementDimensions,
  fitPlacementLabel,
  footprintOverrideFromDimensions,
  groupFitIssuesByRoom,
  measurementLabel,
  midpoint,
  nearestWall,
  normalizeDegrees,
  parentPlacementAtPoint,
  placementCanvasLabel,
  placementDisplayLabel,
  placementEditDraftToOp,
  placementFootprint,
  placementMeasurementConfidence,
  placementMetric,
  planOpErrorMessage,
  pointInPolygon as studioPointInPolygon,
  pointInsidePlacement,
  pointNearPolygonStart,
  pointsAttribute,
  polygonCreateOp,
  radiansToDegrees,
  rectanglePoints,
  rotatePoint,
} from "@/components/layout-studio/plan-workspace-page";
import {
  pointInPolygon as sharedPointInPolygon,
  type Point,
} from "@/lib/plan-geometry";
import type { FitIssue } from "@/lib/plan-geometry/fit";
import type { WallDisplayName } from "@/lib/plan-geometry/naming";

type StudioEntity = Parameters<typeof entityBounds>[0][number];
type StudioPlacement = Parameters<typeof parentPlacementAtPoint>[1][number];
type StudioItem = Parameters<typeof buildFitReport>[0]["items"][number];
type StudioBoxRow = Parameters<typeof buildFitReport>[0]["boxes"][number];
type StudioLevel = Parameters<typeof polygonCreateOp>[1];
type StudioEditDraft = Parameters<typeof editDraftToOp>[0];
type StudioPlacementEditDraft = Parameters<typeof placementEditDraftToOp>[0];

function makeEntity(overrides: Partial<StudioEntity>): StudioEntity {
  return {
    _id: "entity_1",
    shortId: "E1",
    entityType: "wall",
    ...overrides,
  } as StudioEntity;
}

function makePlacement(overrides: Partial<StudioPlacement>): StudioPlacement {
  return {
    _id: "placement_1",
    shortId: "P1",
    x: 0,
    y: 0,
    rotationDeg: 0,
    zOrder: 1,
    locked: false,
    ...overrides,
  } as StudioPlacement;
}

// Axis-aligned square in screen coordinates (+x right, +y down).
const screenSquare: Point[] = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

const edgeCases: Array<[string, Point, boolean, boolean]> = [
  ["interior control", { x: 5, y: 5 }, true, true],
  ["exterior control", { x: 15, y: 5 }, false, false],
  ["left edge midpoint", { x: 0, y: 5 }, true, true],
  ["top edge midpoint", { x: 5, y: 0 }, true, true],
  ["right edge midpoint", { x: 10, y: 5 }, false, true],
  ["bottom edge midpoint", { x: 5, y: 10 }, false, true],
];

describe("Layout Studio pointInPolygon edge behavior", () => {
  it.each(edgeCases)(
    "pins %s for Layout Studio (half-open) vs shared plan-geometry (boundary-inclusive)",
    (_label, point, studioExpected, sharedExpected) => {
      expect(studioPointInPolygon(point, screenSquare)).toBe(studioExpected);
      expect(sharedPointInPolygon(point, screenSquare)).toBe(sharedExpected);
    },
  );
});

describe("Layout Studio pure geometry helpers", () => {
  it("computes entity bounds with empty fallback, margin, and minimum dimensions", () => {
    expect(entityBounds([])).toEqual({
      x: -96,
      y: -96,
      width: 384,
      height: 288,
    });

    expect(
      entityBounds([
        makeEntity({
          wall: { x1: 10, y1: 20, x2: 50, y2: 40, thicknessIn: 4, heightIn: 96 },
        }),
      ]),
    ).toEqual({
      x: -38,
      y: -28,
      width: 240,
      height: 180,
    });

    expect(
      entityBounds([
        makeEntity({
          entityType: "room",
          room: {
            points: [
              { x: 0, y: 0 },
              { x: 400, y: 0 },
              { x: 400, y: 300 },
              { x: 0, y: 300 },
            ],
          },
        }),
      ]),
    ).toEqual({
      x: -48,
      y: -48,
      width: 496,
      height: 396,
    });
  });

  it("checks polygon close proximity and finds the nearest wall within viewBox threshold", () => {
    const viewBox = { x: 0, y: 0, width: 1200, height: 900 };
    expect(pointNearPolygonStart({ x: 5, y: 0 }, [], viewBox)).toBe(false);
    expect(
      pointNearPolygonStart({ x: 8, y: 6 }, [{ x: 0, y: 0 }], viewBox),
    ).toBe(true);
    expect(
      pointNearPolygonStart({ x: 11, y: 0 }, [{ x: 0, y: 0 }], viewBox),
    ).toBe(false);

    const wallA = makeEntity({
      _id: "w1" as StudioEntity["_id"],
      shortId: "W1",
      wall: { x1: 0, y1: 0, x2: 120, y2: 0, thicknessIn: 4, heightIn: 96 },
    });
    const wallB = makeEntity({
      _id: "w2" as StudioEntity["_id"],
      shortId: "W2",
      wall: { x1: 0, y1: 12, x2: 120, y2: 12, thicknessIn: 4, heightIn: 96 },
    });

    expect(nearestWall({ x: 60, y: 4 }, [wallA, wallB], viewBox)).toBe(wallA);
    expect(nearestWall({ x: 60, y: 10 }, [wallA, wallB], viewBox)).toBe(wallB);
    expect(nearestWall({ x: 60, y: 40 }, [wallA, wallB], viewBox)).toBeNull();
  });

  it("handles point transforms, SVG formatting, feature coordinate frames, and math helpers", () => {
    const rotated = rotatePoint({ x: 10, y: 0 }, { x: 0, y: 0 }, 90);
    expect(rotated.x).toBeCloseTo(0, 6);
    expect(rotated.y).toBeCloseTo(10, 6);

    expect(
      pointsAttribute([
        { x: 1, y: 2 },
        { x: 3.5, y: 4 },
      ]),
    ).toBe("1,2 3.5,4");
    expect(rectanglePoints({ x: 0, y: 0 }, { x: 10, y: 20 })).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 20 },
      { x: 0, y: 20 },
    ]);
    expect(midpoint({ x: 2, y: 4 }, { x: 10, y: 12 })).toEqual({ x: 6, y: 8 });
    expect(measurementLabel({ x: 0, y: 0 }, { x: 0, y: 24 }, "imperial")).toBe(
      `2' 0" @ 90deg`,
    );
    expect(measurementLabel({ x: 0, y: 0 }, { x: 39.37, y: 0 }, "metric")).toBe(
      "1.00 m @ 0deg",
    );

    const feature = {
      x: 100,
      y: 50,
      rotationDeg: 90,
      featureKind: "counter" as const,
      widthIn: 48,
      depthIn: 24,
    };
    const world = featureLocalToWorld(feature, { x: 24, y: 12 });
    expect(world.x).toBeCloseTo(88, 6);
    expect(world.y).toBeCloseTo(74, 6);
    const backToLocal = featureWorldToLocal(feature, world);
    expect(backToLocal.x).toBeCloseTo(24, 6);
    expect(backToLocal.y).toBeCloseTo(12, 6);

    expect(defaultFeatureSize("stairs")).toEqual({
      widthIn: 42,
      depthIn: 96,
      heightIn: 96,
    });
    expect(defaultFeatureSize("sink")).toEqual({
      widthIn: 30,
      depthIn: 24,
      heightIn: 30,
    });
    expect(fencePostPositions(48)).toEqual([-24, 0, 24]);
    expect(fencePostPositions(12)).toEqual([-6, 6]);

    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-3, 0, 10)).toBe(0);
    expect(clamp(12, 0, 10)).toBe(10);
    expect(degreesToRadians(180)).toBeCloseTo(Math.PI, 6);
    expect(radiansToDegrees(Math.PI / 2)).toBeCloseTo(90, 6);
    expect(normalizeDegrees(-90)).toBe(270);
    expect(normalizeDegrees(450)).toBe(90);
  });
});

describe("Layout Studio placement, fit, and label helpers", () => {
  const item = {
    _id: "item_1",
    name: "Oak Credenza",
    dimensionsIn: { lengthIn: 60, widthIn: 20, heightIn: 32 },
    dimensionsConfidence: "high",
  } as StudioItem;
  const legacyMeasuredItem = {
    _id: "item_2",
    name: "Vintage Table",
    dimensionsIn: { lengthIn: 48, widthIn: 30, heightIn: 30 },
  } as StudioItem;
  const boxRow = {
    box: {
      _id: "box_1",
      code: "B-12",
      label: "Kitchen",
      dimensionsIn: { lengthIn: 18, widthIn: 18, heightIn: 16 },
    },
    itemCount: 4,
  } as StudioBoxRow;
  const itemsById = new Map<string, StudioItem>([
    [item._id, item],
    [legacyMeasuredItem._id, legacyMeasuredItem],
  ]);
  const boxesById = new Map<string, StudioBoxRow>([[boxRow.box._id, boxRow]]);

  it("resolves footprints, confidence, hit testing, and labels for placements", () => {
    const dresser = makePlacement({
      _id: "p_dresser" as StudioPlacement["_id"],
      shortId: "P1",
      templateKey: "dresser",
      x: 50,
      y: 50,
      zOrder: 1,
    });
    const topDresser = makePlacement({
      _id: "p_top" as StudioPlacement["_id"],
      shortId: "P2",
      footprintOverrideIn: { lengthIn: 40, widthIn: 20 },
      itemId: item._id,
      x: 50,
      y: 50,
      zOrder: 5,
    });
    const childPlacement = makePlacement({
      _id: "p_child" as StudioPlacement["_id"],
      shortId: "P3",
      parentPlacementId: dresser._id,
      templateKey: "nightstand",
      x: 50,
      y: 50,
      zOrder: 10,
    });

    expect(placementFootprint(dresser)).toEqual({
      lengthIn: 60,
      widthIn: 34,
      measured: true,
    });
    expect(placementFootprint(topDresser)).toEqual({
      lengthIn: 40,
      widthIn: 20,
      measured: true,
    });
    expect(placementFootprint({})).toEqual({
      lengthIn: 24,
      widthIn: 24,
      measured: false,
    });
    expect(footprintOverrideFromDimensions({ lengthIn: 40, widthIn: 20 })).toEqual({
      lengthIn: 40,
      widthIn: 20,
    });
    expect(footprintOverrideFromDimensions(undefined)).toBeUndefined();

    expect(placementMeasurementConfidence(dresser, itemsById)).toBe("medium");
    expect(placementMeasurementConfidence(topDresser, itemsById)).toBe("high");
    expect(
      placementMeasurementConfidence(
        makePlacement({ itemId: legacyMeasuredItem._id }),
        itemsById,
      ),
    ).toBe("medium");
    expect(
      placementMeasurementConfidence(
        makePlacement({ footprintOverrideIn: { lengthIn: 30, widthIn: 20 } }),
        itemsById,
      ),
    ).toBe("manual");
    expect(placementMeasurementConfidence(makePlacement({}), itemsById)).toBe(
      "none",
    );

    expect(placementCanvasLabel(dresser, itemsById)).toBe("Dresser");
    expect(placementCanvasLabel(topDresser, itemsById)).toBe("Oak Credenza");
    expect(placementDisplayLabel(dresser)).toBe("P1 — Dresser");
    expect(placementDisplayLabel(topDresser)).toBe("P2 — Placement");
    expect(placementMetric(dresser, "imperial")).toBe(`5' 0" x 2' 10"`);
    expect(placementMetric(makePlacement({}), "imperial")).toBe(
      `2' 0" x 2' 0" estimate`,
    );

    expect(pointInsidePlacement({ x: 50, y: 50 }, dresser)).toBe(true);
    expect(pointInsidePlacement({ x: 200, y: 200 }, dresser)).toBe(false);
    expect(
      parentPlacementAtPoint({ x: 50, y: 50 }, [
        dresser,
        topDresser,
        childPlacement,
      ]),
    ).toBe(topDresser);
    expect(besidePlacementPoint(dresser)).toEqual({ x: 116, y: 103 });
  });

  it("builds fit reports, resolves fit labels/dimensions, and groups issues by room", () => {
    const boxPlacement = makePlacement({
      _id: "p_box" as StudioPlacement["_id"],
      shortId: "P4",
      boxId: boxRow.box._id,
      x: 50,
      y: 50,
    });
    expect(fitPlacementLabel(boxPlacement, itemsById, boxesById)).toBe(
      "B-12 Kitchen",
    );
    expect(fitPlacementDimensions(boxPlacement, itemsById, boxesById)).toEqual({
      lengthIn: 18,
      widthIn: 18,
      heightIn: 16,
    });

    const room = makeEntity({
      _id: "r1" as StudioEntity["_id"],
      shortId: "R1",
      entityType: "room",
      name: "Bedroom",
      room: {
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
          { x: 0, y: 100 },
        ],
      },
    });
    const wall = makeEntity({
      _id: "w1" as StudioEntity["_id"],
      shortId: "W1",
      entityType: "wall",
      wall: { x1: 0, y1: 0, x2: 100, y2: 0, thicknessIn: 4, heightIn: 96 },
    });
    const door = makeEntity({
      _id: "o1" as StudioEntity["_id"],
      shortId: "O1",
      entityType: "opening",
      opening: {
        wallShortId: "W1",
        offsetAlongWallIn: 20,
        widthIn: 20,
        kind: "door",
        swing: "right",
      },
    });
    const wideBed = makePlacement({
      _id: "p_bed" as StudioPlacement["_id"],
      shortId: "P1",
      templateKey: "bed_king",
      x: 50,
      y: 50,
    });
    const nestedChild = makePlacement({
      _id: "p_nested" as StudioPlacement["_id"],
      shortId: "P2",
      parentPlacementId: wideBed._id,
      x: 50,
      y: 50,
    });

    const report = buildFitReport({
      entities: [room, wall, door],
      placements: [wideBed, nestedChild],
      items: [item],
      boxes: [boxRow],
    });

    expect(report.issues.map((issue) => issue.type)).toEqual(["doorFit"]);
    const grouped = groupFitIssuesByRoom(report.issues as FitIssue[]);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.[0]).toBe("Bedroom");
    expect(grouped[0]?.[1]).toHaveLength(1);
  });

  it("formats entity display labels, auto labels, and metrics", () => {
    const wallNames = new Map<string, WallDisplayName>([
      [
        "W1",
        {
          shortId: "W1",
          label: "North wall",
          copyLabel: "W1 — North wall",
          roomLabels: ["Bedroom"],
        },
      ],
    ]);
    const wall = makeEntity({
      shortId: "W1",
      entityType: "wall",
      wall: { x1: 0, y1: 0, x2: 120, y2: 0, thicknessIn: 4, heightIn: 96 },
    });
    const room = makeEntity({
      shortId: "R2",
      entityType: "room",
      room: {
        points: [
          { x: 0, y: 0 },
          { x: 120, y: 0 },
          { x: 120, y: 144 },
          { x: 0, y: 144 },
        ],
      },
    });
    const feature = makeEntity({
      shortId: "F1",
      entityType: "feature",
      feature: {
        x: 0,
        y: 0,
        rotationDeg: 0,
        featureKind: "counter",
        widthIn: 48,
        depthIn: 24,
      },
    });

    expect(displayLabel(wall, wallNames)).toBe("W1 — North wall");
    expect(displayLabel(room, wallNames)).toBe("R2 — Room 2");
    expect(autoEntityLabel(feature, wallNames)).toBe("counter");
    expect(entityMetric(wall, "imperial")).toBe(`10' 0"`);
    expect(entityMetric(room, "imperial")).toBe("120 sq ft");
    expect(entityMetric(feature, "imperial")).toBe(`4' 0" x 2' 0"`);
    expect(entityMetric(makeEntity({ entityType: "annotation", wall: undefined }), "imperial")).toBeNull();
  });
});

describe("Layout Studio op builders and error parsing", () => {
  it("converts placement edit drafts to movePlacement ops and skips locked placements", () => {
    const unlocked = makePlacement({
      _id: "p1" as StudioPlacement["_id"],
      x: 10,
      y: 20,
      rotationDeg: 45,
      locked: false,
    });
    const locked = makePlacement({
      _id: "p2" as StudioPlacement["_id"],
      locked: true,
    });

    expect(
      placementEditDraftToOp({
        placement: locked,
        mode: "placementMove",
        origin: { x: 0, y: 0 },
        current: { x: 5, y: 5 },
      } as StudioPlacementEditDraft),
    ).toBeNull();

    expect(
      placementEditDraftToOp({
        placement: unlocked,
        mode: "placementMove",
        origin: { x: 10, y: 20 },
        current: { x: 25, y: 30 },
      } as StudioPlacementEditDraft),
    ).toEqual({
      type: "movePlacement",
      placementId: "p1",
      x: 25,
      y: 30,
      rotationDeg: 45,
    });

    expect(
      placementEditDraftToOp({
        placement: unlocked,
        mode: "placementRotate",
        current: { x: 20, y: 20 },
      } as StudioPlacementEditDraft),
    ).toEqual({
      type: "movePlacement",
      placementId: "p1",
      x: 10,
      y: 20,
      rotationDeg: 90,
    });
  });

  it("builds polygon create ops, orthogonal draft origins, and entity update ops", () => {
    const level = { _id: "level_1" } as StudioLevel;
    const pts = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ];

    expect(polygonCreateOp("zone", level, pts, "patio")).toEqual({
      type: "createEntity",
      entity: {
        levelId: "level_1",
        entityType: "zone",
        zone: { points: pts, zoneKind: "patio" },
      },
    });
    expect(polygonCreateOp("roomPolygon", level, pts, "patio")).toEqual({
      type: "createEntity",
      entity: {
        levelId: "level_1",
        entityType: "room",
        room: { points: pts },
      },
    });

    const wallEntity = makeEntity({
      _id: "w1" as StudioEntity["_id"],
      wall: { x1: 0, y1: 0, x2: 100, y2: 0, thicknessIn: 4, heightIn: 96 },
    });
    expect(
      editDraftOrthogonalOrigin({
        entity: wallEntity,
        mode: "wallStart",
        current: { x: 10, y: 10 },
      } as StudioEditDraft),
    ).toEqual({ x: 100, y: 0 });
    expect(
      editDraftToOp({
        entity: wallEntity,
        mode: "wallStart",
        current: { x: 99.5, y: 0 },
      } as StudioEditDraft),
    ).toBeNull();
    expect(
      editDraftToOp({
        entity: wallEntity,
        mode: "wallMove",
        origin: { x: 0, y: 0 },
        current: { x: 12, y: 24 },
      } as StudioEditDraft),
    ).toEqual({
      type: "updateEntity",
      entityId: "w1",
      patch: {
        wall: {
          x1: 12,
          y1: 24,
          x2: 112,
          y2: 24,
          thicknessIn: 4,
          heightIn: 96,
        },
      },
    });

    const roomEntity = makeEntity({
      _id: "r1" as StudioEntity["_id"],
      entityType: "room",
      wall: undefined,
      room: {
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
          { x: 0, y: 100 },
        ],
      },
    });
    expect(
      editDraftToOp({
        entity: roomEntity,
        mode: "roomVertex",
        vertexIndex: 2,
        current: { x: -20, y: 50 },
      } as StudioEditDraft),
    ).toBeNull();
    expect(
      editDraftToOp({
        entity: roomEntity,
        mode: "roomVertexInsert",
        vertexIndex: 1,
        current: { x: 50, y: -10 },
      } as StudioEditDraft),
    ).toEqual({
      type: "updateEntity",
      entityId: "r1",
      patch: {
        room: {
          points: [
            { x: 0, y: 0 },
            { x: 50, y: -10 },
            { x: 100, y: 0 },
            { x: 100, y: 100 },
            { x: 0, y: 100 },
          ],
        },
      },
    });

    const featureEntity = makeEntity({
      _id: "f1" as StudioEntity["_id"],
      entityType: "feature",
      wall: undefined,
      feature: {
        x: 50,
        y: 50,
        rotationDeg: 0,
        featureKind: "counter",
        widthIn: 48,
        depthIn: 24,
      },
    });
    expect(
      editDraftToOp({
        entity: featureEntity,
        mode: "featureResize",
        current: { x: 51, y: 70 },
      } as StudioEditDraft),
    ).toEqual({
      type: "updateEntity",
      entityId: "f1",
      patch: {
        feature: {
          x: 50,
          y: 50,
          rotationDeg: 0,
          featureKind: "counter",
          widthIn: 6,
          depthIn: 40,
        },
      },
    });

    const openingEntity = makeEntity({
      _id: "o1" as StudioEntity["_id"],
      entityType: "opening",
      wall: undefined,
      opening: {
        wallShortId: "W1",
        offsetAlongWallIn: 20,
        widthIn: 36,
        kind: "door",
        swing: "right",
      },
    });
    expect(
      editDraftToOp({
        entity: openingEntity,
        mode: "openingCenter",
        wall: { x1: 0, y1: 0, x2: 120, y2: 0 },
        current: { x: 5, y: 10 },
      } as StudioEditDraft),
    ).toEqual({
      type: "updateEntity",
      entityId: "o1",
      patch: {
        opening: {
          wallShortId: "W1",
          offsetAlongWallIn: 0,
          widthIn: 36,
          kind: "door",
          swing: "right",
        },
      },
    });
  });

  it("extracts JSON reason or falls back to plain message for plan op errors", () => {
    expect(
      planOpErrorMessage(new Error(JSON.stringify({ reason: "Wall too short" }))),
    ).toBe("Wall too short");
    expect(planOpErrorMessage(new Error("Network offline"))).toBe(
      "Network offline",
    );
    expect(planOpErrorMessage("unknown")).toBe(
      "Layout change could not be applied.",
    );
  });
});
