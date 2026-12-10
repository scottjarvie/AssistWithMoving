import { parseOptionalNumber } from "@/lib/inventory-detail";

// Measurement-input parsing shared by the per-unit estimate editors and the
// rough-unit intake. Kept apart from movable-unit-intake so the default load
// planner view does not pull the paste parser and assistant prompts into its
// initial bundle.

export function positiveNumber(value: string) {
  const parsed = parseOptionalNumber(value);
  return typeof parsed === "number" && parsed > 0 ? parsed : undefined;
}

export function parsedDimensionsFromFields({
  lengthIn: lengthValue,
  widthIn: widthValue,
  heightIn: heightValue,
}: {
  lengthIn: string;
  widthIn: string;
  heightIn: string;
}) {
  const lengthIn = positiveNumber(lengthValue);
  const widthIn = positiveNumber(widthValue);
  const heightIn = positiveNumber(heightValue);
  if (!lengthIn && !widthIn && !heightIn) {
    return undefined;
  }
  return {
    ...(lengthIn ? { lengthIn } : {}),
    ...(widthIn ? { widthIn } : {}),
    ...(heightIn ? { heightIn } : {}),
  };
}
