import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlanWorkspacePage } from "@/components/layout-studio/plan-workspace-page";
import type {
  ActivePlanDocument,
  PlanAgentBatch,
  PlanLevel,
  PlanProposal,
} from "@/components/layout-studio/plan-workspace-types";
import {
  usePlanHistory,
  type ApplyPlanOpsResult,
  type PlanOp,
} from "@/lib/plan-ops";
import type { Id } from "../../convex/_generated/dataModel";
import { defaultPlanShortIdCounters } from "../../convex/lib/planValidators";

const convex = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  displayUrl: vi.fn(),
  apply: vi.fn(),
  revert: vi.fn(),
  review: vi.fn(),
  reject: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useQuery: convex.query,
  useMutation: convex.mutation,
  useAction: () => convex.displayUrl,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/app/moves/move/plan",
  useRouter: () => ({ replace: vi.fn() }),
}));

vi.mock("@/components/move-workspace-context", () => ({
  useOptionalMoveWorkspace: () => ({ moveId: "move" }),
  useMoveWorkspace: () => ({
    activeMoves: [],
    featureFlags: [{ key: "layoutStudio", enabled: true }],
    householdId: "household",
    moveId: "move",
  }),
}));

// Keep the workspace upload callback and calibration real. The upload control's
// transport is covered separately and needs a signed-in media backend.
vi.mock("@/components/photo-upload-control", () => ({
  PhotoUploadControl: ({
    onUploaded,
  }: {
    onUploaded: (photo: {
      photoId: string;
      width: number;
      height: number;
    }) => void;
  }) => (
    <button
      onClick={() =>
        onUploaded({ photoId: "blueprint", width: 120, height: 60 })
      }
    >
      Upload blueprint
    </button>
  ),
}));

const scope = {
  householdId: "household" as Id<"households">,
  moveId: "move" as Id<"moves">,
  planId: "plan" as Id<"floorPlans">,
};
const timestamps = { _creationTime: 0, createdAt: 0, updatedAt: 0 };
const ground: PlanLevel = {
  ...scope,
  ...timestamps,
  _id: "ground" as Id<"planLevels">,
  name: "Ground",
  levelType: "indoor",
  sortOrder: 0,
};
const yard: PlanLevel = {
  ...ground,
  _id: "yard" as Id<"planLevels">,
  name: "Yard",
  levelType: "outdoor",
  sortOrder: 1,
};
const entity = {
  ...scope,
  ...timestamps,
  locked: false,
  levelId: ground._id,
};
const placementId = "bed" as Id<"planPlacements">;
const initialDocument: ActivePlanDocument = {
  plan: {
    householdId: scope.householdId,
    moveId: scope.moveId,
    ...timestamps,
    _id: scope.planId,
    name: "Test destination",
    kind: "destination",
    status: "active",
    createdByUserId: "person" as Id<"users">,
    northAngleDeg: 0,
    defaultWallThicknessIn: 4,
    defaultCeilingHeightIn: 96,
    gridSnapIn: 1,
    shortIdCounters: defaultPlanShortIdCounters,
    nextSeq: 1,
  },
  levels: [ground, yard],
  entities: [
    {
      ...entity,
      _id: "room" as Id<"planEntities">,
      shortId: "R1",
      entityType: "room",
      name: "Bedroom",
      room: {
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
          { x: 0, y: 100 },
        ],
      },
    },
    {
      ...entity,
      _id: "wall" as Id<"planEntities">,
      shortId: "W1",
      entityType: "wall",
      wall: { x1: 0, y1: 0, x2: 100, y2: 0, thicknessIn: 4, heightIn: 96 },
    },
    {
      ...entity,
      _id: "door" as Id<"planEntities">,
      shortId: "O1",
      entityType: "opening",
      opening: {
        wallShortId: "W1",
        offsetAlongWallIn: 20,
        widthIn: 20,
        kind: "door",
        swing: "right",
      },
    },
  ],
  placements: [
    {
      ...entity,
      _id: placementId,
      shortId: "P1",
      templateKey: "bed_king",
      x: 50,
      y: 50,
      rotationDeg: 0,
      zOrder: 1,
    },
  ],
  underlayPhotos: [],
};

function batchResult(batchId: string): ApplyPlanOpsResult {
  return {
    batchId,
    created: { levelIds: [], entityIds: [], placementIds: [] },
  };
}

function canvasPoint(svg: HTMLElement, x: number, y: number) {
  const [left, top, width, height] = svg
    .getAttribute("viewBox")!
    .split(" ")
    .map(Number);
  return {
    pointerId: 1,
    clientX: ((x - left) * 1000) / width,
    clientY: ((y - top) * 1000) / height,
  };
}

function canvas(levelName = "Ground") {
  const svg = screen.getByRole("img", { name: `${levelName} plan` });
  // jsdom has no layout or pointer capture. Use a fixed viewport so real
  // pointer handlers still perform their usual viewBox coordinate conversion.
  vi.spyOn(svg, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 1000, 1000),
  );
  Object.defineProperty(svg, "setPointerCapture", {
    value: vi.fn(),
    configurable: true,
  });
  return svg;
}

function proposal(proposalId: string, ops: PlanOp[]): PlanProposal {
  return {
    ...timestamps,
    proposalId: proposalId as Id<"planProposals">,
    planId: scope.planId,
    moveId: scope.moveId,
    batchId: proposalId,
    agentLabel: proposalId,
    ops,
    status: "pending",
    reasoning: "Suggested layout changes",
    appliedOpIndexes: [],
    reviewedByUserId: undefined,
    reviewedAt: undefined,
    createdByApiKeyId: "agent-key" as Id<"apiKeys">,
  };
}

describe("Layout Studio workspace", () => {
  let currentDocument: ActivePlanDocument;
  let proposals: PlanProposal[];
  let batches: PlanAgentBatch[];

  beforeEach(() => {
    vi.resetAllMocks();
    currentDocument = initialDocument;
    proposals = [];
    batches = [];
    window.history.replaceState(null, "", "/app/moves/move/plan");
    convex.apply.mockImplementation(async ({ batchId }: { batchId: string }) =>
      batchResult(batchId),
    );
    convex.revert.mockResolvedValue(batchResult("reversal"));
    convex.displayUrl.mockResolvedValue({
      url: "https://example.test/blueprint.png",
    });
    convex.query.mockImplementation((query) => {
      switch (getFunctionName(query)) {
        case "floorPlans:getActiveDocumentForMove":
          return currentDocument;
        case "planOps:listProposals":
          return proposals;
        case "planOps:listRecentAgentBatches":
          return batches;
        default:
          return [];
      }
    });
    convex.mutation.mockImplementation((mutation) => {
      switch (getFunctionName(mutation)) {
        case "planOps:applyOps":
          return convex.apply;
        case "planOps:revertBatch":
          return convex.revert;
        case "planOps:reviewProposal":
          return convex.review;
        case "planOps:rejectProposal":
          return convex.reject;
        default:
          return vi.fn();
      }
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it("selects a placement, reports door fit, and commits a drag as one undoable batch", async () => {
    const user = userEvent.setup();
    render(<PlanWorkspacePage />);
    const svg = canvas();

    await user.click(screen.getByRole("button", { name: /Fit warnings/ }));
    expect(
      screen.getByRole("button", {
        name: /may not fit through any door of Bedroom/,
      }),
    ).toBeVisible();

    fireEvent.click(within(svg).getByText(/King bed/));
    expect(screen.getByText("1 selected")).toBeVisible();
    expect(
      await screen.findByRole("spinbutton", { name: "Placement X" }),
    ).toHaveValue(50);
    const handle = within(svg).getByRole("button", { name: "Move P1" });
    fireEvent.pointerDown(handle, canvasPoint(svg, 50, 50));
    fireEvent.pointerMove(svg, canvasPoint(svg, 160, 96));
    expect(convex.apply).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.pointerUp(svg, canvasPoint(svg, 160, 96));
    });
    expect(convex.apply).toHaveBeenCalledExactlyOnceWith({
      ...scope,
      batchId: expect.stringMatching(/^layout_/),
      ops: [
        { type: "movePlacement", placementId, x: 160, y: 96, rotationDeg: 0 },
      ],
    });

    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(convex.revert).toHaveBeenCalledExactlyOnceWith({
      ...scope,
      batchId: convex.apply.mock.calls[0][0].batchId,
    });
  });

  it("switches levels, resets the canvas viewport, and keeps the outdoor tools", async () => {
    const user = userEvent.setup();
    render(<PlanWorkspacePage />);
    const initialView = canvas().getAttribute("viewBox");
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(canvas().getAttribute("viewBox")).not.toBe(initialView);

    await user.click(screen.getByRole("button", { name: /^Yard/ }));
    expect(
      screen.queryByRole("img", { name: "Ground plan" }),
    ).not.toBeInTheDocument();
    expect(
      within(canvas("Yard")).queryByText(/King bed/),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Outdoor zone")).toBeEnabled();

    await user.click(screen.getByRole("button", { name: /^Ground/ }));
    expect(canvas()).toHaveAttribute("viewBox", initialView);
    expect(screen.getByLabelText("Outdoor zone")).toBeDisabled();
  });

  it("opens Blueprint by hash, attaches the upload, and calibrates two canvas points", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "#layout-blueprint");
    const { rerender } = render(<PlanWorkspacePage />);
    await user.click(
      await screen.findByRole("button", { name: "Upload blueprint" }),
    );
    const underlay = {
      photoId: "blueprint" as Id<"itemPhotos">,
      opacity: 0.3,
      originX: 0,
      originY: 0,
      scaleInPerPx: 1,
      rotationDeg: 0,
    };
    expect(convex.apply).toHaveBeenLastCalledWith(
      expect.objectContaining({
        ops: [{ type: "setLevelUnderlay", levelId: ground._id, underlay }],
      }),
    );
    currentDocument = {
      ...initialDocument,
      levels: [{ ...ground, underlay }, yard],
      underlayPhotos: [
        {
          _id: underlay.photoId,
          photoType: "blueprint",
          width: 120,
          height: 60,
          caption: "Test blueprint",
        },
      ],
    };
    rerender(<PlanWorkspacePage />);
    const prompt = vi.spyOn(window, "prompt").mockReturnValue("10 ft");
    const svg = canvas();
    fireEvent.pointerDown(svg, canvasPoint(svg, 10, 30));
    expect(screen.getByText("Pick the second point.")).toBeVisible();
    fireEvent.pointerDown(svg, canvasPoint(svg, 70, 30));
    expect(prompt).toHaveBeenCalledOnce();
    expect(convex.apply).toHaveBeenLastCalledWith(
      expect.objectContaining({
        ops: [
          {
            type: "setLevelUnderlay",
            levelId: ground._id,
            underlay: { ...underlay, scaleInPerPx: 2 },
          },
        ],
      }),
    );
  });

  it("loads the template tray on entry and hit-tests a drop against an existing placement", async () => {
    const user = userEvent.setup();
    render(<PlanWorkspacePage />);
    expect(
      convex.query.mock.calls.map(([query]) => getFunctionName(query)),
    ).not.toContain("plannedItems:listForMove");
    await user.click(screen.getByRole("tab", { name: "Place" }));
    await user.type(
      await screen.findByRole("textbox", { name: "Filter placement tray" }),
      "Queen bed",
    );
    await user.click(
      within(screen.getByRole("tabpanel")).getByRole("button", {
        name: /Queen bed/,
      }),
    );
    const svg = canvas();
    fireEvent.pointerDown(svg, canvasPoint(svg, 50, 50));
    expect(convex.apply).not.toHaveBeenCalled();
    fireEvent.click(within(svg).getByRole("button", { name: "Inside" }));
    expect(convex.apply).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        ops: [
          {
            type: "createPlacement",
            placement: {
              levelId: ground._id,
              templateKey: "bed_queen",
              parentPlacementId: placementId,
              containmentMode: "inside",
              x: 50,
              y: 50,
              rotationDeg: 0,
              zOrder: expect.any(Number),
            },
          },
        ],
      }),
    );
  });

  it("shows proposal ghosts before Review, applies a subset, rejects another proposal, and reverts an agent batch", async () => {
    const user = userEvent.setup();
    const first = proposal(
      "First agent",
      [20, 40].map((x) => ({
        type: "createEntity",
        entity: {
          levelId: ground._id,
          entityType: "annotation",
          annotation: { x, y: 50, text: `Proposed note ${x}` },
        },
      })),
    );
    const second = proposal("Second agent", [first.ops[0] as PlanOp]);
    proposals = [first, second];
    batches = [
      {
        batchId: "agent-batch",
        agentLabel: "Direct agent",
        opCount: 1,
        firstSeq: 1,
        lastSeq: 1,
        createdAt: 0,
        updatedAt: 0,
      },
    ];
    const { rerender } = render(<PlanWorkspacePage />);
    const svg = canvas();
    expect(await within(svg).findByText("Proposed note 20")).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Agent proposals" }),
    ).not.toBeInTheDocument();
    expect(
      convex.query.mock.calls.map(([query]) => getFunctionName(query)),
    ).not.toContain("planOps:listRecentAgentBatches");

    await user.click(screen.getByRole("tab", { name: "Review" }));
    const [firstOp] = await screen.findAllByRole("checkbox", {
      name: "Create annotation",
    });
    await user.click(firstOp);
    expect(within(svg).queryByText("Proposed note 20")).not.toBeInTheDocument();
    expect(within(svg).getByText("Proposed note 40")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Apply 1" }));
    expect(convex.review).toHaveBeenCalledExactlyOnceWith({
      ...scope,
      proposalId: first.proposalId,
      acceptedOpIndexes: [1],
    });

    proposals = [
      { ...first, status: "partiallyApplied", appliedOpIndexes: [1] },
      second,
    ];
    rerender(<PlanWorkspacePage />);
    await user.click(screen.getByRole("button", { name: "Reject proposal" }));
    expect(convex.reject).toHaveBeenCalledExactlyOnceWith({
      ...scope,
      proposalId: second.proposalId,
    });

    proposals = [{ ...proposals[0] }, { ...second, status: "rejected" }];
    rerender(<PlanWorkspacePage />);
    await waitFor(() =>
      expect(within(svg).queryByText(/Proposed note/)).not.toBeInTheDocument(),
    );
    await user.click(screen.getByRole("button", { name: "Revert" }));
    expect(convex.revert).toHaveBeenCalledExactlyOnceWith({
      ...scope,
      batchId: "agent-batch",
    });
  });
});

it("redos the undo batch and starts a new history branch after a fresh edit", async () => {
  const revertBatch = vi.fn(async (batchId: string) =>
    batchResult(`undo-${batchId}`),
  );
  const applyOps = vi.fn(async (batchId: string) => batchResult(batchId));
  const { result } = renderHook(() =>
    usePlanHistory({ applyOps, revertBatch }),
  );
  const ops: PlanOp[] = [
    { type: "updatePlanSettings", patch: { name: "Renamed" } },
  ];

  await result.current.apply(ops, "edit");
  await result.current.undo();
  await result.current.redo();
  expect(revertBatch.mock.calls).toEqual([["edit"], ["undo-edit"]]);

  await result.current.undo();
  await result.current.apply(ops, "new-edit");
  await expect(result.current.redo()).resolves.toBeNull();
  expect(revertBatch).toHaveBeenCalledTimes(3);
});
