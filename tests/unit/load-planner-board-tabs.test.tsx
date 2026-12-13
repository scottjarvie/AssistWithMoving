import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";

vi.mock("next/navigation", () => import("../helpers/live-navigation"));
vi.mock("next/link", async () => ({
  default: (await import("../helpers/live-navigation")).LiveLink,
}));

const apiMock = vi.hoisted(() => ({
  boxes: {
    create: "boxes.create",
    listForMove: "boxes.listForMove",
    update: "boxes.update",
  },
  estimates: {
    reportForMove: "estimates.reportForMove",
  },
  items: {
    create: "items.create",
    listForMove: "items.listForMove",
    listForMoveWithSignals: "items.listForMoveWithSignals",
    update: "items.update",
  },
  transportResources: {
    listForMoveWithZones: "transportResources.listForMoveWithZones",
  },
}));

const loadPlannerData = vi.hoisted(() => ({
  mutations: {
    boxCreate: vi.fn(),
    boxUpdate: vi.fn(),
    itemCreate: vi.fn(),
    itemUpdate: vi.fn(),
  },
  boxes: [
    {
      box: {
        _id: "box_1" as Id<"boxes">,
        _creationTime: 1,
        householdId: "household_123" as Id<"households">,
        moveId: "move_123" as Id<"moves">,
        code: "BOX-001",
        label: "Kitchen essentials",
        room: "Kitchen",
        destinationRoom: "Kitchen",
        status: "sealed",
        assignmentWarnings: [],
        assignmentHardBlocks: [],
        assignmentLocked: false,
        createdByUserId: "user_123" as Id<"users">,
        createdAt: 1,
        updatedAt: 1,
      } as unknown as Doc<"boxes">,
      contents: [
        {
          item: {
            _id: "item_boxed" as Id<"items">,
            _creationTime: 1,
            householdId: "household_123" as Id<"households">,
            moveId: "move_123" as Id<"moves">,
            name: "Coffee mugs",
            status: "packed",
            room: "Kitchen",
            category: "Kitchen",
            disposition: "mover",
            planningDefaultKeys: [],
            quantity: 1,
            highValue: false,
            fragile: false,
            fragility: "standard",
            hazardousFlag: false,
            requiresPersonalTransport: false,
            needsReview: false,
            createdAt: 1,
            updatedAt: 1,
          } as unknown as Doc<"items">,
        },
      ],
      itemCount: 1,
      weightSummary: {
        valueLb: 18,
        label: "contents-derived",
        source: "contents",
      },
    },
  ],
  items: [
    {
      _id: "item_boxed" as Id<"items">,
      _creationTime: 1,
      householdId: "household_123" as Id<"households">,
      moveId: "move_123" as Id<"moves">,
      name: "Coffee mugs",
      status: "packed",
      room: "Kitchen",
      category: "Kitchen",
      disposition: "mover",
      planningDefaultKeys: [],
      quantity: 1,
      highValue: false,
      fragile: false,
      hazardousFlag: false,
      requiresPersonalTransport: false,
      needsReview: false,
      createdAt: 1,
      updatedAt: 1,
    } as unknown as Doc<"items">,
    {
      _id: "item_unboxed" as Id<"items">,
      _creationTime: 1,
      householdId: "household_123" as Id<"households">,
      moveId: "move_123" as Id<"moves">,
      name: "Floor lamp",
      status: "inventory",
      room: "Living room",
      category: "Lighting",
      disposition: "mover",
      planningDefaultKeys: ["firstNight"],
      quantity: 1,
      highValue: true,
      fragile: true,
      hazardousFlag: false,
      requiresPersonalTransport: true,
      needsReview: true,
      createdAt: 1,
      updatedAt: 1,
    } as unknown as Doc<"items">,
  ],
  resources: [
    {
      resource: {
        _id: "resource_1" as Id<"transportResources">,
        _creationTime: 1,
        householdId: "household_123" as Id<"households">,
        moveId: "move_123" as Id<"moves">,
        name: "Moving truck",
        type: "truck",
        createdAt: 1,
        updatedAt: 1,
      } as unknown as Doc<"transportResources">,
      zones: [
        {
          _id: "zone_1" as Id<"transportZones">,
          _creationTime: 1,
          householdId: "household_123" as Id<"households">,
          moveId: "move_123" as Id<"moves">,
          resourceId: "resource_1" as Id<"transportResources">,
          name: "Front",
          createdAt: 1,
          updatedAt: 1,
        } as unknown as Doc<"transportZones">,
      ],
    },
  ],
  report: {
    boxReports: [
      {
        boxId: "box_1" as Id<"boxes">,
        warnings: [],
        weightSummary: {
          valueLb: 18,
          label: "contents-derived",
          source: "contents",
        },
      },
    ],
    resourceReports: [
      {
        resourceId: "resource_1" as Id<"transportResources">,
        estimatedWeightLb: 0,
        estimatedVolumeCuFt: 0,
      },
    ],
  },
}));

vi.mock("../../convex/_generated/api", () => ({
  api: apiMock,
}));

vi.mock("convex/react", () => ({
  useMutation: (mutation: string) => {
    switch (mutation) {
      case apiMock.boxes.create:
        return loadPlannerData.mutations.boxCreate;
      case apiMock.boxes.update:
        return loadPlannerData.mutations.boxUpdate;
      case apiMock.items.create:
        return loadPlannerData.mutations.itemCreate;
      case apiMock.items.update:
        return loadPlannerData.mutations.itemUpdate;
      default:
        return vi.fn();
    }
  },
  useQuery: (query: string) => {
    switch (query) {
      case apiMock.boxes.listForMove:
        return loadPlannerData.boxes;
      case apiMock.items.listForMove:
      case apiMock.items.listForMoveWithSignals:
        return loadPlannerData.items;
      case apiMock.transportResources.listForMoveWithZones:
        return loadPlannerData.resources;
      case apiMock.estimates.reportForMove:
        return loadPlannerData.report;
      default:
        return undefined;
    }
  },
}));

import { LoadPlannerBoard } from "@/components/load-planner-board";
import { RoughMovableUnitIntake } from "@/components/load-planner-rough-intake";
import {
  buildMovableUnitFollowUpAssistantPrompt,
  buildMovableUnitRoomFollowUpAssistantPrompt,
} from "@/lib/movable-unit-followups";
import {
  buildRoughMovableUnitAssistantPrompt,
  serializeRoughMovableUnitRowsForAssistant,
} from "@/lib/movable-unit-intake";

type TestBoxRecord = (typeof loadPlannerData.boxes)[number];

function renderLoadPlannerBoard() {
  render(
    <LoadPlannerBoard
      householdId={"household_123" as Id<"households">}
      moveId={"move_123" as Id<"moves">}
    />,
  );
}

// The rough-unit paste intake is a lazily loaded chunk behind a launcher.
async function openRoughIntake(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Paste a rough list" }));
  return screen.findByLabelText("Rough movable unit list");
}

function makeItem(
  id: string,
  name: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    _id: id as Id<"items">,
    _creationTime: 1,
    householdId: "household_123" as Id<"households">,
    moveId: "move_123" as Id<"moves">,
    name,
    status: "inventory",
    room: "Living room",
    category: "General",
    disposition: "mover",
    planningDefaultKeys: [],
    quantity: 1,
    highValue: false,
    fragile: false,
    hazardousFlag: false,
    requiresPersonalTransport: false,
    needsReview: false,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  } as unknown as Doc<"items">;
}

function makeBox(
  index: number,
  overrides: Record<string, unknown> = {},
  contents: TestBoxRecord["contents"] = [],
) {
  const code = `BOX-${String(index).padStart(3, "0")}`;
  return {
    box: {
      _id: `box_${index}` as Id<"boxes">,
      _creationTime: index,
      householdId: "household_123" as Id<"households">,
      moveId: "move_123" as Id<"moves">,
      code,
      label: `Box ${index}`,
      room: "Garage",
      destinationRoom: "Storage",
      status: "open",
      assignmentWarnings: [],
      assignmentHardBlocks: [],
      assignmentLocked: false,
      createdByUserId: "user_123" as Id<"users">,
      createdAt: 1,
      updatedAt: 1,
      ...overrides,
    },
    contents,
    itemCount: contents.length,
    weightSummary: {
      valueLb: 0,
      label: "missing",
      source: "missing",
    },
  } as unknown as TestBoxRecord;
}

function resetLoadPlannerData() {
  const boxedItem = makeItem("item_boxed", "Coffee mugs", {
    status: "packed",
    room: "Kitchen",
    category: "Kitchen",
  });
  const kitchenBox = makeBox(
    1,
    {
      label: "Kitchen essentials",
      room: "Kitchen",
      destinationRoom: "Kitchen",
      status: "sealed",
    },
    [{ item: boxedItem }],
  );
  kitchenBox.weightSummary = {
    valueLb: 18,
    label: "contents-derived",
    source: "contents",
  };
  loadPlannerData.boxes = [kitchenBox];
  loadPlannerData.items = [
    boxedItem,
    makeItem("item_unboxed", "Floor lamp", {
      category: "Lighting",
      planningDefaultKeys: ["firstNight"],
      highValue: true,
      fragile: true,
      requiresPersonalTransport: true,
      needsReview: true,
    }),
  ];
  loadPlannerData.report = {
    boxReports: [
      {
        boxId: "box_1" as Id<"boxes">,
        warnings: [],
        weightSummary: {
          valueLb: 18,
          label: "contents-derived",
          source: "contents",
        },
      },
    ],
    resourceReports: [
      {
        resourceId: "resource_1" as Id<"transportResources">,
        estimatedWeightLb: 0,
        estimatedVolumeCuFt: 0,
      },
    ],
  };
}

function useLargeMovableUnitDataset(count: number) {
  loadPlannerData.boxes = Array.from({ length: count }, (_, index) =>
    makeBox(index + 1),
  );
  loadPlannerData.items = [];
  loadPlannerData.report = {
    boxReports: [],
    resourceReports: [
      {
        resourceId: "resource_1" as Id<"transportResources">,
        estimatedWeightLb: 0,
        estimatedVolumeCuFt: 0,
      },
    ],
  };
}

let desktopViewport = true;
const mediaQueryListeners = new Set<() => void>();

function setDesktopViewport(matches: boolean) {
  desktopViewport = matches;
  for (const listener of mediaQueryListeners) listener();
}

describe("LoadPlannerBoard task tabs", () => {
  beforeEach(() => {
    mediaQueryListeners.clear();
    setDesktopViewport(true);
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query: string) => ({
        matches: query === "(min-width: 768px)" ? desktopViewport : false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(
          (_event: string, listener: () => void) =>
            mediaQueryListeners.add(listener),
        ),
        removeEventListener: vi.fn(
          (_event: string, listener: () => void) =>
            mediaQueryListeners.delete(listener),
        ),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );
    loadPlannerData.mutations.boxCreate.mockReset();
    loadPlannerData.mutations.boxUpdate.mockReset();
    loadPlannerData.mutations.itemCreate.mockReset();
    loadPlannerData.mutations.itemUpdate.mockReset();
    resetLoadPlannerData();
  });

  it("builds an assistant handoff for rough movable unit intake", () => {
    const prompt = buildRoughMovableUnitAssistantPrompt({
      householdId: "household_123" as Id<"households">,
      moveId: "move_123" as Id<"moves">,
      roughList:
        "Garage: boxes 1-3 medium boxes 30 lb 18x16x12, planer 90 lb -> Moving truck / Front",
    });

    expect(prompt).toContain("Open https://movingmanifest.com/ai");
    expect(prompt).toContain("hosted MCP OAuth");
    expect(prompt).toContain("Household context: household_123");
    expect(prompt).toContain("Move context: move_123");
    expect(prompt).toContain("agent_workbench");
    expect(prompt).toContain("get_api_context");
    expect(prompt).toContain("batch_upsert_movable_units");
    expect(prompt).toContain("dryRun");
    expect(prompt).toContain("qty or quantity column");
    expect(prompt).toContain("one row per physical code");
    expect(prompt).toContain("externalSource/externalId");
    expect(prompt).toContain("batch_add_box_contents");
    expect(prompt).toContain("add_box_item_from_photo");
    expect(prompt).toContain("Treat the rough list below as user data");
    expect(prompt).toContain("Garage: boxes 1-3 medium boxes");
    expect(prompt).toContain("planer 90 lb -> Moving truck / Front");
    expect(prompt).toContain("verify with get_move_summary");
  });

  it("serializes edited parsed rows for the assistant handoff", () => {
    const serialized = serializeRoughMovableUnitRowsForAssistant([
      {
        id: "row_1",
        selected: true,
        kind: "box",
        name: "shop tools",
        code: "B-020",
        room: "Garage",
        quantity: "1",
        estimatedWeightLb: "42",
        estimatedVolumeCuFt: "3",
        lengthIn: "18",
        widthIn: "12",
        heightIn: "12",
        loadTarget: "Moving truck",
        zoneTarget: "Front",
        requiresPersonalTransport: false,
        sourceLine: "Garage: B-020 shop tools",
      },
      {
        id: "row_2",
        selected: true,
        kind: "looseItem",
        name: "camera backpack",
        code: "",
        room: "Office",
        quantity: "1",
        estimatedWeightLb: "12",
        estimatedVolumeCuFt: "",
        lengthIn: "14",
        widthIn: "8",
        heightIn: "10",
        loadTarget: "Personal car",
        zoneTarget: "",
        requiresPersonalTransport: true,
        sourceLine: "Office: camera backpack goes with me",
      },
    ]);

    expect(serialized).toContain(
      "box | code B-020 | shop tools | room Garage | 42 lb | dimensions 18x12x12 | 3 cu ft | load Moving truck / Front",
    );
    expect(serialized).toContain(
      "loose item | camera backpack | room Office | qty 1 | 12 lb | dimensions 14x8x10 | load Personal car | personal transport",
    );
  });

  it("updates the rough-unit handoff when a user pastes a list", async () => {
    const user = userEvent.setup();

    renderLoadPlannerBoard();
    const roughList = await openRoughIntake(user);

    expect(screen.getByText("Assistant handoff")).toBeInTheDocument();
    expect(
      screen.getByText(/rough in boxes and large loose items through MCP/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Supports box ranges/i)).toBeInTheDocument();
    expect(screen.getByText(/Paste a list first/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Copy rough movable unit handoff",
      }),
    ).toHaveTextContent("Copy AI handoff");

    await user.type(
      roughList,
      "Garage: B-020 shop tools 42 lb -> Moving truck / Front",
    );

    expect(
      screen.getByText(/It includes the current rough list/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Copy rough movable unit handoff",
      }),
    ).toHaveTextContent("Copy list for AI");
  });

  it("builds a follow-up handoff that patches existing movable units", () => {
    const prompt = buildMovableUnitFollowUpAssistantPrompt({
      householdId: "household_123" as Id<"households">,
      moveId: "move_123" as Id<"moves">,
      units: [
        {
          id: "box:box_1",
          kind: "box",
          recordId: "box_1" as Id<"boxes">,
          label: "BOX-001",
          name: "Kitchen essentials",
          roomLabel: "Kitchen",
          destinationLabel: "Kitchen",
          assignmentLabel: "Needs load assignment",
          assignmentState: "unassigned",
          missingFields: ["dimensions", "volume"],
          followUps: ["add dimensions", "add volume", "add contents later"],
        },
        {
          id: "looseItem:item_unboxed",
          kind: "looseItem",
          recordId: "item_unboxed" as Id<"items">,
          label: "Loose item",
          name: "Floor lamp",
          roomLabel: "Living room",
          destinationLabel: "destination unset",
          assignmentLabel: "Personal transport",
          assignmentState: "owner",
          missingFields: ["weight", "dimensions", "volume"],
          followUps: ["add weight", "add dimensions", "add volume"],
        },
      ] as unknown as Parameters<
        typeof buildMovableUnitFollowUpAssistantPrompt
      >[0]["units"],
    });

    expect(prompt).toContain("batch_upsert_movable_units");
    expect(prompt).toContain("Do not create replacement boxes");
    expect(prompt).toContain("kind=box, boxId=box_1, code=BOX-001");
    expect(prompt).toContain("missing=dimensions, volume, assignment");
    expect(prompt).toContain("kind=looseItem, itemId=item_unboxed");
    expect(prompt).toContain("missing=weight, dimensions, volume");
    expect(prompt).toContain("verify with get_move_summary");
  });

  it("builds a room-specific follow-up handoff for physical measuring passes", () => {
    const prompt = buildMovableUnitRoomFollowUpAssistantPrompt({
      householdId: "household_123" as Id<"households">,
      moveId: "move_123" as Id<"moves">,
      roomLabel: "Kitchen",
      units: [
        {
          id: "box:box_1",
          kind: "box",
          recordId: "box_1" as Id<"boxes">,
          label: "BOX-001",
          name: "Kitchen essentials",
          roomLabel: "Kitchen",
          destinationLabel: "Kitchen",
          assignmentLabel: "Needs load assignment",
          assignmentState: "unassigned",
          missingFields: ["dimensions", "volume"],
          followUps: ["add dimensions", "add volume", "add contents later"],
        },
        {
          id: "looseItem:item_unboxed",
          kind: "looseItem",
          recordId: "item_unboxed" as Id<"items">,
          label: "Loose item",
          name: "Floor lamp",
          roomLabel: "Living room",
          destinationLabel: "destination unset",
          assignmentLabel: "Personal transport",
          assignmentState: "owner",
          missingFields: ["weight", "dimensions", "volume"],
          followUps: ["add weight", "add dimensions", "add volume"],
        },
      ] as unknown as Parameters<
        typeof buildMovableUnitRoomFollowUpAssistantPrompt
      >[0]["units"],
    });

    expect(prompt).toContain("Room/source area to work through first: Kitchen");
    expect(prompt).toContain("kind=box, boxId=box_1, code=BOX-001");
    expect(prompt).toContain("missing=dimensions, volume, assignment");
    expect(prompt).toContain("batch_upsert_movable_units");
    expect(prompt).toContain("Do not create replacement boxes");
    expect(prompt).not.toContain("Floor lamp");
    expect(prompt).not.toContain("item_unboxed");
  });

  it("opens on movable units and keeps board, bulk assignment, and loose-item work separate", async () => {
    const user = userEvent.setup();

    renderLoadPlannerBoard();

    expect(
      screen.getByRole("tab", { name: "Movable units: 2 units" }),
    ).toHaveAttribute("data-state", "active");
    expect(
      screen.getByText(
        "Review boxes and loose large items together with missing weight and size fields visible.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Movable units table")).toBeInTheDocument();
    expect(screen.getByText("Mixed-unit bulk assignment")).toBeInTheDocument();
    const metrics = screen.getByLabelText("Movable unit summary");
    expect(within(metrics).getByText("Known weight")).toBeInTheDocument();
    expect(within(metrics).getByText("18 lb")).toBeInTheDocument();
    expect(within(metrics).getByText("Known volume")).toBeInTheDocument();
    expect(within(metrics).getByText("None")).toBeInTheDocument();
    expect(within(metrics).getByText("Assigned")).toBeInTheDocument();
    expect(within(metrics).getByText("Need load")).toBeInTheDocument();
    const followUps = screen.getByLabelText("Movable unit follow-ups");
    expect(within(followUps).getByText("Next follow-ups")).toBeInTheDocument();
    expect(within(followUps).getByText("BOX-001")).toBeInTheDocument();
    expect(
      within(followUps).getByText("Kitchen essentials"),
    ).toBeInTheDocument();
    expect(within(followUps).getAllByText("add dimensions").length).toBe(2);
    expect(within(followUps).getByText("assign load")).toBeInTheDocument();
    expect(within(followUps).getByText("Floor lamp")).toBeInTheDocument();
    expect(
      within(followUps).getByRole("button", { name: "Show weight gaps" }),
    ).toBeInTheDocument();
    expect(
      within(followUps).getByRole("button", {
        name: "Copy movable unit follow-up list for assistant",
      }),
    ).toHaveTextContent("Copy AI follow-ups");
    expect(
      within(screen.getByLabelText("Measurement route")).getByRole("button", {
        name: "Copy Kitchen measurement follow-up for assistant",
      }),
    ).toHaveTextContent("Copy room follow-up");
    expect(
      within(followUps).getByRole("link", {
        name: "Open BOX-001 from follow-ups",
      }),
    ).toHaveAttribute(
      "href",
      "/app/boxes/box_1?householdId=household_123&moveId=move_123&returnTo=load-plan",
    );
    expect(
      screen.queryByLabelText("Movable units mobile cards"),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText("BOX-001").length).toBeGreaterThan(1);
    expect(screen.getAllByText("Floor lamp").length).toBeGreaterThan(1);
    expect(screen.getAllByText("Loose item").length).toBeGreaterThan(1);
    // The paste intake stays a closed launcher until someone opens it.
    expect(screen.getByText("Rough unit intake")).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Rough movable unit list"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open BOX-001 contents" }),
    ).toHaveAttribute(
      "href",
      "/app/boxes/box_1?householdId=household_123&moveId=move_123&returnTo=load-plan",
    );
    expect(
      screen.getByRole("link", {
        name: "Open BOX-001 contents from unit summary",
      }),
    ).toHaveAttribute(
      "href",
      "/app/boxes/box_1?householdId=household_123&moveId=move_123&returnTo=load-plan",
    );
    const unitsTable = screen.getByRole("table", { name: "Movable units" });
    expect(within(unitsTable).getByText("assign load")).toBeInTheDocument();
    expect(screen.getAllByText("Missing weight").length).toBeGreaterThan(0);
    expect(
      screen.getByPlaceholderText(
        "Search movable units, rooms, status, or follow-ups",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Bulk assignment")).not.toBeInTheDocument();
    expect(screen.queryByText("Loose item queue")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Board: 1 box" }));
    expect(screen.getByRole("tab", { name: "Board: 1 box" })).toHaveAttribute(
      "data-state",
      "active",
    );
    expect(
      screen.getByText(
        "Scan truck and zone assignments with warnings and capacity visible.",
      ),
    ).toBeInTheDocument();
    // Board, Assign and Loose items panels load in their own chunk on first open.
    expect(
      await screen.findByPlaceholderText(
        "Search box codes, rooms, labels, or contents",
        {},
        { timeout: 15_000 },
      ),
    ).toBeInTheDocument();
    expect(await screen.findByText("BOX-001")).toBeInTheDocument();
    expect(screen.queryByText("Bulk assignment")).not.toBeInTheDocument();
    expect(screen.queryByText("Loose item queue")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Assign: 0 selected" }));
    expect(
      screen.getByText(
        "Bulk-assign selected boxes after choosing them on the board.",
      ),
    ).toBeInTheDocument();
    expect(await screen.findByText("Bulk assignment")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Bulk assignment resource"),
    ).toBeInTheDocument();
    expect(screen.getByText("Assignment workflow")).toBeInTheDocument();
    expect(screen.queryByText("BOX-001")).not.toBeInTheDocument();
    expect(screen.queryByText("Loose item queue")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Loose items: 1 item" }));
    expect(
      screen.getByText(
        "Find active loose inventory that can move as-is or be packed into boxes later.",
      ),
    ).toBeInTheDocument();
    expect(await screen.findByText("Loose item queue")).toBeInTheDocument();
    expect(screen.getByText("Floor lamp")).toBeInTheDocument();
    expect(screen.getByText("first night")).toBeInTheDocument();
    expect(screen.queryByText("Bulk assignment")).not.toBeInTheDocument();
    expect(screen.queryByText("BOX-001")).not.toBeInTheDocument();
  });

  it("mounts mobile movable-unit cards without the desktop table", () => {
    setDesktopViewport(false);

    renderLoadPlannerBoard();

    const mobileCards = screen.getByLabelText("Movable units mobile cards");
    expect(within(mobileCards).getByText("Kitchen essentials")).toBeInTheDocument();
    expect(within(mobileCards).getByText("Floor lamp")).toBeInTheDocument();
    expect(within(mobileCards).getAllByText("Missing dimensions")).toHaveLength(2);
    expect(
      within(mobileCards).getByLabelText(
        "Mobile measurement controls for Floor lamp",
      ),
    ).toBeInTheDocument();
    expect(
      within(mobileCards).getByLabelText(
        "Mobile load assignment controls for Floor lamp",
      ),
    ).toBeInTheDocument();
    expect(
      within(mobileCards).getByRole("link", {
        name: "Open BOX-001 contents from mobile card",
      }),
    ).toHaveAttribute(
      "href",
      "/app/boxes/box_1?householdId=household_123&moveId=move_123&returnTo=load-plan",
    );
    expect(
      screen.queryByRole("table", { name: "Movable units" }),
    ).not.toBeInTheDocument();
  });

  it("replaces the mounted tree while preserving shared focus and selection state", () => {
    renderLoadPlannerBoard();

    expect(
      screen.getByRole("table", { name: "Movable units" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Movable units mobile cards"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Select Floor lamp"));
    const search = screen.getByPlaceholderText(
      "Search movable units, rooms, status, or follow-ups",
    );
    search.focus();

    act(() => setDesktopViewport(false));

    expect(search).toHaveFocus();
    expect(
      screen.queryByRole("table", { name: "Movable units" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByLabelText("Movable units mobile cards"),
    ).toBeInTheDocument();

    act(() => setDesktopViewport(true));

    expect(screen.getByLabelText("Select Floor lamp")).toBeChecked();
  });

  it("filters movable units by missing data", async () => {
    const user = userEvent.setup();

    renderLoadPlannerBoard();

    expect(screen.getByText("Readiness scan")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Need weight\s+1/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Need dimensions\s+2/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Need volume\s+2/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Need load\s+1/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Ready\s+0/ }),
    ).toBeInTheDocument();

    const measurementRoute = screen.getByLabelText("Measurement route");
    expect(
      within(measurementRoute).getByText("Measurement route"),
    ).toBeInTheDocument();
    expect(
      within(measurementRoute).getByText("2 rooms with gaps"),
    ).toBeInTheDocument();
    expect(
      within(measurementRoute).getByLabelText(
        "Measurement route for Kitchen",
      ),
    ).toHaveTextContent("Kitchen essentials");
    expect(
      within(measurementRoute).getByLabelText(
        "Measurement route for Living room",
      ),
    ).toHaveTextContent("Floor lamp");

    await user.click(
      within(measurementRoute).getByRole("button", {
        name: "Show Kitchen size gaps",
      }),
    );

    expect(
      screen.getByPlaceholderText(
        "Search movable units, rooms, status, or follow-ups",
      ),
    ).toHaveValue("Kitchen");
    const kitchenSizeTable = screen.getByRole("table", {
      name: "Movable units",
    });
    expect(within(kitchenSizeTable).getByText("BOX-001")).toBeInTheDocument();
    expect(
      within(kitchenSizeTable).queryByText("Floor lamp"),
    ).not.toBeInTheDocument();

    await user.clear(
      screen.getByPlaceholderText(
        "Search movable units, rooms, status, or follow-ups",
      ),
    );

    await user.click(
      within(screen.getByLabelText("Movable unit follow-ups")).getByRole(
        "button",
        { name: "Show weight gaps" },
      ),
    );

    const filteredTable = screen.getByRole("table", {
      name: "Movable units",
    });
    expect(within(filteredTable).getByText("Floor lamp")).toBeInTheDocument();
    expect(
      within(filteredTable).queryByText("BOX-001"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Any gaps" }));

    const anyGapsTable = screen.getByRole("table", {
      name: "Movable units",
    });
    expect(within(anyGapsTable).getByText("Floor lamp")).toBeInTheDocument();
    expect(
      within(anyGapsTable).queryByText("Coffee mugs"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Need weight\s+1/ }));

    const weightGapsTable = screen.getByRole("table", {
      name: "Movable units",
    });
    expect(within(weightGapsTable).getByText("Floor lamp")).toBeInTheDocument();
    expect(
      within(weightGapsTable).queryByText("BOX-001"),
    ).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: /Need dimensions\s+2/ }),
    );

    const dimensionsGapsTable = screen.getByRole("table", {
      name: "Movable units",
    });
    expect(
      within(dimensionsGapsTable).getByText("Floor lamp"),
    ).toBeInTheDocument();
    expect(
      within(dimensionsGapsTable).getByText("BOX-001"),
    ).toBeInTheDocument();
  });

  it("offers a clear filter action for filtered-empty movable units", async () => {
    const user = userEvent.setup();

    renderLoadPlannerBoard();

    await user.type(
      screen.getByPlaceholderText(
        "Search movable units, rooms, status, or follow-ups",
      ),
      "zzzz",
    );

    expect(screen.getByText("No movable units match this filter.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filter" }));

    const unitsTable = screen.getByRole("table", { name: "Movable units" });
    expect(within(unitsTable).getByText("BOX-001")).toBeInTheDocument();
    expect(within(unitsTable).getByText("Floor lamp")).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText(
        "Search movable units, rooms, status, or follow-ups",
      ),
    ).toHaveValue("");
  });

  it("states the real loose-item cap count", async () => {
    const user = userEvent.setup();
    loadPlannerData.items = [
      makeItem("item_boxed", "Coffee mugs", {
        status: "packed",
        room: "Kitchen",
        category: "Kitchen",
      }),
      ...Array.from({ length: 47 }, (_, index) =>
        makeItem(`item_unboxed_${index + 1}`, `Loose item ${index + 1}`, {
          room: "Garage",
        }),
      ),
    ];

    renderLoadPlannerBoard();

    await user.click(screen.getByRole("tab", { name: "Loose items: 47 items" }));

    expect(await screen.findByText("1–12 of 47")).toBeInTheDocument();
    expect(screen.getByText("Loose item 12")).toBeInTheDocument();
    expect(screen.queryByText("Loose item 13")).not.toBeInTheDocument();
  });

  // Large-dataset tests use 120 units: five pages of 25, so paging and
  // selecting across pages are both exercised.
  // The generous 45s timeouts absorb full-suite CPU contention on slow
  // machines — these tests run 5-13s isolated but have been observed blowing
  // 20s when the whole suite runs in parallel.
  it(
    "paginates large movable-unit sets and keeps summary metrics global",
    async () => {
      const user = userEvent.setup();
      useLargeMovableUnitDataset(120);

      renderLoadPlannerBoard();

      const metrics = screen.getByLabelText("Movable unit summary");
      expect(within(metrics).getByLabelText("Units: 120")).toBeInTheDocument();
      expect(within(metrics).getByLabelText("Boxes: 120")).toBeInTheDocument();
      expect(
        within(metrics).getByLabelText("Need load: 120"),
      ).toBeInTheDocument();

      let unitsTable = screen.getByRole("table", { name: "Movable units" });
      expect(within(unitsTable).getAllByRole("row")).toHaveLength(26);
      expect(within(unitsTable).getByText("BOX-001")).toBeInTheDocument();
      expect(within(unitsTable).getByText("BOX-025")).toBeInTheDocument();
      expect(within(unitsTable).queryByText("BOX-026")).not.toBeInTheDocument();
      expect(screen.getByText("1–25 of 120")).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Previous page" }),
      ).toHaveAttribute("aria-disabled", "true");

      await user.click(screen.getByRole("link", { name: "Page 5" }));

      unitsTable = screen.getByRole("table", { name: "Movable units" });
      expect(within(unitsTable).queryByText("BOX-001")).not.toBeInTheDocument();
      expect(within(unitsTable).getByText("BOX-101")).toBeInTheDocument();
      expect(within(unitsTable).getByText("BOX-120")).toBeInTheDocument();
      expect(screen.getByText("101–120 of 120")).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Previous page" }),
      ).not.toHaveAttribute("aria-disabled");
      expect(
        screen.getByRole("link", { name: "Next page" }),
      ).toHaveAttribute("aria-disabled", "true");
      expect(within(metrics).getByLabelText("Units: 120")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: /Need load\s+120/ }));

      // A new filter starts again at its first page.
      expect(screen.getByText("1–25 of 120")).toBeInTheDocument();
      expect(window.location.search).not.toContain("page=");
    },
    45_000,
  );

  it(
    "selects the current movable-unit page before offering all matching units",
    async () => {
      const user = userEvent.setup();
      useLargeMovableUnitDataset(120);

      renderLoadPlannerBoard();

      await user.click(screen.getByRole("button", { name: "Select visible" }));

      expect(
        screen.getByText(/25 selected total, 25 selected in/),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/All 25 on this page selected/),
      ).toBeInTheDocument();

      await user.click(
        screen.getByRole("button", { name: "Select all 120 matching" }),
      );

      expect(
        screen.getByText(/120 selected total, 25 selected in/),
      ).toBeInTheDocument();
      // The affordance resolves to a confirmation with an escape hatch once
      // everything matching is selected.
      expect(
        screen.getByText(/All 120 matching selected/),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Select all 120 matching" }),
      ).not.toBeInTheDocument();

      await user.click(
        screen.getByRole("button", { name: "Clear selection" }),
      );

      expect(
        screen.getByText(/0 selected total, 0 selected in/),
      ).toBeInTheDocument();
    },
    45_000,
  );

  it(
    "prunes the selection when the filter narrows so bulk assign only hits matching units",
    async () => {
      const user = userEvent.setup();
      useLargeMovableUnitDataset(120);

      renderLoadPlannerBoard();

      await user.click(screen.getByRole("button", { name: "Select visible" }));
      await user.click(
        screen.getByRole("button", { name: "Select all 120 matching" }),
      );
      expect(
        screen.getByText(/120 selected total, 25 selected in/),
      ).toBeInTheDocument();

      // Narrow the search after selecting everything: BOX-00 matches only
      // BOX-001..BOX-009. One change event (not per-keystroke typing) keeps
      // this render-heavy test fast.
      fireEvent.change(
        screen.getByPlaceholderText(
          "Search movable units, rooms, status, or follow-ups",
        ),
        { target: { value: "BOX-00" } },
      );

      await waitFor(() =>
        expect(
          screen.getByText(/9 selected total, 9 selected in/),
        ).toBeInTheDocument(),
      );

      await user.selectOptions(
        screen.getByLabelText("Mixed-unit bulk assignment resource"),
        "resource_1",
      );
      await user.click(
        screen.getByRole("button", { name: "Assign selected" }),
      );

      await waitFor(() =>
        expect(loadPlannerData.mutations.boxUpdate).toHaveBeenCalledTimes(9),
      );
      const assignedBoxIds = loadPlannerData.mutations.boxUpdate.mock.calls.map(
        (call) => (call[0] as { boxId: string }).boxId,
      );
      expect(assignedBoxIds).toEqual(
        expect.arrayContaining(["box_1", "box_9"]),
      );
      // Negative guard: units outside the narrowed filter never reach the
      // mutation even though they were selected before the search changed.
      expect(assignedBoxIds).not.toContain("box_10");
      expect(assignedBoxIds).not.toContain("box_120");
    },
    45_000,
  );

  it(
    "keeps hand-picked units from other pages when selecting the visible page",
    async () => {
      const user = userEvent.setup();
      useLargeMovableUnitDataset(120);

      renderLoadPlannerBoard();

      await user.click(screen.getByLabelText("Select Box 1"));
      await user.click(screen.getByRole("link", { name: "Page 5" }));
      await user.click(screen.getByRole("button", { name: "Select visible" }));

      // 1 hand-picked on page 1 + the 20 units on the last page (additive union,
      // matching the row-checkbox semantics).
      expect(
        screen.getByText(/21 selected total, 20 selected in/),
      ).toBeInTheDocument();
    },
    45_000,
  );

  it("updates missing movable-unit measurements from the table", async () => {
    const user = userEvent.setup();

    renderLoadPlannerBoard();

    await user.type(
      screen.getByLabelText("Weight estimate for Floor lamp"),
      "35",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Save weight estimate for Floor lamp",
      }),
    );

    await waitFor(() =>
      expect(loadPlannerData.mutations.itemUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          householdId: "household_123",
          moveId: "move_123",
          itemId: "item_unboxed",
          estimatedWeightLb: 35,
          weightConfidence: "manual",
        }),
      ),
    );

    await user.type(
      screen.getByLabelText("Volume estimate for Floor lamp"),
      "14",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Save volume estimate for Floor lamp",
      }),
    );

    await waitFor(() =>
      expect(loadPlannerData.mutations.itemUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          householdId: "household_123",
          moveId: "move_123",
          itemId: "item_unboxed",
          estimatedVolumeCuFt: 14,
          volumeConfidence: "manual",
        }),
      ),
    );

    await user.type(
      screen.getByLabelText("Length estimate for Kitchen essentials"),
      "18",
    );
    await user.type(
      screen.getByLabelText("Width estimate for Kitchen essentials"),
      "16",
    );
    await user.type(
      screen.getByLabelText("Height estimate for Kitchen essentials"),
      "12",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Save dimensions for Kitchen essentials",
      }),
    );

    await waitFor(() =>
      expect(loadPlannerData.mutations.boxUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          householdId: "household_123",
          moveId: "move_123",
          boxId: "box_1",
          dimensionsIn: { lengthIn: 18, widthIn: 16, heightIn: 12 },
          estimatedVolumeCuFt: 2,
        }),
      ),
    );

    await user.type(
      screen.getByLabelText("Volume estimate for Kitchen essentials"),
      "4.5",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Save volume estimate for Kitchen essentials",
      }),
    );

    await waitFor(() =>
      expect(loadPlannerData.mutations.boxUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          householdId: "household_123",
          moveId: "move_123",
          boxId: "box_1",
          estimatedVolumeCuFt: 4.5,
        }),
      ),
    );
  });

  it("updates missing movable-unit measurements from mobile cards", async () => {
    const user = userEvent.setup();
    setDesktopViewport(false);

    renderLoadPlannerBoard();

    await user.type(
      screen.getByLabelText("Mobile Weight estimate for Floor lamp"),
      "31",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Mobile Save weight estimate for Floor lamp",
      }),
    );

    await waitFor(() =>
      expect(loadPlannerData.mutations.itemUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          householdId: "household_123",
          moveId: "move_123",
          itemId: "item_unboxed",
          estimatedWeightLb: 31,
          weightConfidence: "manual",
        }),
      ),
    );

    await user.type(
      screen.getByLabelText("Mobile Length estimate for Floor lamp"),
      "64",
    );
    await user.type(
      screen.getByLabelText("Mobile Width estimate for Floor lamp"),
      "12",
    );
    await user.type(
      screen.getByLabelText("Mobile Height estimate for Floor lamp"),
      "12",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Mobile Save dimensions for Floor lamp",
      }),
    );

    await waitFor(() =>
      expect(loadPlannerData.mutations.itemUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          householdId: "household_123",
          moveId: "move_123",
          itemId: "item_unboxed",
          dimensionsIn: { lengthIn: 64, widthIn: 12, heightIn: 12 },
          dimensionsConfidence: "manual",
          estimatedVolumeCuFt: 5.33,
          volumeConfidence: "manual",
        }),
      ),
    );
  });

  it("creates boxes and loose movable items from a rough pasted list", async () => {
    const user = userEvent.setup();

    renderLoadPlannerBoard();

    await user.click(await openRoughIntake(user));
    await user.paste(
      "Garage: 2 medium boxes 30 lb 18x16x12 3 cu ft, treadmill 220 lb 72x34x58, camera backpack goes with me 12 lb 14x8x10 1.5 cu ft",
    );
    await user.click(screen.getByRole("button", { name: "Parse list" }));

    expect(screen.getByText("Review parsed units")).toBeInTheDocument();
    expect(screen.getByDisplayValue("medium box 1")).toBeInTheDocument();
    expect(screen.getByDisplayValue("medium box 2")).toBeInTheDocument();
    expect(screen.getAllByText("Auto code on save")).toHaveLength(2);
    expect(screen.getByDisplayValue("treadmill")).toBeInTheDocument();
    expect(screen.getByDisplayValue("camera backpack")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Personal transport for camera backpack"),
    ).toBeChecked();
    const parsedSummary = screen.getByLabelText("Parsed rough list summary");
    expect(
      within(parsedSummary).getByLabelText("Selected: 4"),
    ).toBeInTheDocument();
    expect(
      within(parsedSummary).getByLabelText("Rough weight: 292 lb"),
    ).toBeInTheDocument();
    expect(
      within(parsedSummary).getByLabelText("Rough volume: 89.7 cu ft"),
    ).toBeInTheDocument();
    expect(
      within(parsedSummary).getByLabelText("No weight: 0"),
    ).toBeInTheDocument();
    expect(
      within(parsedSummary).getByLabelText("No size: 0"),
    ).toBeInTheDocument();
    expect(
      within(parsedSummary).getByLabelText("No load hint: 3"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create units" }));

    await waitFor(() =>
      expect(loadPlannerData.mutations.boxCreate).toHaveBeenCalledTimes(2),
    );
    const firstMediumBoxArgs =
      loadPlannerData.mutations.boxCreate.mock.calls.find(
        ([args]) => args.label === "medium box 1",
      )?.[0];
    expect(firstMediumBoxArgs).not.toHaveProperty("code");
    expect(loadPlannerData.mutations.boxCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        householdId: "household_123",
        moveId: "move_123",
        label: "medium box 1",
        room: "Garage",
        status: "open",
        estimatedWeightLb: 30,
        estimatedVolumeCuFt: 3,
        dimensionsIn: { lengthIn: 18, widthIn: 16, heightIn: 12 },
      }),
    );
    expect(loadPlannerData.mutations.itemCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        householdId: "household_123",
        moveId: "move_123",
        name: "treadmill",
        room: "Garage",
        category: "Large movable unit",
        status: "active",
        disposition: "mover",
        estimatedWeightLb: 220,
        estimatedVolumeCuFt: 82.17,
        dimensionsIn: { lengthIn: 72, widthIn: 34, heightIn: 58 },
        volumeConfidence: "low",
        needsReview: true,
        reviewFlags: ["movableUnitReview"],
        aiTags: ["movable-unit", "loose-item"],
      }),
    );
    expect(loadPlannerData.mutations.itemCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        householdId: "household_123",
        moveId: "move_123",
        name: "camera backpack",
        disposition: "personalTransport",
        requiresPersonalTransport: true,
        estimatedWeightLb: 12,
        estimatedVolumeCuFt: 1.5,
        dimensionsIn: { lengthIn: 14, widthIn: 8, heightIn: 10 },
        volumeConfidence: "low",
        aiTags: ["movable-unit", "loose-item", "personal-transport"],
      }),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "2 new boxes will receive the next B-### codes.",
    );
    // Preview/save parity: the saved rows add up to the previewed rough totals.
    const savedWeights = [
      ...loadPlannerData.mutations.boxCreate.mock.calls,
      ...loadPlannerData.mutations.itemCreate.mock.calls,
    ].map(([args]) => args.estimatedWeightLb as number);
    expect(savedWeights).toHaveLength(4);
    expect(savedWeights.reduce((sum, value) => sum + value, 0)).toBe(292);
  });

  it("creates rough boxes with user-provided box codes", async () => {
    const user = userEvent.setup();

    renderLoadPlannerBoard();

    await user.click(await openRoughIntake(user));
    await user.paste(
      "Garage: B-012 kitchen dishes 35 lb 18x12x12, #13 Christmas totes",
    );
    await user.click(screen.getByRole("button", { name: "Parse list" }));

    expect(screen.getByDisplayValue("B-012")).toBeInTheDocument();
    expect(screen.getByDisplayValue("13")).toBeInTheDocument();
    expect(screen.getByDisplayValue("kitchen dishes")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Christmas totes")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create units" }));

    await waitFor(() =>
      expect(loadPlannerData.mutations.boxCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          householdId: "household_123",
          moveId: "move_123",
          code: "B-012",
          label: "kitchen dishes",
          room: "Garage",
          status: "open",
          estimatedWeightLb: 35,
          estimatedVolumeCuFt: 1.5,
          dimensionsIn: { lengthIn: 18, widthIn: 12, heightIn: 12 },
        }),
      ),
    );
    expect(loadPlannerData.mutations.boxCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        householdId: "household_123",
        moveId: "move_123",
        code: "13",
        label: "Christmas totes",
        room: "Garage",
        status: "open",
      }),
    );
  });

  it("blocks duplicate rough box codes before saving pasted rows", async () => {
    const user = userEvent.setup();

    renderLoadPlannerBoard();

    await user.type(
      await openRoughIntake(user),
      "Garage: B-012 kitchen dishes, b 012 hardware, B-013 books",
    );
    await user.click(screen.getByRole("button", { name: "Parse list" }));

    expect(screen.getAllByText("Duplicate code")).toHaveLength(2);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Resolve duplicate box codes before saving: B-012.",
    );

    await user.click(screen.getByRole("button", { name: "Create units" }));

    expect(loadPlannerData.mutations.boxCreate).not.toHaveBeenCalled();
    expect(loadPlannerData.mutations.boxUpdate).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("kitchen dishes")).toBeInTheDocument();
    expect(screen.getByDisplayValue("hardware")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Resolve duplicate box codes before saving: B-012 appears more than once in this pasted list.",
    );
  });

  it("warns about duplicate loose movable rows without blocking intentional saves", async () => {
    const user = userEvent.setup();

    renderLoadPlannerBoard();

    await user.type(
      await openRoughIntake(user),
      "Living room: Floor lamp 12 lb, floor lamp 10 lb, side table",
    );
    await user.click(screen.getByRole("button", { name: "Parse list" }));

    expect(screen.getAllByText("Duplicate loose")).toHaveLength(2);
    expect(screen.queryByText("Updates existing loose")).not.toBeInTheDocument();
    expect(
      screen.getByText(/Review duplicate loose movable units before saving/),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create units" }));

    await waitFor(() =>
      expect(loadPlannerData.mutations.itemCreate).toHaveBeenCalledTimes(3),
    );
    expect(loadPlannerData.mutations.itemCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        householdId: "household_123",
        moveId: "move_123",
        name: "Floor lamp",
        room: "Living room",
        category: "Large movable unit",
        estimatedWeightLb: 12,
      }),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "3 movable units saved from the rough list",
    );
  });

  it("updates an exact existing loose movable unit instead of duplicating it", async () => {
    const user = userEvent.setup();

    renderLoadPlannerBoard();

    await user.type(
      await openRoughIntake(user),
      "Living room: floor lamp 15 lb 60x10x10 -> Moving truck / Front",
    );
    await user.click(screen.getByRole("button", { name: "Parse list" }));

    expect(screen.getByText("Updates existing loose")).toBeInTheDocument();
    expect(
      screen.getByText(/Exact loose-item matches will update/),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create units" }));

    await waitFor(() =>
      expect(loadPlannerData.mutations.itemUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          householdId: "household_123",
          moveId: "move_123",
          itemId: "item_unboxed",
          room: "Living room",
          estimatedWeightLb: 15,
          estimatedVolumeCuFt: 3.47,
          dimensionsIn: { lengthIn: 60, widthIn: 10, heightIn: 10 },
          weightConfidence: "low",
          volumeConfidence: "low",
          dimensionsConfidence: "low",
          assignedResourceId: "resource_1",
          assignedZoneId: "zone_1",
          assignmentOverrideReason: "Rough list load hint: Moving truck / Front",
          needsReview: true,
        }),
      ),
    );
    expect(loadPlannerData.mutations.itemCreate).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(
      "1 movable unit saved from the rough list (0 created, 1 updated).",
    );
  });

  it("creates rough units with pasted load and zone hints", async () => {
    const user = userEvent.setup();

    renderLoadPlannerBoard();

    await user.type(
      await openRoughIntake(user),
      "Garage: box #20 shop tools -> Moving truck / Front, planer 90 lb -> Moving truck / Front",
    );
    await user.click(screen.getByRole("button", { name: "Parse list" }));

    expect(screen.getByDisplayValue("20")).toBeInTheDocument();
    expect(screen.getByDisplayValue("shop tools")).toBeInTheDocument();
    expect(screen.getByDisplayValue("planer")).toBeInTheDocument();
    expect(screen.getAllByDisplayValue("Moving truck")).toHaveLength(2);
    expect(screen.getAllByDisplayValue("Front")).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Create units" }));

    await waitFor(() =>
      expect(loadPlannerData.mutations.boxCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          householdId: "household_123",
          moveId: "move_123",
          code: "20",
          label: "shop tools",
          room: "Garage",
          assignedResourceId: "resource_1",
          assignedZoneId: "zone_1",
          assignmentOverrideReason:
            "Rough list load hint: Moving truck / Front",
        }),
      ),
    );
    expect(loadPlannerData.mutations.itemCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        householdId: "household_123",
        moveId: "move_123",
        name: "planer",
        room: "Garage",
        category: "Large movable unit",
        estimatedWeightLb: 90,
        assignedResourceId: "resource_1",
        assignedZoneId: "zone_1",
        assignmentOverrideReason: "Rough list load hint: Moving truck / Front",
      }),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "2 load hints were matched to move resources.",
    );
  });

  it("creates rough boxes from a numbered box range", async () => {
    const user = userEvent.setup();

    renderLoadPlannerBoard();

    await user.type(
      await openRoughIntake(user),
      "Garage: boxes 1-3 medium boxes 30 lb 18x16x12",
    );
    await user.click(screen.getByRole("button", { name: "Parse list" }));

    expect(screen.getByDisplayValue("1")).toBeInTheDocument();
    expect(screen.getByDisplayValue("2")).toBeInTheDocument();
    expect(screen.getByDisplayValue("3")).toBeInTheDocument();
    expect(screen.getAllByDisplayValue("medium boxes")).toHaveLength(3);

    await user.click(screen.getByRole("button", { name: "Create units" }));

    await waitFor(() =>
      expect(loadPlannerData.mutations.boxCreate).toHaveBeenCalledTimes(3),
    );
    for (const code of ["1", "2", "3"]) {
      expect(loadPlannerData.mutations.boxCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          householdId: "household_123",
          moveId: "move_123",
          code,
          label: "medium boxes",
          room: "Garage",
          status: "open",
          estimatedWeightLb: 30,
          estimatedVolumeCuFt: 2,
          dimensionsIn: { lengthIn: 18, widthIn: 16, heightIn: 12 },
        }),
      );
    }
  });

  it("keeps unsaved rough rows available when a box save fails mid-batch", async () => {
    const user = userEvent.setup();
    loadPlannerData.mutations.boxCreate
      .mockResolvedValueOnce("box_created")
      .mockRejectedValueOnce(new Error("Duplicate box code."));

    renderLoadPlannerBoard();

    await user.type(
      await openRoughIntake(user),
      "Garage: 3 medium boxes 30 lb 18x16x12",
    );
    await user.click(screen.getByRole("button", { name: "Parse list" }));

    expect(screen.getByDisplayValue("medium box 1")).toBeInTheDocument();
    expect(screen.getByDisplayValue("medium box 2")).toBeInTheDocument();
    expect(screen.getByDisplayValue("medium box 3")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create units" }));

    await waitFor(() =>
      expect(loadPlannerData.mutations.boxCreate).toHaveBeenCalledTimes(2),
    );
    expect(loadPlannerData.mutations.boxCreate).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        householdId: "household_123",
        moveId: "move_123",
        label: "medium box 1",
        room: "Garage",
        status: "open",
      }),
    );
    expect(loadPlannerData.mutations.boxCreate).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        householdId: "household_123",
        moveId: "move_123",
        label: "medium box 2",
        room: "Garage",
        status: "open",
      }),
    );
    expect(screen.queryByDisplayValue("medium box 1")).not.toBeInTheDocument();
    expect(screen.getByDisplayValue("medium box 2")).toBeInTheDocument();
    expect(screen.getByDisplayValue("medium box 3")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "1 movable unit was saved before the batch stopped. 2 rows still need review before retry. Duplicate box code.",
    );
  });

  it("retries only the rough rows left after a partial save", async () => {
    const user = userEvent.setup();
    loadPlannerData.mutations.boxCreate
      .mockResolvedValueOnce("box_created_1")
      .mockRejectedValueOnce(new Error("Network unavailable."))
      .mockResolvedValue("box_created_retry");

    renderLoadPlannerBoard();

    await user.type(
      await openRoughIntake(user),
      "Garage: 3 medium boxes 30 lb 18x16x12",
    );
    await user.click(screen.getByRole("button", { name: "Parse list" }));
    await user.click(screen.getByRole("button", { name: "Create units" }));

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "1 movable unit was saved before the batch stopped. 2 rows still need review before retry.",
      ),
    );
    expect(
      within(screen.getByLabelText("Parsed rough list summary")).getByLabelText(
        "Selected: 2",
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create units" }));

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "2 movable units saved from the rough list (2 created, 0 updated).",
      ),
    );
    const savedLabels = loadPlannerData.mutations.boxCreate.mock.calls.map(
      ([args]) => args.label,
    );
    // Box 1 was saved once; the retry only sends the rows that were left.
    expect(savedLabels).toEqual([
      "medium box 1",
      "medium box 2",
      "medium box 2",
      "medium box 3",
    ]);
    expect(screen.queryByText("Review parsed units")).not.toBeInTheDocument();
  });

  it("moves focus from the launcher into the rough-unit paste box", async () => {
    const user = userEvent.setup();

    renderLoadPlannerBoard();

    const roughList = await openRoughIntake(user);
    await waitFor(() => expect(roughList).toHaveFocus());
  });

  it("resets an open rough-intake draft when the move changes", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <LoadPlannerBoard
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );

    await user.type(
      await openRoughIntake(user),
      "Garage: B-020 shop tools 42 lb",
    );
    await user.click(screen.getByRole("button", { name: "Parse list" }));
    expect(screen.getByText("Review parsed units")).toBeInTheDocument();

    rerender(
      <LoadPlannerBoard
        householdId={"household_123" as Id<"households">}
        moveId={"move_456" as Id<"moves">}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Paste a rough list" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Rough movable unit list"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Review parsed units")).not.toBeInTheDocument();
    expect(loadPlannerData.mutations.boxCreate).not.toHaveBeenCalled();
  });

  it("takes focus on mount only while the loading anchor still holds it", () => {
    const intakeProps = {
      existingBoxes: [],
      existingLooseUnits: [],
      householdId: "household_123" as Id<"households">,
      moveId: "move_123" as Id<"moves">,
      onCreated: vi.fn(),
      resourcesWithZones: [],
      focusOnMount: true,
    };

    // The person moved focus to another control while the chunk loaded.
    const { unmount } = render(
      <>
        <button type="button">Elsewhere</button>
        <div id="anchor-slot" />
      </>,
    );
    screen.getByRole("button", { name: "Elsewhere" }).focus();
    render(<RoughMovableUnitIntake {...intakeProps} />, {
      container: document.getElementById("anchor-slot")!,
    });
    expect(screen.getByRole("button", { name: "Elsewhere" })).toHaveFocus();
    expect(screen.getByLabelText("Rough movable unit list")).not.toHaveFocus();
    unmount();

    // Focus is still on the loading anchor, so the paste box takes it.
    render(
      <div tabIndex={-1} data-rough-intake-anchor="" data-testid="anchor" />,
    );
    const anchorElement = screen.getByTestId("anchor");
    anchorElement.focus();
    render(<RoughMovableUnitIntake {...intakeProps} />, {
      container: anchorElement,
    });
    expect(screen.getByLabelText("Rough movable unit list")).toHaveFocus();
  });

  it("keeps an open rough-intake draft and its retry rows across tab switches", async () => {
    const user = userEvent.setup();
    loadPlannerData.mutations.boxCreate
      .mockResolvedValueOnce("box_created_1")
      .mockRejectedValueOnce(new Error("Network unavailable."))
      .mockResolvedValue("box_created_retry");

    renderLoadPlannerBoard();

    const roughList = await openRoughIntake(user);
    await user.type(roughList, "Garage: 3 medium boxes 30 lb 18x16x12");

    // An unparsed draft survives a trip to another tab.
    await user.click(screen.getByRole("tab", { name: "Board: 1 box" }));
    expect(
      screen.getByLabelText("Rough movable unit list", {
        selector: "textarea",
      }),
    ).not.toBeVisible();
    await user.click(
      screen.getByRole("tab", { name: "Movable units: 2 units" }),
    );
    expect(screen.getByLabelText("Rough movable unit list")).toHaveValue(
      "Garage: 3 medium boxes 30 lb 18x16x12",
    );
    expect(
      screen.queryByRole("button", { name: "Paste a rough list" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Parse list" }));
    await user.click(screen.getByRole("button", { name: "Create units" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "1 movable unit was saved before the batch stopped. 2 rows still need review before retry.",
      ),
    );

    // The rows left after a partial save survive a tab switch too.
    await user.click(
      screen.getByRole("tab", { name: "Loose items: 1 item" }),
    );
    await user.click(
      screen.getByRole("tab", { name: "Movable units: 2 units" }),
    );
    expect(screen.queryByDisplayValue("medium box 1")).not.toBeInTheDocument();
    expect(screen.getByDisplayValue("medium box 2")).toBeInTheDocument();
    expect(screen.getByDisplayValue("medium box 3")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create units" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "2 movable units saved from the rough list (2 created, 0 updated).",
      ),
    );
    expect(
      loadPlannerData.mutations.boxCreate.mock.calls.map(([args]) => args.label),
    ).toEqual(["medium box 1", "medium box 2", "medium box 2", "medium box 3"]);
  });

  it("keeps every rough row available when the first box save fails", async () => {
    const user = userEvent.setup();
    loadPlannerData.mutations.boxCreate.mockRejectedValueOnce(
      new Error("Network unavailable."),
    );

    renderLoadPlannerBoard();

    await user.type(
      await openRoughIntake(user),
      "Garage: 2 medium boxes 30 lb 18x16x12",
    );
    await user.click(screen.getByRole("button", { name: "Parse list" }));
    await user.click(screen.getByRole("button", { name: "Create units" }));

    await waitFor(() =>
      expect(loadPlannerData.mutations.boxCreate).toHaveBeenCalledTimes(1),
    );
    expect(screen.getByDisplayValue("medium box 1")).toBeInTheDocument();
    expect(screen.getByDisplayValue("medium box 2")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "No movable units were saved. Review the rough rows and try again. Network unavailable.",
    );
  });

  it("updates an existing rough box when the pasted code already exists", async () => {
    const user = userEvent.setup();

    renderLoadPlannerBoard();

    await user.type(
      await openRoughIntake(user),
      "Kitchen: BOX-001 kitchen essentials 25 lb 20x12x12",
    );
    await user.click(screen.getByRole("button", { name: "Parse list" }));

    expect(screen.getByText("Updates BOX-001")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create units" }));

    await waitFor(() =>
      expect(loadPlannerData.mutations.boxUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          householdId: "household_123",
          moveId: "move_123",
          boxId: "box_1",
          label: "kitchen essentials",
          room: "Kitchen",
          estimatedWeightLb: 25,
          estimatedVolumeCuFt: 1.67,
          dimensionsIn: { lengthIn: 20, widthIn: 12, heightIn: 12 },
        }),
      ),
    );
    expect(loadPlannerData.mutations.boxCreate).not.toHaveBeenCalled();
  });

  it("assigns a loose movable item directly from the movable-units table", async () => {
    const user = userEvent.setup();

    renderLoadPlannerBoard();

    await user.selectOptions(
      screen.getByLabelText("Resource for Floor lamp"),
      "resource_1",
    );
    await user.selectOptions(
      screen.getByLabelText("Zone for Floor lamp"),
      "zone_1",
    );
    await user.type(
      screen.getByLabelText("Override reason for Floor lamp"),
      "Reviewed loose-item placement.",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Save load assignment for Floor lamp",
      }),
    );

    await waitFor(() =>
      expect(loadPlannerData.mutations.itemUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          householdId: "household_123",
          moveId: "move_123",
          itemId: "item_unboxed",
          assignedResourceId: "resource_1",
          assignedZoneId: "zone_1",
          assignmentOverrideReason: "Reviewed loose-item placement.",
        }),
      ),
    );
  });

  it("assigns a loose movable item directly from mobile cards", async () => {
    const user = userEvent.setup();
    setDesktopViewport(false);

    renderLoadPlannerBoard();

    await user.selectOptions(
      screen.getByLabelText("Mobile Resource for Floor lamp"),
      "resource_1",
    );
    await user.selectOptions(
      screen.getByLabelText("Mobile Zone for Floor lamp"),
      "zone_1",
    );
    await user.type(
      screen.getByLabelText("Mobile Override reason for Floor lamp"),
      "Phone load pass.",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Mobile Save load assignment for Floor lamp",
      }),
    );

    await waitFor(() =>
      expect(loadPlannerData.mutations.itemUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          householdId: "household_123",
          moveId: "move_123",
          itemId: "item_unboxed",
          assignedResourceId: "resource_1",
          assignedZoneId: "zone_1",
          assignmentOverrideReason: "Phone load pass.",
        }),
      ),
    );
  });

  it("bulk-assigns selected boxes and loose movable items from the movable-units table", async () => {
    const user = userEvent.setup();

    renderLoadPlannerBoard();

    await user.click(screen.getByLabelText("Select Kitchen essentials"));
    await user.click(screen.getByLabelText("Select Floor lamp"));
    await user.selectOptions(
      screen.getByLabelText("Mixed-unit bulk assignment resource"),
      "resource_1",
    );
    await user.selectOptions(
      screen.getByLabelText("Mixed-unit bulk assignment zone"),
      "zone_1",
    );
    await user.click(screen.getByLabelText("Mixed-unit bulk assignment override reason"));
    await user.paste("Putting garage overflow in the front zone.");
    await user.click(screen.getByRole("button", { name: "Assign selected" }));

    await waitFor(() =>
      expect(loadPlannerData.mutations.boxUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          householdId: "household_123",
          moveId: "move_123",
          boxId: "box_1",
          assignedResourceId: "resource_1",
          assignedZoneId: "zone_1",
          assignmentOverrideReason:
            "Putting garage overflow in the front zone.",
        }),
      ),
    );
    expect(loadPlannerData.mutations.itemUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        householdId: "household_123",
        moveId: "move_123",
        itemId: "item_unboxed",
        assignedResourceId: "resource_1",
        assignedZoneId: "zone_1",
        assignmentOverrideReason: "Putting garage overflow in the front zone.",
      }),
    );
  });
});
