import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { ConvexError } from "convex/values";
import { canViewPhotoAssets } from "./photoVisibility";
import { assertAiRoom, assertPhotoTargets } from "../photos";
import { hasVerifiedRelayTransfer, targetMatches, uploadTarget, type UploadTarget } from "./aiUploadSession";

export async function assertUploadTarget(ctx: QueryCtx | MutationCtx, moveId: Id<"moves">, target?: UploadTarget) {
  try {
    await assertPhotoTargets(ctx, { moveId, ...uploadTarget(target) });
  } catch {
    throw new ConvexError({ code: "TARGET_NOT_FOUND", message: "Choose an active photo target in this move." });
  }
  await assertAiRoom(ctx, moveId, target?.room);
}

export function photoReadBack(photo: Doc<"itemPhotos"> | null, scope: {
  householdId: Id<"households">;
  moveId: Id<"moves">;
  target?: UploadTarget;
  sha256?: string;
  visibility?: { sensitivePhotos: boolean };
}) {
  if (!photo || (scope.visibility && !canViewPhotoAssets(photo, scope.visibility)) || photo.archivedAt !== undefined || photo.householdId !== scope.householdId ||
      photo.moveId !== scope.moveId || (scope.target && !targetMatches(photo, scope.target)) ||
      (scope.sha256 && photo.originalHash !== scope.sha256)) return null;
  return {
    verified: true as const, photoId: photo._id, moveId: photo.moveId, attachTo: uploadTarget(photo),
    sha256: photo.originalHash ?? null, sizeBytes: photo.sizeBytes ?? null, mimeType: photo.mimeType ?? null,
    derivativeStatus: photo.derivativeStatus ?? null,
  };
}

export async function currentUploadReceipt(ctx: QueryCtx | MutationCtx, session: Doc<"photoUploadSessions">, visibility: { sensitivePhotos: boolean }) {
  const readBack = session.completedPhotoId ? photoReadBack(await ctx.db.get(session.completedPhotoId), {
    ...session, visibility, target: uploadTarget(session), sha256: session.aiUpload?.sha256,
  }) : null;
  const bytesReceived = session.bytesReceived ?? (session.aiUpload?.transferred ? session.expectedSizeBytes : 0);
  const transferred = hasVerifiedRelayTransfer(session.aiUpload);
  const status = session.completedPhotoId ? (readBack ? "attached" : "attachment_unavailable")
    : session.status === "cancelled" ? (session.failureCode === "UPLOAD_SUPERSEDED" ? "superseded" : "cancelled")
    : session.failureCode === "UPLOAD_EXPIRED" || session.expiresAt <= Date.now() ? "expired"
    : session.aiUpload?.putState === "in_progress" ? "transferring"
    : session.aiUpload?.putState === "failed" || session.status === "failed" ? "transfer_failed"
    : transferred && (session.processingUntil ?? 0) > Date.now() ? "finishing"
    : transferred ? "put_received_awaiting_finish"
    : bytesReceived ? "receiving" : "awaiting_put";
  return {
    uploadSessionId: session._id, status, bytesReceived, transferred, readBack,
    expectedBytes: session.expectedSizeBytes, attachTo: uploadTarget(session),
  };
}
