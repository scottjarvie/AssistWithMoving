import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MovableUnitsTable } from "@/components/movable-units-table";
import type { Id } from "../../convex/_generated/dataModel";

const fixture = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("@clerk/nextjs", () => ({ useAuth: () => ({ sessionId: "session-test" }) }));
vi.mock("next/navigation", async () => ({
  ...(await import("../helpers/live-navigation")),
  useRouter: () => ({ push: fixture.push }),
}));
vi.mock("next/link", async () => ({
  default: (await import("../helpers/live-navigation")).LiveLink,
}));
vi.mock("convex/react", async () => {
  const { getFunctionName } = await import("convex/server");
  const empty: unknown[] = [];
  const boxes = [
    {
      box: {
        _id: "box-1",
        label: "Kitchen pots and cast iron skillet",
        code: "B-001",
        status: "open",
        room: "Kitchen",
      },
      contents: [],
      itemCount: 3,
    },
    {
      box: {
        _id: "box-2",
        label: "Study reference books",
        code: "B-002",
        status: "packed",
        room: "Study",
      },
      contents: [],
      itemCount: 8,
    },
  ];
  const noop = vi.fn();
  return {
    useAction: () => noop,
    useConvexAuth: () => ({ isAuthenticated: true }),
    useMutation: () => noop,
    useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
      if (args === "skip") return undefined;
      return getFunctionName(ref) === "boxes:listForMove" ? boxes : empty;
    },
  };
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("MovableUnitsTable mobile-first inventory and table hygiene", () => {
  it("defaults to Recipe 02 list rows and collapses stat filters behind a mobile Filters toggle with active count", async () => {
    const user = userEvent.setup();
    render(
      <MovableUnitsTable
        householdId={"household-test" as Id<"households">}
        moveId={"move-test" as Id<"moves">}
      />,
    );

    // Defaults to Recipe 02 list rows (no <table> mounted).
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);

    // Mobile Filters toggle starts collapsed and expands on click.
    const mobileFiltersToggle = screen.getByRole("button", { name: /^Filters/ });
    expect(mobileFiltersToggle).toHaveAttribute("aria-expanded", "false");
    await user.click(mobileFiltersToggle);
    expect(mobileFiltersToggle).toHaveAttribute("aria-expanded", "true");

    // Activating a stat filter updates the mobile Filters badge count.
    const boxesChip = screen.getByRole("button", { name: "2 boxes" });
    await user.click(boxesChip);
    expect(within(mobileFiltersToggle).getByText("1")).toBeInTheDocument();
  });

  it("renders a non-sticky horizontally scrollable table with a generous Unit column when switched to Table view", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <MovableUnitsTable
        householdId={"household-test" as Id<"households">}
        moveId={"move-test" as Id<"moves">}
      />,
    );

    // Switch to table view via ManifestTools toggle.
    await user.click(screen.getByRole("button", { name: "List view" }));

    const table = screen.getByRole("table", { name: "Movable units" });
    expect(table).toBeInTheDocument();

    const scrollContainer = container.querySelector('[data-slot="data-table-scroll"]');
    expect(scrollContainer).not.toBeNull();
    expect(scrollContainer?.className).toContain("overflow-x-auto");
    expect(scrollContainer?.className).toContain("max-w-full");

    // Zero sticky cells or headers.
    const stickyEls = table.querySelectorAll('[class*="sticky"]');
    expect(stickyEls).toHaveLength(0);

    // Generous readable Unit column header.
    const unitHeader = screen.getByRole("columnheader", { name: /Unit/ });
    expect(unitHeader.className).toContain("min-w-[16rem]");
  });
});
