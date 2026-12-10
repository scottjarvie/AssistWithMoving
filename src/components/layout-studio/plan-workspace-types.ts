import type { FunctionReturnType } from "convex/server";
import type { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { Point } from "@/lib/plan-geometry";
import type { PlacementDimensions } from "@/lib/plan-placements";
import type { PlanEntityInput } from "@/lib/plan-ops";
import type {
  StudioEditDraft,
  StudioPlacementEditDraft,
} from "@/lib/plan-geometry/studio";

export type PlanDocument = FunctionReturnType<
  typeof api.floorPlans.getActiveDocumentForMove
>;
export type ActivePlanDocument = NonNullable<PlanDocument>;
export type PlanEntity = ActivePlanDocument["entities"][number];
export type PlanLevel = ActivePlanDocument["levels"][number];
export type PlanPlacement = ActivePlanDocument["placements"][number];
export type PlanProposal = FunctionReturnType<
  typeof api.planOps.listProposals
>[number];
export type PlanAgentBatch = FunctionReturnType<
  typeof api.planOps.listRecentAgentBatches
>[number];
export type MoveItem = FunctionReturnType<typeof api.items.listForMove>[number];
export type MoveBoxRow = FunctionReturnType<
  typeof api.boxes.listForMove
>[number];
export type PlannedItem = FunctionReturnType<
  typeof api.plannedItems.listForMove
>[number];
export type UnderlayPhoto = ActivePlanDocument["underlayPhotos"][number];
export type PlacementTraySource =
  | {
      kind: "template";
      key: string;
      label: string;
      meta: string;
      category: string;
      room?: string;
      hasSize: boolean;
      templateKey: string;
      dimensions: PlacementDimensions;
    }
  | {
      kind: "item";
      key: string;
      label: string;
      meta: string;
      category: string;
      room?: string;
      hasSize: boolean;
      itemId: Id<"items">;
      dimensions?: PlacementDimensions;
    }
  | {
      kind: "box";
      key: string;
      label: string;
      meta: string;
      category: string;
      room?: string;
      hasSize: boolean;
      boxId: Id<"boxes">;
      dimensions?: PlacementDimensions;
    }
  | {
      kind: "planned";
      key: string;
      label: string;
      meta: string;
      category: string;
      room?: string;
      hasSize: boolean;
      plannedItemId: Id<"plannedItems">;
      dimensions?: PlacementDimensions;
    };
export type UnderlayCalibration = {
  levelId: Id<"planLevels">;
  points: Point[];
};

export type PlanScope = Pick<
  ActivePlanDocument["plan"],
  "householdId" | "moveId"
>;

export type OpeningKind = NonNullable<PlanEntityInput["opening"]>["kind"];
export type EditDraft = StudioEditDraft<PlanEntity>;
export type PlacementEditDraft = StudioPlacementEditDraft<PlanPlacement>;
export type ContainmentOffer =
  | {
      kind: "create";
      source: PlacementTraySource;
      point: Point;
      parent: PlanPlacement;
    }
  | {
      kind: "move";
      child: PlanPlacement;
      point: Point;
      parent: PlanPlacement;
    };
