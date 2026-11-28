import { describe, expect, it } from "vitest";

import { pointInPolygon as studioPointInPolygon } from "@/components/layout-studio/plan-workspace-page";
import {
  pointInPolygon as sharedPointInPolygon,
  type Point,
} from "@/lib/plan-geometry";

// Axis-aligned square in screen coordinates (+x right, +y down).
const screenSquare: Point[] = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

const cases: Array<[string, Point, boolean, boolean]> = [
  ["interior control", { x: 5, y: 5 }, true, true],
  ["exterior control", { x: 15, y: 5 }, false, false],
  ["left edge midpoint", { x: 0, y: 5 }, true, true],
  ["top edge midpoint", { x: 5, y: 0 }, true, true],
  ["right edge midpoint", { x: 10, y: 5 }, false, true],
  ["bottom edge midpoint", { x: 5, y: 10 }, false, true],
];

describe("Layout Studio pointInPolygon edge behavior", () => {
  it.each(cases)(
    "pins %s for Layout Studio (half-open) vs shared plan-geometry (boundary-inclusive)",
    (_label, point, studioExpected, sharedExpected) => {
      expect(studioPointInPolygon(point, screenSquare)).toBe(studioExpected);
      expect(sharedPointInPolygon(point, screenSquare)).toBe(sharedExpected);
    },
  );
});
