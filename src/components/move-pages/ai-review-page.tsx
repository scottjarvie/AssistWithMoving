"use client";

import { AiPlanningSuggestions } from "@/components/ai-planning-suggestions";
import { AiJobMonitor } from "@/components/ai-job-monitor";
import { AiPhotoIntake } from "@/components/ai-photo-intake";
import { AiReviewQueue } from "@/components/ai-review-queue";
import { AiTextIntake } from "@/components/ai-text-intake";
import { FeatureUnavailable } from "@/components/feature-unavailable";
import { MoveWorkspaceTabList } from "@/components/move-workspace-tab-list";
import { MoveOperationsNav } from "@/components/move-operations-nav";
import { MoveWorkspaceHeader } from "@/components/move-workspace-header";
import { useMoveWorkspace } from "@/components/move-workspace-context";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { useHashTab } from "@/components/use-hash-tab";
import { flagEnabled } from "@/lib/feature-flags";

const aiReviewTabHashes = {
  "#ai-planning-suggestions": "planning",
  "#ai-photo-intake": "photos",
  "#ai-review-queue": "queue",
  "#ai-text-intake": "text",
} as const;

const aiReviewTabs = [
  {
    value: "queue",
    label: "Queue",
    description:
      "Approve or reject pending AI proposals before they change move data.",
  },
  { value: "planning", label: "Load & estimates" },
  {
    value: "text",
    label: "Text intake",
    description:
      "Turn short notes into structured suggestions without reviewing photos.",
  },
  {
    value: "photos",
    label: "Photo intake",
    description:
      "Review photo-based suggestions after images are attached to the move.",
  },
  {
    value: "jobs",
    label: "Jobs",
    description:
      "Check review status and usage. Interrupted jobs are marked failed without an automatic retry.",
  },
];

export function AiReviewWorkspacePage() {
  const { householdId, moveId, featureFlags } = useMoveWorkspace();
  const aiPhotoIntakeEnabled = flagEnabled(featureFlags, "aiPhotoIntake", true);
  const [activeTab, setActiveTab] = useHashTab("queue", aiReviewTabHashes);

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <MoveWorkspaceHeader
        title="AI proposals"
        description="The optional deeper review — approve or reject AI proposals and run text/photo intake. Day-to-day, your captures live on the move's Queue."
      />
      <MoveOperationsNav />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="gap-4">
        <MoveWorkspaceTabList tabs={aiReviewTabs} activeValue={activeTab} />

        <TabsContent value="queue">
          <AiReviewQueue householdId={householdId} moveId={moveId} />
        </TabsContent>
        <TabsContent value="planning">
          <AiPlanningSuggestions householdId={householdId} moveId={moveId} />
        </TabsContent>
        <TabsContent value="text">
          <AiTextIntake householdId={householdId} moveId={moveId} />
        </TabsContent>
        <TabsContent value="photos">
          {aiPhotoIntakeEnabled ? (
            <AiPhotoIntake householdId={householdId} moveId={moveId} />
          ) : (
            <FeatureUnavailable
              title="AI photo intake disabled"
              description="Photo-based AI proposals are currently hidden by rollout controls. Existing photo review remains available."
            />
          )}
        </TabsContent>
        <TabsContent value="jobs">
          <AiJobMonitor householdId={householdId} moveId={moveId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
