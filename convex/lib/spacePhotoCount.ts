import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

type PhotoFields = Omit<Doc<"itemPhotos">, "_id" | "_creationTime">;
type PhotoLocation = Pick<PhotoFields, "moveId" | "spaceId" | "archivedAt">;

export async function countSpacePhotos(
  ctx: QueryCtx,
  space: Pick<Doc<"moveSpaces">, "_id" | "moveId">,
) {
  const photos = await ctx.db
    .query("itemPhotos")
    .withIndex("by_space_created", (q) => q.eq("spaceId", space._id))
    .collect();
  return photos.filter((photo) => photo.moveId === space.moveId && !photo.archivedAt).length;
}

async function adjustSpacePhotoCount(ctx: MutationCtx, photo: PhotoLocation, change: number) {
  if (!photo.spaceId || photo.archivedAt) return;

  const space = await ctx.db.get(photo.spaceId);
  // Until backfill, the source rows are authoritative. A missing count cannot
  // be initialized by applying a delta because the space may already have photos.
  if (space?.moveId === photo.moveId && space.photoCount !== undefined) {
    await ctx.db.patch(space._id, { photoCount: space.photoCount + change });
  }
}

export async function insertItemPhoto(ctx: MutationCtx, photo: PhotoFields) {
  const photoId = await ctx.db.insert("itemPhotos", photo);
  await adjustSpacePhotoCount(ctx, photo, 1);
  return photoId;
}

export async function patchItemPhoto(
  ctx: MutationCtx,
  photo: Doc<"itemPhotos">,
  patch: Partial<PhotoFields>,
) {
  await ctx.db.patch(photo._id, patch);
  const next = { ...photo, ...patch };
  if (
    photo.spaceId === next.spaceId &&
    photo.moveId === next.moveId &&
    Boolean(photo.archivedAt) === Boolean(next.archivedAt)
  ) return;

  await adjustSpacePhotoCount(ctx, photo, -1);
  await adjustSpacePhotoCount(ctx, next, 1);
}

export async function deleteItemPhoto(ctx: MutationCtx, photo: Doc<"itemPhotos">) {
  await ctx.db.delete(photo._id);
  await adjustSpacePhotoCount(ctx, photo, -1);
}
