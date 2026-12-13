"use client";

import { usePathname } from "next/navigation";
import { IngestionCaptureForm } from "./ingestion-capture-form";
import { useMoveWorkspace } from "./move-workspace-context";

/** On /app the greeting comes first, so the launchpad places the box itself. */
export function WorkspaceCapture() {
  const path = usePathname();
  const { moveId } = useMoveWorkspace();
  if (
    !moveId ||
    !(
      path === "/app/dashboard" ||
      path === "/app/moves" ||
      path === `/app/moves/${moveId}` ||
      path === `/app/moves/${moveId}/capture`
    )
  )
    return null;
  return (
    <div className="px-4 pt-4 sm:px-6">
      <MoveCapture />
    </div>
  );
}

export function MoveCapture() {
  const { moveId, householdId, selectedMove } = useMoveWorkspace();
  if (!moveId || !householdId || !selectedMove) return null;
  return (
      <IngestionCaptureForm
        key={moveId}
        householdId={householdId}
        moveId={moveId}
        moveTitle={selectedMove.title || "Current move"}
      />
  );
}
