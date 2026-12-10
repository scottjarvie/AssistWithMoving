import { useMutation, useQuery } from "convex/react";
import { Check, Eye, RotateCw, X } from "lucide-react";

import { api } from "../../../convex/_generated/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { planOpErrorMessage } from "@/lib/plan-geometry/studio";
import type { ProposalPreview } from "@/lib/plan-proposals";
import type {
  ActivePlanDocument,
  PlanAgentBatch,
  PlanProposal,
} from "./plan-workspace-types";
import type { usePlanProposalPreview } from "./plan-proposal-preview";

export function PlanProposalReview({
  plan,
  proposals,
  proposalBusy,
  revertingBatchId,
  setProposalBusy,
  setRevertingBatchId,
  onError,
}: {
  plan: ActivePlanDocument["plan"];
  proposals: ReturnType<typeof usePlanProposalPreview>;
  proposalBusy: "apply" | "reject" | null;
  revertingBatchId: string | null;
  setProposalBusy: (value: "apply" | "reject" | null) => void;
  setRevertingBatchId: (id: string | null) => void;
  onError: (message: string | null) => void;
}) {
  const { activeProposal } = proposals;
  const revertBatchMutation = useMutation(api.planOps.revertBatch);
  const reviewProposalMutation = useMutation(api.planOps.reviewProposal);
  const rejectProposalMutation = useMutation(api.planOps.rejectProposal);
  const agentBatches = useQuery(api.planOps.listRecentAgentBatches, {
    householdId: plan.householdId,
    moveId: plan.moveId,
    planId: plan._id,
    limit: 5,
  });
  async function reviewActiveProposal(acceptedOpIndexes: number[]) {
    if (!activeProposal) {
      return;
    }
    setProposalBusy("apply");
    try {
      await reviewProposalMutation({
        householdId: plan.householdId,
        moveId: plan.moveId,
        planId: plan._id,
        proposalId: activeProposal.proposalId,
        acceptedOpIndexes,
      });
      onError(null);
    } catch (error) {
      onError(planOpErrorMessage(error));
    } finally {
      setProposalBusy(null);
    }
  }

  async function rejectActiveProposal() {
    if (!activeProposal) {
      return;
    }
    setProposalBusy("reject");
    try {
      await rejectProposalMutation({
        householdId: plan.householdId,
        moveId: plan.moveId,
        planId: plan._id,
        proposalId: activeProposal.proposalId,
      });
      onError(null);
    } catch (error) {
      onError(planOpErrorMessage(error));
    } finally {
      setProposalBusy(null);
    }
  }

  async function revertAgentBatch(batchId: string) {
    setRevertingBatchId(batchId);
    try {
      await revertBatchMutation({
        householdId: plan.householdId,
        moveId: plan.moveId,
        planId: plan._id,
        batchId,
      });
      onError(null);
    } catch (error) {
      onError(planOpErrorMessage(error));
    } finally {
      setRevertingBatchId(null);
    }
  }

  return (
    <div className="space-y-4">
      <ProposalReviewPanel
        proposals={proposals.pendingProposals}
        reviewedProposals={proposals.reviewedProposals}
        loading={proposals.loading}
        activeProposal={activeProposal}
        preview={proposals.activeProposalPreview}
        selectedOpIndexes={proposals.selectedProposalOpIndexes}
        busy={proposalBusy}
        onProposalChange={proposals.selectProposal}
        onSelectedOpIndexesChange={proposals.setSelectedProposalOpIndexes}
        onApplySelected={() =>
          reviewActiveProposal(proposals.selectedProposalOpIndexes)
        }
        onApplyAll={() =>
          reviewActiveProposal(proposals.acceptableProposalOpIndexes)
        }
        onReject={rejectActiveProposal}
      />
      <AgentBatchHistoryPanel
        batches={agentBatches ?? []}
        loading={agentBatches === undefined}
        revertingBatchId={revertingBatchId}
        onRevert={revertAgentBatch}
      />
    </div>
  );
}

function ProposalReviewPanel({
  proposals,
  reviewedProposals,
  loading,
  activeProposal,
  preview,
  selectedOpIndexes,
  busy,
  onProposalChange,
  onSelectedOpIndexesChange,
  onApplySelected,
  onApplyAll,
  onReject,
}: {
  proposals: PlanProposal[];
  reviewedProposals: PlanProposal[];
  loading: boolean;
  activeProposal: PlanProposal | null;
  preview: ProposalPreview | null;
  selectedOpIndexes: number[];
  busy: "apply" | "reject" | null;
  onProposalChange: (proposalId: string) => void;
  onSelectedOpIndexesChange: (indexes: number[]) => void;
  onApplySelected: () => void;
  onApplyAll: () => void;
  onReject: () => void;
}) {
  const acceptableIndexes =
    preview?.ops
      .filter((entry) => entry.status === "acceptable")
      .map((entry) => entry.index) ?? [];
  const selected = new Set(selectedOpIndexes);
  const selectedAcceptableCount = acceptableIndexes.filter((index) =>
    selected.has(index),
  ).length;
  const staleCount =
    preview?.ops.filter((entry) => entry.status === "stale").length ?? 0;

  function toggleOp(index: number, checked: boolean) {
    onSelectedOpIndexesChange(
      checked
        ? Array.from(new Set([...selectedOpIndexes, index])).sort(
            (a, b) => a - b,
          )
        : selectedProposalOpIndexesWithout(selectedOpIndexes, index),
    );
  }

  return (
    <section className="rounded-md border border-border p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Eye className="size-4" aria-hidden="true" />
            Agent proposals
          </h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {loading
              ? "Loading suggestions..."
              : proposals.length
                ? `${proposals.length} pending`
                : "No pending suggestions"}
          </p>
        </div>
        {proposals.length ? (
          <Badge variant="secondary">{proposals.length}</Badge>
        ) : null}
      </div>

      {proposals.length > 1 ? (
        <div className="mt-3 grid gap-2">
          {proposals.map((proposal) => (
            <Button
              key={proposal.proposalId}
              variant={
                activeProposal?.proposalId === proposal.proposalId
                  ? "secondary"
                  : "outline"
              }
              size="sm"
              className="justify-start"
              onClick={() => onProposalChange(proposal.proposalId)}
            >
              <span className="truncate">
                {proposal.agentLabel ?? "Layout agent"}
              </span>
              <Badge className="ml-auto" variant="outline">
                {proposal.ops.length}
              </Badge>
            </Button>
          ))}
        </div>
      ) : null}

      {activeProposal && preview ? (
        <div className="mt-4 space-y-3">
          <div>
            <div className="text-xs font-semibold">
              {activeProposal.agentLabel ?? "Layout agent"}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {formatProposalTime(activeProposal.createdAt)}
            </div>
            {activeProposal.reasoning ? (
              <p className="mt-2 line-clamp-4 text-xs leading-5 text-muted-foreground">
                {activeProposal.reasoning}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              size="xs"
              variant="outline"
              onClick={() => onSelectedOpIndexesChange(acceptableIndexes)}
              disabled={!acceptableIndexes.length || busy !== null}
            >
              Select all
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => onSelectedOpIndexesChange([])}
              disabled={!selectedOpIndexes.length || busy !== null}
            >
              Clear
            </Button>
            {staleCount ? (
              <Badge variant="destructive">{staleCount} stale</Badge>
            ) : null}
          </div>

          <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
            {preview.ops.map((entry) => {
              const isStale = entry.status === "stale";
              return (
                <label
                  key={`${activeProposal.proposalId}-${entry.index}`}
                  className={
                    isStale
                      ? "block rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs"
                      : "block rounded-md border border-border bg-background p-2 text-xs"
                  }
                >
                  <span className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-3.5 accent-primary"
                      checked={selected.has(entry.index)}
                      disabled={isStale || busy !== null}
                      onChange={(event) =>
                        toggleOp(entry.index, event.currentTarget.checked)
                      }
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium leading-4">
                        {entry.label}
                      </span>
                      {entry.staleReason ? (
                        <span className="mt-1 block leading-4 text-destructive">
                          {entry.staleReason}
                        </span>
                      ) : null}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Button
              size="sm"
              onClick={onApplySelected}
              disabled={!selectedAcceptableCount || busy !== null}
            >
              <Check className="size-4" aria-hidden="true" />
              {busy === "apply"
                ? "Applying..."
                : `Apply ${selectedAcceptableCount}`}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={onApplyAll}
              disabled={!acceptableIndexes.length || busy !== null}
            >
              Apply all
            </Button>
            <Button
              className="col-span-2"
              size="sm"
              variant="destructive"
              onClick={onReject}
              disabled={busy !== null}
            >
              <X className="size-4" aria-hidden="true" />
              {busy === "reject" ? "Rejecting..." : "Reject proposal"}
            </Button>
          </div>
        </div>
      ) : null}

      {reviewedProposals.length ? (
        <details className="mt-4 rounded-md border border-border bg-muted/30 p-2">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold">
            <span>Reviewed history</span>
            <Badge variant="outline">{reviewedProposals.length}</Badge>
          </summary>
          <div className="mt-3 space-y-2">
            {reviewedProposals.slice(0, 6).map((proposal) => (
              <div
                key={proposal.proposalId}
                className="rounded-md border border-border bg-background p-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold">
                      {proposal.agentLabel ?? "Layout agent"}
                    </div>
                    <div className="mt-1 text-[11px] text-muted-foreground">
                      {proposal.ops.length} ops /{" "}
                      {formatProposalTime(
                        proposal.reviewedAt ?? proposal.updatedAt,
                      )}
                    </div>
                  </div>
                  <Badge
                    variant={
                      proposal.status === "rejected"
                        ? "destructive"
                        : "secondary"
                    }
                  >
                    {proposalStatusLabel(proposal)}
                  </Badge>
                </div>
                {proposal.status !== "rejected" ? (
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    {proposal.appliedOpIndexes?.length ?? 0} applied
                  </div>
                ) : null}
                {proposal.reasoning ? (
                  <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-muted-foreground">
                    {proposal.reasoning}
                  </p>
                ) : null}
              </div>
            ))}
            {reviewedProposals.length > 6 ? (
              <p className="text-[11px] text-muted-foreground">
                Showing latest 6 reviewed proposals.
              </p>
            ) : null}
          </div>
        </details>
      ) : null}
    </section>
  );
}

function selectedProposalOpIndexesWithout(indexes: number[], index: number) {
  return indexes.filter((value) => value !== index);
}

function proposalStatusLabel(proposal: PlanProposal) {
  switch (proposal.status) {
    case "applied":
      return "Applied";
    case "partiallyApplied":
      return "Partially applied";
    case "rejected":
      return "Rejected";
    default:
      return "Pending";
  }
}

function AgentBatchHistoryPanel({
  batches,
  loading,
  revertingBatchId,
  onRevert,
}: {
  batches: PlanAgentBatch[];
  loading: boolean;
  revertingBatchId: string | null;
  onRevert: (batchId: string) => void;
}) {
  return (
    <section className="rounded-md border border-border p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <RotateCw className="size-4" aria-hidden="true" />
            Recent agent changes
          </h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {loading
              ? "Loading activity..."
              : batches.length
                ? `${batches.length} direct batches`
                : "No direct agent changes"}
          </p>
        </div>
      </div>
      {batches.length ? (
        <div className="mt-3 space-y-2">
          {batches.map((batch) => (
            <div
              key={batch.batchId}
              className="rounded-md border border-border bg-background p-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold">
                    {batch.agentLabel ?? "API agent"}
                  </div>
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    {batch.opCount} ops / {formatProposalTime(batch.updatedAt)}
                  </div>
                  <div className="mt-1 truncate text-[11px] text-muted-foreground">
                    {shortBatchId(batch.batchId)}
                  </div>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => onRevert(batch.batchId)}
                  disabled={revertingBatchId !== null}
                >
                  {revertingBatchId === batch.batchId
                    ? "Reverting..."
                    : "Revert"}
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function formatProposalTime(createdAt: number) {
  return new Date(createdAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function shortBatchId(batchId: string) {
  return batchId.length > 28 ? `${batchId.slice(0, 25)}...` : batchId;
}
