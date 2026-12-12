"use client";

import { usePathname } from "next/navigation";
import { IngestionCaptureForm } from "./ingestion-capture-form";
import { useMoveWorkspace } from "./move-workspace-context";

export function WorkspaceCapture() {
  const path = usePathname();
  const { moveId, householdId, selectedMove } = useMoveWorkspace();
  if (
    !moveId ||
    !householdId ||
    !selectedMove ||
    !(
      path === "/app" ||
      path === "/app/dashboard" ||
      path === "/app/moves" ||
      path === `/app/moves/${moveId}` ||
      path === `/app/moves/${moveId}/capture`
    )
  )
    return null;
  return (
    <div className="px-4 pt-4 sm:px-6">
      <IngestionCaptureForm
        key={moveId}
        householdId={householdId}
        moveId={moveId}
        moveTitle={selectedMove.title || "Current move"}
      />
    </div>
  );
}
