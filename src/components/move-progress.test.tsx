import { act } from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import type { MovableUnit } from "@/lib/movable-units";
import type { InventoryItem } from "@/lib/inventory-types";
import { MoveProgress, periodStart } from "@/components/move-progress";

afterEach(() => {
  window.history.replaceState(null, "", "/");
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function makeUnit(
  overrides: Partial<MovableUnit> & {
    id: string;
    name: string;
    createdAt: number;
  },
): MovableUnit {
  return {
    kind: "box",
    recordId: overrides.id as Id<"boxes">,
    label: overrides.name,
    status: "packing",
    roomLabel: "Kitchen",
    destinationLabel: "Unset",
    itemCountLabel: "0 items",
    densityLabel: "—",
    weightLabel: "—",
    weightSourceLabel: "—",
    dimensionsLabel: "—",
    volumeLabel: "—",
    assignmentLocked: false,
    assignmentLabel: "Unassigned",
    assignmentState: "unassigned",
    ...overrides,
  } as MovableUnit;
}

function makeItem(
  overrides: Omit<Partial<InventoryItem>, "_id"> & {
    _id: string;
    name: string;
    _creationTime: number;
  },
): InventoryItem {
  return {
    householdId: "house-1" as Id<"households">,
    moveId: "move-1" as Id<"moves">,
    room: "Living room",
    status: "active",
    ...overrides,
    _id: overrides._id as Id<"items">,
  } as InventoryItem;
}

describe("MoveProgress", () => {
  it("computes DST-safe contiguous boundaries across America/Santiago Sep 6–7, 2026 without gaps or overlap", () => {
    const anchor = new Date(2026, 8, 7, 12, 0, 0).getTime();
    const edges = Array.from({ length: 8 }, (_, i) =>
      periodStart(anchor, "Day", i - 6),
    );

    // Every consecutive pair forms a strictly increasing contiguous boundary.
    for (let i = 0; i < 7; i++) {
      expect(edges[i].getTime()).toBeLessThan(edges[i + 1].getTime());
    }

    // Verify Sep 5, Sep 6 (DST spring-forward), and Sep 7 are distinct calendar dates.
    expect(edges[4].getFullYear()).toBe(2026);
    expect(edges[4].getMonth()).toBe(8);
    expect(edges[4].getDate()).toBe(5);
    expect(edges[5].getDate()).toBe(6);
    expect(edges[6].getDate()).toBe(7);
    expect(edges[7].getDate()).toBe(8);

    // Check timestamps near midnight on Sep 5 / Sep 6 / Sep 7 land in exactly one bucket.
    const samples = [
      edges[5].getTime() - 1,
      edges[5].getTime(),
      edges[6].getTime() - 1,
      edges[6].getTime(),
    ];
    for (const ts of samples) {
      const hits = edges
        .slice(0, 7)
        .filter((start, i) => ts >= start.getTime() && ts < edges[i + 1].getTime());
      expect(hits).toHaveLength(1);
    }
  });

  it("hydrates cleanly with zero React hydration warnings", async () => {
    const now = new Date(2026, 8, 7, 12, 0, 0).getTime();
    vi.useFakeTimers();
    vi.setSystemTime(now);

    const units = [
      makeUnit({ id: "b1", name: "Dishes", createdAt: now - 3600_000 }),
    ];
    const ssrHtml = renderToString(
      <MoveProgress
        units={units}
        items={[]}
        moveId="move-1"
        onUnits={vi.fn()}
      />,
    );

    const host = document.createElement("div");
    host.innerHTML = ssrHtml;
    document.body.appendChild(host);

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(
          host,
          <MoveProgress
            units={units}
            items={[]}
            moveId="move-1"
            onUnits={vi.fn()}
          />,
        );
      });
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        root?.unmount();
      });
      host.remove();
    }
  });

  it("supports clickable period bars, drill-down search/sort, Clear period, sibling <When>, and permanent reset across Week -> Day -> Week", async () => {
    const user = userEvent.setup();
    const now = new Date(2026, 8, 7, 12, 0, 0).getTime();
    vi.spyOn(Date, "now").mockReturnValue(now);

    const units = [
      makeUnit({
        id: "b1",
        name: "Zebra plates",
        roomLabel: "Kitchen",
        createdAt: now - 10_000,
      }),
      makeUnit({
        id: "b2",
        name: "Alpha mugs",
        roomLabel: "Dining room",
        createdAt: now - 5_000,
      }),
    ];

    const { container } = render(
      <MoveProgress
        units={units}
        items={[]}
        moveId="move-1"
        onUnits={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: /Boxes/i }));

    const bars = within(
      screen.getByRole("list", { name: "Boxes by date added" }),
    ).getAllByRole("button");
    expect(bars).toHaveLength(7);
    expect(bars[6].getAttribute("aria-label")).toContain("in progress");
    expect(bars[6].getAttribute("aria-label")).toContain("2 records");

    // Click the current in-progress bar.
    await user.click(bars[6]);
    expect(bars[6]).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("2 records")).toBeInTheDocument();

    // Verify ZERO nested buttons or anchors inside the drill-down list.
    expect(container.querySelector("button button")).toBeNull();
    expect(container.querySelector("a button")).toBeNull();
    expect(container.querySelector("button a")).toBeNull();

    // Default sort is Newest: Alpha mugs first, then Zebra plates.
    const linksBefore = screen
      .getAllByRole("link")
      .filter((el) => el.getAttribute("href")?.startsWith("/app/boxes/"));
    expect(linksBefore.map((el) => el.textContent)).toEqual([
      "Alpha mugs",
      "Zebra plates",
    ]);

    // Sort by Oldest.
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Sort period records" }),
      "oldest",
    );
    const linksOldest = screen
      .getAllByRole("link")
      .filter((el) => el.getAttribute("href")?.startsWith("/app/boxes/"));
    expect(linksOldest.map((el) => el.textContent)).toEqual([
      "Zebra plates",
      "Alpha mugs",
    ]);

    // Sort by Name A–Z.
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Sort period records" }),
      "name",
    );
    const linksName = screen
      .getAllByRole("link")
      .filter((el) => el.getAttribute("href")?.startsWith("/app/boxes/"));
    expect(linksName.map((el) => el.textContent)).toEqual([
      "Alpha mugs",
      "Zebra plates",
    ]);

    // Search by room.
    const search = screen.getByRole("searchbox", {
      name: "Search records in period",
    });
    await user.type(search, "dining");
    expect(screen.getByRole("link", { name: "Alpha mugs" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Zebra plates" })).toBeNull();

    // Permanent reset: Week -> Day -> Week must NOT resurrect stale drill-down.
    await user.click(screen.getByRole("button", { name: "Day" }));
    expect(screen.queryByRole("button", { name: "Clear period" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Week" }));
    expect(screen.queryByRole("button", { name: "Clear period" })).toBeNull();

    // Re-open bar and clear via "Clear period".
    const refreshedBars = within(
      screen.getByRole("list", { name: "Boxes by date added" }),
    ).getAllByRole("button");
    await user.click(refreshedBars[6]);
    expect(screen.getByRole("button", { name: "Clear period" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Clear period" }));
    expect(screen.queryByRole("button", { name: "Clear period" })).toBeNull();
  });

  it("renders History with sibling <When>, inline search, and sort with zero nested interactive controls", async () => {
    const user = userEvent.setup();
    const now = new Date(2026, 8, 7, 12, 0, 0).getTime();
    vi.spyOn(Date, "now").mockReturnValue(now);

    const units = [
      makeUnit({
        id: "b1",
        name: "Books box",
        roomLabel: "Study",
        createdAt: now - 120_000,
      }),
    ];
    const items = [
      makeItem({
        _id: "i1",
        name: "Coffee grinder",
        room: "Kitchen",
        _creationTime: now - 60_000,
      }),
    ];

    const { container } = render(
      <MoveProgress
        units={units}
        items={items}
        moveId="move-1"
        onUnits={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "History" }));

    expect(container.querySelector("button button")).toBeNull();
    expect(container.querySelector("a button")).toBeNull();
    expect(container.querySelector("button a")).toBeNull();

    const search = screen.getByRole("searchbox", {
      name: "Search history records",
    });
    await user.type(search, "study");
    expect(screen.getByRole("link", { name: "Books box" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Coffee grinder" })).toBeNull();

    await user.clear(search);
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Sort history records" }),
      "oldest",
    );
    const links = screen.getAllByRole("link");
    expect(links.map((el) => el.textContent)).toEqual([
      "Books box",
      "Coffee grinder",
    ]);
  });

  it("syncs URL params omitting defaults, preserves unrelated params/hash, strips Next.js internal history keys, and preserves drill-down focus across unrelated popstate", async () => {
    const user = userEvent.setup();
    const now = new Date(2026, 8, 7, 12, 0, 0).getTime();
    vi.spyOn(Date, "now").mockReturnValue(now);

    window.history.replaceState(
      {
        customKey: "keep-me",
        __NA: true,
        _N: true,
        __PRIVATE_NEXTJS_INTERNALS_TREE: ["tree"],
      },
      "",
      "/app/moves/move-1?foo=bar&progressRoom=Kitchen#summary",
    );

    const replaceSpy = vi.spyOn(window.history, "replaceState");

    const units = [
      makeUnit({
        id: "b1",
        name: "Kettle box",
        roomLabel: "Kitchen",
        createdAt: now - 5_000,
      }),
      makeUnit({
        id: "b2",
        name: "Desk lamp",
        roomLabel: "Study",
        createdAt: now - 5_000,
      }),
    ];

    render(
      <MoveProgress
        units={units}
        items={[]}
        moveId="move-1"
        onUnits={vi.fn()}
      />,
    );

    // Hydrated room from URL.
    expect(screen.getByRole("combobox", { name: "View by" })).toHaveValue(
      "Kitchen",
    );

    // Expand Boxes and change grain to Day -> triggers replaceState with stripped Next.js internal flags.
    await user.click(screen.getByRole("button", { name: /Boxes/i }));
    await user.click(screen.getByRole("button", { name: "Day" }));

    expect(replaceSpy).toHaveBeenCalled();
    const [passedState, , passedHref] = replaceSpy.mock.calls.at(-1)!;
    expect(passedState).toEqual({ customKey: "keep-me" });
    expect(passedState).not.toHaveProperty("__NA");
    expect(passedState).not.toHaveProperty("_N");
    expect(passedState).not.toHaveProperty("__PRIVATE_NEXTJS_INTERNALS_TREE");
    expect(passedHref).toBe(
      "/app/moves/move-1?foo=bar&progressRoom=Kitchen&progressGrain=Day#summary",
    );

    // Open drill-down bar, type in search, keep focus.
    const bars = within(
      screen.getByRole("list", { name: "Boxes by date added" }),
    ).getAllByRole("button");
    await user.click(bars[6]);
    const searchInput = screen.getByRole("searchbox", {
      name: "Search records in period",
    });
    await user.type(searchInput, "ket");
    expect(document.activeElement).toBe(searchInput);

    // Fire an UNRELATED popstate (foo changed, progress params unchanged).
    window.history.replaceState(
      null,
      "",
      "/app/moves/move-1?foo=updated&progressRoom=Kitchen&progressGrain=Day#other",
    );
    fireEvent(window, new PopStateEvent("popstate"));

    // Selected period, search input DOM node, value, and focus MUST be preserved.
    const afterInput = screen.getByRole("searchbox", {
      name: "Search records in period",
    });
    expect(afterInput).toBe(searchInput);
    expect(afterInput).toHaveValue("ket");
    expect(document.activeElement).toBe(searchInput);

    // Now fire a popstate that actually changes progressGrain -> clears drill-down.
    window.history.replaceState(
      null,
      "",
      "/app/moves/move-1?foo=updated&progressRoom=Kitchen&progressGrain=Month#other",
    );
    fireEvent(window, new PopStateEvent("popstate"));
    expect(screen.queryByRole("button", { name: "Clear period" })).toBeNull();
    expect(screen.getByRole("button", { name: "Month" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("refreshes the mounted clock for same-day arrivals, midnight rollover, and scheduled midnight timer with clean unmount cleanup", () => {
    vi.useFakeTimers();

    // 1. Same-day arrival after mount (12:00 -> 12:02 with record created at 12:01).
    const noon = new Date(2026, 8, 7, 12, 0, 0);
    vi.setSystemTime(noon);
    window.history.replaceState(
      null,
      "",
      "/app/moves/move-1?progressGrain=Day",
    );

    const { rerender, unmount } = render(
      <MoveProgress
        units={[]}
        items={[]}
        moveId="move-1"
        onUnits={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Boxes/i }));
    const initialBars = within(
      screen.getByRole("list", { name: "Boxes by date added" }),
    ).getAllByRole("button");
    expect(initialBars[6]).toHaveAttribute(
      "aria-label",
      expect.stringContaining("0 records, in progress"),
    );

    vi.setSystemTime(new Date(2026, 8, 7, 12, 2, 0));
    const noonBox = makeUnit({
      id: "noon-box",
      name: "Noon box",
      roomLabel: "Kitchen",
      createdAt: new Date(2026, 8, 7, 12, 1, 0).getTime(),
    });
    rerender(
      <MoveProgress
        units={[noonBox]}
        items={[]}
        moveId="move-1"
        onUnits={vi.fn()}
      />,
    );

    const sameDayBars = within(
      screen.getByRole("list", { name: "Boxes by date added" }),
    ).getAllByRole("button");
    expect(sameDayBars[6]).toHaveAttribute(
      "aria-label",
      expect.stringContaining("1 record, in progress"),
    );
    fireEvent.click(sameDayBars[6]);
    expect(screen.getByRole("link", { name: "Noon box" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear period" }));

    unmount();
    expect(vi.getTimerCount()).toBe(0);

    // 2. Midnight rollover: mount at Sep 7 23:59, advance to Sep 8 00:01 and rerender with a midnight box.
    vi.setSystemTime(new Date(2026, 8, 7, 23, 59, 0));
    const sep8Label = new Date(2026, 8, 8, 0, 0, 0).toLocaleDateString(
      undefined,
      { month: "short", day: "numeric", year: "numeric" },
    );
    const sep9Label = new Date(2026, 8, 9, 0, 0, 0).toLocaleDateString(
      undefined,
      { month: "short", day: "numeric", year: "numeric" },
    );

    const view2 = render(
      <MoveProgress
        units={[]}
        items={[]}
        moveId="move-1"
        onUnits={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Boxes/i }));

    vi.setSystemTime(new Date(2026, 8, 8, 0, 1, 0));
    const midnightBox = makeUnit({
      id: "midnight-box",
      name: "Midnight box",
      roomLabel: "Kitchen",
      createdAt: new Date(2026, 8, 8, 0, 0, 0).getTime(),
    });
    view2.rerender(
      <MoveProgress
        units={[midnightBox]}
        items={[]}
        moveId="move-1"
        onUnits={vi.fn()}
      />,
    );

    const sep8Bars = within(
      screen.getByRole("list", { name: "Boxes by date added" }),
    ).getAllByRole("button");
    expect(sep8Bars[6]).toHaveAttribute(
      "aria-label",
      `${sep8Label}, 1 record, in progress`,
    );
    fireEvent.click(sep8Bars[6]);
    expect(
      screen.getByRole("link", { name: "Midnight box" }),
    ).toBeInTheDocument();

    // 3. Passive midnight timer advances to Sep 9 with zero data change, and unmount cleans up timers.
    vi.setSystemTime(new Date(2026, 8, 8, 23, 59, 30));
    fireEvent(window, new Event("focus"));
    act(() => {
      vi.advanceTimersByTime(31_000);
    });

    const sep9Bars = within(
      screen.getByRole("list", { name: "Boxes by date added" }),
    ).getAllByRole("button");
    expect(sep9Bars[6]).toHaveAttribute(
      "aria-label",
      `${sep9Label}, 0 records, in progress`,
    );
    expect(sep9Bars[5]).toHaveAttribute(
      "aria-label",
      `${sep8Label}, 1 record`,
    );

    view2.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
