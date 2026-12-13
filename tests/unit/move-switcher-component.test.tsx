import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import type { MoveWorkspaceValue } from "@/components/move-workspace-context";

const routerMock = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
}));

const routeMock = vi.hoisted(() => ({
  pathname: "/app/moves/move_current/inventory",
}));

const workspaceMock = vi.hoisted(() => {
  const activeMoves = [
    {
      _id: "move_current" as Id<"moves">,
      _creationTime: 1,
      householdId: "household_123" as Id<"households">,
      title: "Phoenix apartment",
      type: "local" as const,
      status: "active" as const,
      origin: "Tempe",
      destination: "Phoenix",
      unitSystem: "imperial" as const,
      createdByUserId: "user_123" as Id<"users">,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      _id: "move_denver" as Id<"moves">,
      _creationTime: 2,
      householdId: "household_123" as Id<"households">,
      title: "Denver storage",
      type: "storage" as const,
      status: "planning" as const,
      origin: "Mesa",
      destination: "Denver",
      unitSystem: "imperial" as const,
      createdByUserId: "user_123" as Id<"users">,
      createdAt: 2,
      updatedAt: 2,
    },
    ...Array.from({ length: 34 }, (_, index) => ({
      _id: `move_bulk_${index}` as Id<"moves">,
      _creationTime: index + 3,
      householdId: "household_123" as Id<"households">,
      title: `Bulk move ${String(index + 1).padStart(2, "0")}`,
      type: "local" as const,
      status: "planning" as const,
      origin: "Salt Lake City",
      destination: "Cedar City",
      unitSystem: "imperial" as const,
      createdByUserId: "user_123" as Id<"users">,
      createdAt: index + 3,
      updatedAt: index + 3,
    })),
  ];

  return {
    activeMoves,
    selectMove: vi.fn(),
  };
});

vi.mock("next/navigation", () => ({
  usePathname: () => routeMock.pathname,
  useRouter: () => routerMock,
}));

vi.mock("@/components/move-workspace-context", () => ({
  useMoveWorkspace: () =>
    ({
      householdId: "household_123" as Id<"households">,
      selectHousehold: vi.fn(),
      households: [],
      moves: workspaceMock.activeMoves,
      activeMoves: workspaceMock.activeMoves,
      moveId: "move_current" as Id<"moves">,
      selectMove: workspaceMock.selectMove,
      selectedMove: workspaceMock.activeMoves[0],
      featureFlags: [],
      loadingIdentity: false,
      loadingHouseholds: false,
      loadingMoves: false,
      loadingParticipantMoves: false,
      moveLinkMessage: null,
    }) satisfies MoveWorkspaceValue,
}));

import { CaptureMoveSwitcher } from "@/components/capture-move-switcher";
import { MoveSwitcher } from "@/components/move-switcher";
import { MoveWorkspaceHeader } from "@/components/move-workspace-header";

describe("MoveSwitcher", () => {
  beforeEach(() => {
    workspaceMock.selectMove.mockClear();
    routerMock.push.mockClear();
    routerMock.replace.mockClear();
    routeMock.pathname = "/app/moves/move_current/inventory";
  });

  async function switchTo(name: string) {
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Phoenix apartment" }));
    await user.click(screen.getByRole("button", { name: `Switch to ${name}` }));
  }

  it.each([
    ["/app/items", "?q=lamp&owner=person_1&page=2", "?q=lamp"],
    ["/app/items", "?owner=unassigned&page=2", "?owner=unassigned"],
    ["/app/movable-units", "?show=boxes&group=Kitchen&page=3", "?show=boxes"],
    ["/app/spaces-transport", "?in=space_1&needs=size&page=2", "?needs=size"],
    ["/app/queue", "?state=done&owner=user_2&page=2", "?state=done"],
  ])(
    "leaves the old move's page and places behind on %s%s",
    async (pathname, before, after) => {
      routeMock.pathname = pathname;
      window.history.replaceState(null, "", pathname + before);
      render(<MoveSwitcher />);
      await switchTo("Denver storage");
      expect(workspaceMock.selectMove).toHaveBeenCalledWith("move_denver");
      expect(window.location.pathname + window.location.search).toBe(
        pathname + after,
      );
      expect(routerMock.replace).not.toHaveBeenCalled();
    },
  );

  it("keeps the page when the same move is picked again", async () => {
    routeMock.pathname = "/app/items";
    window.history.replaceState(null, "", "/app/items?page=2");
    render(<MoveSwitcher />);
    await switchTo("Phoenix apartment");
    expect(window.location.search).toBe("?page=2");
  });

  it("clears them from the other two move pickers as well", async () => {
    const user = userEvent.setup();
    routeMock.pathname = "/app/spaces-transport";
    for (const picker of [
      <CaptureMoveSwitcher key="capture" />,
      <MoveWorkspaceHeader key="header" title="Spaces" description="" />,
    ]) {
      window.history.replaceState(
        null,
        "",
        "/app/spaces-transport?in=space_1&page=2",
      );
      const view = render(picker);
      await user.selectOptions(screen.getByRole("combobox"), "move_denver");
      expect(window.location.search).toBe("");
      view.unmount();
    }
  });

  it("keeps a 35+ move workspace searchable and keyboard-switchable", async () => {
    const user = userEvent.setup();
    render(<MoveSwitcher />);

    const trigger = screen.getByRole("button", { name: /Phoenix apartment/i });
    expect(trigger).toHaveClass("min-w-0", "flex-1", "sm:flex-none");

    await user.click(trigger);

    const search = screen.getByRole("searchbox", {
      name: "Search active moves",
    });
    await waitFor(() => expect(search).toHaveFocus());
    expect(screen.getByRole("status")).toHaveTextContent("36 moves");

    await user.type(search, "Denver");
    expect(screen.getByRole("status")).toHaveTextContent("1 of 36 moves");
    expect(
      screen.getByRole("button", { name: "Switch to Denver storage" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Switch to Bulk move 01" }),
    ).not.toBeInTheDocument();

    await user.keyboard("{ArrowDown}{Enter}");

    expect(workspaceMock.selectMove).toHaveBeenCalledWith("move_denver");
    expect(routerMock.replace).toHaveBeenCalledWith(
      "/app/moves/move_denver/inventory",
    );

    const updatedTrigger = screen.getByRole("button", {
      name: "Phoenix apartment",
    });
    expect(updatedTrigger).toHaveFocus();

    await user.click(updatedTrigger);
    await waitFor(() =>
      expect(
        screen.getByRole("searchbox", { name: "Search active moves" }),
      ).toHaveFocus(),
    );
    await user.keyboard("{Escape}");
    expect(updatedTrigger).toHaveFocus();
  });
});
