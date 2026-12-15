"use client";

import { MoveOperationsNav } from "@/components/move-operations-nav";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { MoveQuestionsPanel } from "@/components/move-questions-panel";
import { MovePlanningResultsPanel } from "@/components/move-planning-results-panel";
import { MoveWorkspaceTabList } from "@/components/move-workspace-tab-list";
import { MoveWorkspaceHeader } from "@/components/move-workspace-header";
import { PackingDebtDashboard } from "@/components/packing-debt-dashboard";
import { useMoveWorkspace } from "@/components/move-workspace-context";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { useHashTab } from "@/components/use-hash-tab";

const overviewTabHashes = {
  "#planning-results": "results",
  "#move-questions": "decisions",
  "#packing-debt": "readiness",
} as const;

const overviewTabs = [
  {
    value: "results",
    label: "Saved work",
    description:
      "Review decisions, estimates, plans, and source checks saved by your AI.",
  },
  {
    value: "decisions",
    label: "Decisions",
    description:
      "Answer unresolved move questions before they affect packing, estimates, or packets.",
  },
  {
    value: "readiness",
    label: "Readiness",
    description:
      "Review packing debt and move health when you need the big picture.",
  },
];

export function MoveOverviewPage() {
  const { householdId, moveId } = useMoveWorkspace();
  const [activeTab, setActiveTab] = useHashTab("decisions", overviewTabHashes);

  const router = useRouter();
  useEffect(() => {
    function forwardLegacyLink() {
      const hash = window.location.hash;
      if (
        moveId &&
        (hash === "#move-contacts" || hash === "#planning-defaults")
      ) {
        router.replace(`/app/moves/${moveId}/configure${hash}`);
      }
    }
    forwardLegacyLink();
    window.addEventListener("hashchange", forwardLegacyLink);
    return () => window.removeEventListener("hashchange", forwardLegacyLink);
  }, [moveId, router]);
  return (
    <div className="min-w-0 space-y-6 p-4 sm:p-6">
      <MoveWorkspaceHeader title="Questions" />
      <MoveOperationsNav />
      <Tabs value={activeTab} onValueChange={setActiveTab} className="min-w-0 gap-4">
        <MoveWorkspaceTabList tabs={overviewTabs} activeValue={activeTab} />

        <TabsContent value="results" className="min-w-0">
          <MovePlanningResultsPanel householdId={householdId} moveId={moveId} />
        </TabsContent>
        <TabsContent value="decisions" className="min-w-0">
          <MoveQuestionsPanel householdId={householdId} moveId={moveId} />
        </TabsContent>
        <TabsContent value="readiness" className="min-w-0">
          <PackingDebtDashboard householdId={householdId} moveId={moveId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
