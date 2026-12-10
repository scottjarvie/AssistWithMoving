import { useCallback, useEffect, useMemo, useState } from "react";
import { planOpErrorMessage } from "@/lib/plan-geometry/studio";
import { type PlanOp } from "@/lib/plan-ops";
import type { ActivePlanDocument, PlanProposal } from "./plan-workspace-types";

// Pending proposals already appear on the canvas before Review opens. Load
// the simulator on the first pending proposal and keep the review UI deferred.
export function usePlanProposalPreview(
  document: ActivePlanDocument,
  proposals: PlanProposal[] | undefined,
  onError: (message: string | null) => void,
) {
  const [requestedProposalId, setRequestedProposalId] = useState<string | null>(
    null,
  );
  const [proposalOpSelection, setProposalOpSelection] = useState<{
    proposalId: string;
    indexes: number[];
  } | null>(null);
  const [previewModule, setPreviewModule] = useState<
    typeof import("./plan-proposal-overlay") | null
  >(null);
  const simulate = previewModule?.simulatePlanProposal;
  const [simulationFailed, setSimulationFailed] = useState(false);
  const pendingProposals = useMemo(
    () => (proposals ?? []).filter((proposal) => proposal.status === "pending"),
    [proposals],
  );
  const reviewedProposals = useMemo(
    () => (proposals ?? []).filter((proposal) => proposal.status !== "pending"),
    [proposals],
  );
  const activeProposal =
    pendingProposals.find(
      (proposal) => proposal.proposalId === requestedProposalId,
    ) ??
    pendingProposals[0] ??
    null;
  const activeProposalOps = useMemo(
    () => (activeProposal ? (activeProposal.ops as PlanOp[]) : []),
    [activeProposal],
  );

  const hasPendingProposal = activeProposal !== null;
  useEffect(() => {
    if (!hasPendingProposal || simulate) {
      return;
    }

    let cancelled = false;
    void import("./plan-proposal-overlay")
      .then((module) => {
        if (!cancelled) {
          setPreviewModule(module);
          setSimulationFailed(false);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          onError(planOpErrorMessage(error));
          setSimulationFailed(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [hasPendingProposal, onError, simulate]);

  const activeProposalPreview = useMemo(
    () =>
      activeProposal && simulate
        ? simulate({
            plan: document.plan,
            entities: document.entities,
            placements: document.placements,
            ops: activeProposalOps,
          })
        : null,
    [
      activeProposal,
      activeProposalOps,
      document.entities,
      document.placements,
      document.plan,
      simulate,
    ],
  );
  const acceptableProposalOpIndexes = useMemo(
    () =>
      activeProposalPreview?.ops
        .filter((entry) => entry.status === "acceptable")
        .map((entry) => entry.index) ?? [],
    [activeProposalPreview],
  );
  const selectedProposalOpIndexes =
    activeProposal &&
    proposalOpSelection?.proposalId === activeProposal.proposalId
      ? proposalOpSelection.indexes
      : acceptableProposalOpIndexes;
  const setSelectedProposalOpIndexes = useCallback(
    (indexes: number[]) => {
      if (!activeProposal) {
        return;
      }
      setProposalOpSelection({
        proposalId: activeProposal.proposalId,
        indexes,
      });
    },
    [activeProposal],
  );
  const selectedProposalPreview = useMemo(() => {
    if (!activeProposal || !activeProposalPreview || !simulate) {
      return null;
    }
    const selected = new Set(selectedProposalOpIndexes);
    const selectedOps = activeProposalPreview.ops
      .filter(
        (entry) => selected.has(entry.index) && entry.status === "acceptable",
      )
      .map((entry) => entry.op);

    if (!selectedOps.length) {
      return null;
    }

    return simulate({
      plan: document.plan,
      entities: document.entities,
      placements: document.placements,
      ops: selectedOps,
    });
  }, [
    activeProposal,
    activeProposalPreview,
    document.entities,
    document.placements,
    document.plan,
    selectedProposalOpIndexes,
    simulate,
  ]);

  function selectProposal(proposalId: string) {
    setRequestedProposalId(proposalId);
    setProposalOpSelection(null);
  }

  return {
    pendingProposals,
    reviewedProposals,
    loading:
      proposals === undefined ||
      (hasPendingProposal && !simulate && !simulationFailed),
    activeProposal,
    activeProposalPreview,
    selectedProposalPreview,
    GhostOverlay: previewModule?.ProposalGhostOverlay,
    acceptableProposalOpIndexes,
    selectedProposalOpIndexes,
    selectProposal,
    setSelectedProposalOpIndexes,
  };
}
