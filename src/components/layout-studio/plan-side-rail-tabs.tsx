import { type ReactNode } from "react";
import { MoveWorkspaceTabList } from "@/components/move-workspace-tab-list";
import { useHashTab } from "@/components/use-hash-tab";
import { Tabs, TabsContent } from "@/components/ui/tabs";

type PlanSideRailTask = "inspect" | "place" | "review" | "blueprint";

const planSideRailTaskHashes = {
  "#layout-blueprint": "blueprint",
  "#layout-inspect": "inspect",
  "#layout-place": "place",
  "#layout-review": "review",
  "#layout-studio": "inspect",
} as const;

export function PlanSideRailTabs({
  review,
  inspect,
  blueprint,
  place,
}: {
  review: ReactNode;
  inspect: ReactNode;
  blueprint: ReactNode;
  place: ReactNode;
}) {
  const [activeTask, setActiveTask] = useHashTab<PlanSideRailTask>(
    "inspect",
    planSideRailTaskHashes,
  );

  return (
    <Tabs value={activeTask} onValueChange={setActiveTask} className="gap-4">
      <MoveWorkspaceTabList
        tabs={[
          { value: "inspect", label: "Inspect" },
          { value: "place", label: "Place" },
          { value: "review", label: "Review" },
          { value: "blueprint", label: "Blueprint" },
        ]}
      />

      <TabsContent value="inspect" id="layout-inspect">
        {inspect}
      </TabsContent>
      <TabsContent value="place" id="layout-place">
        {place}
      </TabsContent>
      <TabsContent value="review" id="layout-review">
        {review}
      </TabsContent>
      <TabsContent value="blueprint" id="layout-blueprint">
        {blueprint}
      </TabsContent>
    </Tabs>
  );
}

export function SideRailPanelFallback() {
  return (
    <div
      className="h-24 animate-pulse rounded-md border border-border bg-muted/40"
      aria-hidden="true"
    />
  );
}
