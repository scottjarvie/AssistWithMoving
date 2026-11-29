const explicitLooseMovableUnitTags = new Set([
  "movable-unit",
  "loose-item",
  "loose-movable-unit",
  "move-as-is",
]);

const largeMovableCategoryTerms = [
  "large movable unit",
  "furniture",
  "appliance",
  "exercise",
  "fitness",
  "workshop equipment",
  "yard equipment",
  "outdoor equipment",
  "sports equipment",
];

const largeMovableNameTerms = [
  "appliance",
  "armoire",
  "bike",
  "bicycle",
  "bookcase",
  "bookshelf",
  "cabinet",
  "chair",
  "chest",
  "couch",
  "desk",
  "dresser",
  "dryer",
  "elliptical",
  "freezer",
  "fridge",
  "futon",
  "ladder",
  "mattress",
  "mower",
  "piano",
  "planer",
  "refrigerator",
  "saw",
  "shelf",
  "shovel",
  "sofa",
  "table",
  "tool chest",
  "toolbox",
  "treadmill",
  "washer",
  "workbench",
];

export function isLooseMovableUnitTag(normalizedTag: string) {
  return explicitLooseMovableUnitTags.has(normalizedTag);
}

export function matchesLargeMovableCategory(normalizedText: string) {
  return largeMovableCategoryTerms.some((term) => normalizedText.includes(term));
}

export function matchesLargeMovableName(normalizedText: string) {
  return largeMovableNameTerms.some((term) => normalizedText.includes(term));
}

export function movableUnitQuantity(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : 1;
}
