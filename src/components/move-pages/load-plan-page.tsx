"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { LoadPlannerBoard } from "@/components/load-planner-board";
import { MoveOperationsNav } from "@/components/move-operations-nav";
import { MoveWorkspaceHeader } from "@/components/move-workspace-header";
import { TransportResourcesPanel } from "@/components/transport-resources-panel";
import { useMoveWorkspace } from "@/components/move-workspace-context";
export function LoadPlanWorkspacePage() {
  const { householdId, moveId, selectedMove } = useMoveWorkspace();
  const router = useRouter();
  useEffect(() => {
    function forwardLegacyLink() {
      if (moveId && window.location.hash === "#ai-planning-suggestions") {
        router.replace(
          `/app/moves/${moveId}/ai-review#ai-planning-suggestions`,
        );
      }
    }
    forwardLegacyLink();
    window.addEventListener("hashchange", forwardLegacyLink);
    return () => window.removeEventListener("hashchange", forwardLegacyLink);
  }, [moveId, router]);

  return (
    <div className="space-y-2 p-4 sm:p-6">
      <MoveWorkspaceHeader
        title="Load Plan"
        description="Trucks, trailers, movers, and helpers — what goes in each one, zone by zone, with capacity rollups."
      />
      <MoveOperationsNav />

      <LoadPlannerBoard
        householdId={householdId}
        moveId={moveId}
        trucks={
          <TransportResourcesPanel
            householdId={householdId}
            moveId={moveId}
            moveTitle={selectedMove?.title}
            moveType={selectedMove?.type}
          />
        }
      />
    </div>
  );
}
