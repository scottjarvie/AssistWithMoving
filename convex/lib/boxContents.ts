import type { Doc, Id } from "../_generated/dataModel";

export function indexBoxContents(items: Doc<"items">[], memberships: Doc<"boxItems">[]) {
  const itemById = new Map(items.map((item) => [item._id, item]));
  const contentsByBox = new Map<Id<"boxes">, Array<{
    membership: Doc<"boxItems">;
    item: Doc<"items">;
  }>>();

  // by_move and by_box both order memberships by creation time within a box.
  for (const membership of memberships) {
    const item = itemById.get(membership.itemId);
    if (!item || item.deletedAt) continue;

    const entry = { membership, item };
    const contents = contentsByBox.get(membership.boxId);
    if (contents) contents.push(entry);
    else contentsByBox.set(membership.boxId, [entry]);
  }
  return contentsByBox;
}
