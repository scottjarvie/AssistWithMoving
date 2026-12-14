import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import { moveDayCacheKey } from "@/lib/move-day";

const apiMock = vi.hoisted(() => ({
  boxes: {
    listForMove: "boxes.listForMove",
    update: "boxes.update",
  },
  items: {
    update: "items.update",
  },
  transportResources: {
    listForMoveWithZones: "transportResources.listForMoveWithZones",
  },
}));

const moveDayData = vi.hoisted(() => ({
  boxes: [
    {
      box: {
        _id: "box_ready" as Id<"boxes">,
        _creationTime: 1,
        householdId: "household_123" as Id<"households">,
        moveId: "move_123" as Id<"moves">,
        code: "BOX-READY",
        label: "Kitchen dishes",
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
      contents: [],
      itemCount: 0,
    },
    {
      box: {
        _id: "box_damaged" as Id<"boxes">,
        _creationTime: 1,
        householdId: "household_123" as Id<"households">,
        moveId: "move_123" as Id<"moves">,
        code: "BOX-DAMAGE",
        label: "Floor lamp",
        room: "Living room",
        destinationRoom: "Living room",
        status: "damaged",
        assignmentWarnings: ["needs review"],
        assignmentHardBlocks: [],
        assignmentLocked: false,
        moveDayNote: "Shade cracked.",
        createdByUserId: "user_123" as Id<"users">,
        createdAt: 1,
        updatedAt: 1,
      } as unknown as Doc<"boxes">,
      contents: [],
      itemCount: 1,
    },
  ],
  resources: [],
  liveDataReady: true,
  userId: "user_a" as string | null,
  mutation: vi.fn(),
}));

vi.mock("next/navigation", () => import("../helpers/live-navigation"));
vi.mock("next/link", async () => ({
  default: (await import("../helpers/live-navigation")).LiveLink,
}));

vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({ user: moveDayData.userId ? { id: moveDayData.userId } : null }),
}));

vi.mock("../../convex/_generated/api", () => ({
  api: apiMock,
}));

vi.mock("convex/react", () => ({
  useMutation: () => moveDayData.mutation,
  useQuery: (query: string) => {
    if (!moveDayData.liveDataReady) return undefined;
    switch (query) {
      case apiMock.boxes.listForMove:
        return moveDayData.boxes;
      case apiMock.transportResources.listForMoveWithZones:
        return moveDayData.resources;
      default:
        return undefined;
    }
  },
}));

import { MoveDayView } from "@/components/move-day-view";

const moveId = "move_123" as Id<"moves">;

function renderMoveDayView() {
  return render(
    <MoveDayView
      householdId={"household_123" as Id<"households">}
      moveId={moveId}
    />,
  );
}

describe("MoveDayView", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/app/moves/move_123/move-day");
    window.localStorage.clear();
    moveDayData.liveDataReady = true;
    moveDayData.userId = "user_a";
    moveDayData.mutation.mockReset();
  });

  afterEach(() => vi.restoreAllMocks());

  it("reopens offline with the same user's checklist and hides it from other identities", () => {
    const userACacheKey = moveDayCacheKey("user_a", moveId);
    renderMoveDayView().unmount();
    const userACache = window.localStorage.getItem(userACacheKey);
    expect(userACache).not.toBeNull();
    expect(JSON.parse(userACache!)).toMatchObject({ userId: "user_a", moveId });

    moveDayData.liveDataReady = false;
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    const offlineView = renderMoveDayView();
    expect(screen.getByRole("list", { name: "Cached move day boxes" })).toBeInTheDocument();
    expect(screen.getByText("BOX-READY")).toBeInTheDocument();
    expect(screen.getByText(/Offline\. Showing last-known checklist/)).toBeInTheDocument();
    offlineView.unmount();

    // Exercise payload ownership even if a cached entry is stored under the wrong key.
    window.localStorage.setItem(moveDayCacheKey("user_b", moveId), userACache!);
    moveDayData.userId = "user_b";
    renderMoveDayView();
    expect(screen.queryByRole("list", { name: "Cached move day boxes" })).not.toBeInTheDocument();
    expect(screen.queryByText("BOX-READY")).not.toBeInTheDocument();
  });

  it("skips browser cache reads and writes without a signed-in user", () => {
    const getItem = vi.spyOn(window.Storage.prototype, "getItem");
    const setItem = vi.spyOn(window.Storage.prototype, "setItem");
    moveDayData.userId = null;
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    moveDayData.liveDataReady = false;
    const signedOutView = renderMoveDayView();
    expect(screen.queryByRole("list", { name: "Cached move day boxes" })).not.toBeInTheDocument();
    signedOutView.unmount();

    moveDayData.liveDataReady = true;
    renderMoveDayView();
    expect(getItem).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  });

  it("opens on checklist work and keeps exceptions, progress, and offline details separate", async () => {
    const user = userEvent.setup();

    renderMoveDayView();

    expect(screen.getByRole("tab", { name: "Checklist" })).toHaveAttribute(
      "data-state",
      "active",
    );
    expect(
      screen.getByText(
        "Scan, filter, and update ready boxes during the active crew workflow.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Move Day box lookup")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "All: 2 boxes" }),
    ).toHaveAttribute("data-variant", "default");
    expect(
      screen.getByRole("button", { name: "All: 2 boxes" }),
    ).toBeInTheDocument();
    expect(screen.getByText("BOX-DAMAGE")).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name:"Loaded: 0 boxes"}));
    await user.click(screen.getByRole("button", {name:"Show all 2"}));
    expect(screen.getByText("BOX-DAMAGE")).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name:"Ready: 1 boxes"}));
    expect(
      screen.getByText(
        "Sealed or staged boxes ready for the next crew action.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("BOX-READY")).toBeInTheDocument();
    expect(screen.queryByText("BOX-DAMAGE")).not.toBeInTheDocument();
    expect(screen.queryByText("Status progress")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Offline and crew safety"),
    ).not.toBeInTheDocument();

    const readyCard = screen.getByRole("listitem", {
      name: "Move day box BOX-READY",
    });
    expect(
      within(readyCard).getByRole("button", { name: /Next\s+Staged/ }),
    ).toBeInTheDocument();
    expect(
      within(readyCard).getByRole("button", { name: "Missing" }),
    ).toBeInTheDocument();
    expect(
      within(readyCard).getByRole("button", { name: "Damaged" }),
    ).toBeInTheDocument();
    const otherStatuses = within(readyCard)
      .getByText("Other statuses")
      .closest("details");
    expect(otherStatuses).not.toHaveAttribute("open");

    await user.click(within(readyCard).getByText("Other statuses"));
    expect(otherStatuses).toHaveAttribute("open");
    expect(
      within(readyCard).getByRole("button", { name: "Loaded" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "All: 2 boxes" }));
    expect(
      screen.getByText("All active boxes in this move."),
    ).toBeInTheDocument();
    expect(screen.getByText("BOX-READY")).toBeInTheDocument();
    expect(screen.getByText("BOX-DAMAGE")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Exceptions" }));
    expect(screen.getByRole("tab", { name: "Exceptions" })).toHaveAttribute(
      "data-state",
      "active",
    );
    expect(
      screen.getByText(
        "Focus only on missing, damaged, warning, and hard-blocked boxes.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("BOX-DAMAGE")).toBeInTheDocument();
    expect(screen.getByText("needs review")).toBeInTheDocument();
    expect(screen.queryByText("BOX-READY")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Progress" }));
    expect(
      screen.getByText(
        "Check loaded, delivered, and exception totals without the scan list.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Status progress")).toBeInTheDocument();
    expect(screen.getByText("2 boxes")).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Move Day box lookup"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Offline" }));
    expect(screen.getByText("Offline and crew safety")).toBeInTheDocument();
    expect(screen.getByText("Cached checklist")).toBeInTheDocument();
    expect(
      screen.getByText("Online. Status changes sync to the move record."),
    ).toBeInTheDocument();
  });

  it("opens progress when routed to the move-day progress hash", async () => {
    window.history.replaceState(
      null,
      "",
      "/app/moves/move_123/move-day#move-day-progress",
    );

    renderMoveDayView();

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Progress" })).toHaveAttribute(
        "data-state",
        "active",
      ),
    );
    expect(screen.getByText("Status progress")).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Move Day box lookup"),
    ).not.toBeInTheDocument();
  });

  describe("with more boxes than one page", () => {
    const original = moveDayData.boxes;
    const make = (status: string, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        ...original[0],
        box: {
          ...original[0].box,
          _id: `${status}_${index}` as Id<"boxes">,
          code: `${status.toUpperCase()}-${index + 1}`,
          status,
        } as unknown as Doc<"boxes">,
      }));
    beforeEach(() => {
      moveDayData.boxes = [...make("sealed", 70), ...make("damaged", 70)];
    });
    afterEach(() => {
      moveDayData.boxes = original;
    });

    it("starts each tab at page 1 and keeps the lookup", async () => {
      const user = userEvent.setup();
      window.history.replaceState(null, "", "/day?q=kitchen&page=2");
      renderMoveDayView();
      expect(screen.getByText(/^\d+–\d+ of 140$/)).not.toHaveTextContent(/^1–/);

      await user.click(screen.getByRole("tab", { name: "Exceptions" }));
      expect(window.location.search).toBe("?q=kitchen");
      expect(screen.getByText(/^1–\d+ of 70$/)).toBeInTheDocument();

      await user.click(screen.getByRole("link", { name: "Next page" }));
      expect(window.location.search).toBe("?q=kitchen&page=2");
      await user.click(screen.getByRole("tab", { name: "Checklist" }));
      expect(window.location.search).toBe("?q=kitchen");
      expect(screen.getByText(/^1–\d+ of 140$/)).toBeInTheDocument();
    });

    it("says when the address asks for a page past the end", () => {
      window.history.replaceState(null, "", "/day?show=all&page=9000");
      renderMoveDayView();
      expect(screen.getByText(/Page 9,000 is past the end/)).toBeInTheDocument();
      expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Go to page 1" })).toHaveAttribute(
        "href",
        "/day?show=all",
      );
    });
  });
});
