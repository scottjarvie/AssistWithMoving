"use client";

import { useQuery } from "convex/react";

import { api } from "../../../convex/_generated/api";
import { ClaimsCenterPanel } from "@/components/claims-center-panel";
import { DocumentationPacketBuilder } from "@/components/documentation-packet-builder";
import { FeatureUnavailable } from "@/components/feature-unavailable";
import { MoveManifestPanel } from "@/components/packing-manifest/move-manifest-panel";
import { MoveWorkspaceTabList } from "@/components/move-workspace-tab-list";
import { MoveOperationsNav } from "@/components/move-operations-nav";
import { MoveWorkspaceHeader } from "@/components/move-workspace-header";
import { useMoveWorkspace } from "@/components/move-workspace-context";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { useHashTab } from "@/components/use-hash-tab";
import { flagEnabled } from "@/lib/feature-flags";

const packetTabHashes = {
  "#claim-items": "claims",
  "#claim-metrics": "claims",
  "#claim-packets": "claims",
  "#claim-timeline": "claims",
  "#claims-center": "claims",
  "#documentation-packets": "builder",
  "#packet-configure": "builder",
  "#packet-exports": "builder",
  "#packet-share-links": "builder",
  "#packet-views": "builder",
} as const;

const packetTabs = [
  {
    value: "builder",
    label: "Builder",
    description:
      "Configure recipient packets, exports, share links, and privacy-scoped views.",
  },
  {
    value: "claims",
    label: "Claims",
    description:
      "Work claim items, timelines, and evidence without crowding packet setup.",
  },
];

export function PacketsWorkspacePage() {
  const { householdId, moveId, selectedMove, featureFlags } =
    useMoveWorkspace();
  const documentationPacketsEnabled = flagEnabled(
    featureFlags,
    "documentationPackets",
    true
  );
  const [activeTab, setActiveTab] = useHashTab("builder", packetTabHashes);
  const boxes = useQuery(
    api.boxes.listForMove,
    householdId && moveId ? { householdId, moveId } : "skip",
  );

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <MoveWorkspaceHeader
        title="Packets"
        description="Scoped documentation for each recipient — movers, employers, insurers, and your own full record — with privacy defaults applied."
      />
      <MoveOperationsNav />

      {householdId && moveId ? (
        <MoveManifestPanel
          householdId={householdId}
          moveId={moveId}
          boxes={boxes}
          title="Packet rooms"
          headingId="packet-manifest"
        />
      ) : null}

      <Tabs value={activeTab} onValueChange={setActiveTab} className="gap-4">
        <MoveWorkspaceTabList tabs={packetTabs} activeValue={activeTab} />

        <TabsContent value="builder">
          {documentationPacketsEnabled ? (
            <DocumentationPacketBuilder
              householdId={householdId}
              moveId={moveId}
              moveType={selectedMove?.type}
              selectedProfileTypes={selectedMove?.documentationProfileTypes ?? []}
            />
          ) : (
            <FeatureUnavailable
              title="Documentation packets disabled"
              description="Documentation packets aren't enabled for this household yet. They're being rolled out gradually — contact support if you need them now."
            />
          )}
        </TabsContent>
        <TabsContent value="claims">
          <ClaimsCenterPanel householdId={householdId} moveId={moveId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
