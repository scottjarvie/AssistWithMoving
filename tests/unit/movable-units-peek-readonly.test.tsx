import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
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
  // A box with no weight or size recorded, so it carries "add …" follow-ups.
  const boxes = [
    {
      box: { _id: "box-test", label: "Synthetic box", code: "B-001", status: "open" },
      contents: [],
      itemCount: 0,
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

// Audit R1 #5: Peek is strictly read-only; the size editor stays one press
// away on the row itself (and on the record's page).
it("shows weight, dimensions and volume as plain facts in Peek and keeps the size editor on the row", async () => {
  const user = userEvent.setup();
  render(
    <MovableUnitsTable
      householdId={"household-test" as Id<"households">}
      moveId={"move-test" as Id<"moves">}
    />,
  );

  const row = screen.getAllByRole("listitem").find((item) => item.textContent?.includes("Synthetic box"))!;
  await user.click(within(row).getByRole("button", { name: "Peek" }));
  const peek = within(row).getByRole("region", { name: /— peek$/ });
  for (const label of ["Weight", "Dimensions", "Volume"]) {
    expect(within(peek).getByText(label)).toBeInTheDocument();
  }
  expect(within(peek).getAllByText("Not recorded").length).toBeGreaterThan(0);
  expect(within(peek).getByText("add weight")).toBeInTheDocument();
  // The only control inside Peek is "Open full page".
  expect(within(peek).getAllByRole("button").map((button) => button.textContent?.trim())).toEqual([
    "Open full page →",
  ]);
  expect(within(peek).queryByRole("button", { name: /Add weight or size/ })).toBeNull();

  const edit = within(row).getByRole("button", { name: "Add weight or size — Synthetic box" });
  expect(peek).not.toContainElement(edit);
  await user.click(edit);
  expect(fixture.push).toHaveBeenCalledTimes(1);
  expect(String(fixture.push.mock.calls[0][0])).toContain("edit=size");
});
