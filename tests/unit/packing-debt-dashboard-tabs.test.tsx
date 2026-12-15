import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";

const apiMock = vi.hoisted(() => ({
  packingDebt: {
    summaryForMove: "packingDebt.summaryForMove",
  },
}));

const packingDebtSummary = vi.hoisted(() => ({
  counts: {
    openMetricCount: 4,
    totalOpenSignals: 9,
  },
  topActions: [
    {
      key: "needsReview",
      label: "Review inventory decisions",
      count: 3,
      severity: "warning",
      anchor: "#inventory",
      help: "Resolve item review flags before relying on packets.",
    },
  ],
  metrics: [
    {
      key: "needsReview",
      label: "Needs review",
      count: 3,
      severity: "warning",
      anchor: "#inventory",
    },
    {
      key: "undecidedDisposition",
      label: "Undecided disposition",
      count: 2,
      severity: "warning",
      anchor: "#inventory",
    },
    {
      key: "unboxedItems",
      label: "Unboxed items",
      count: 1,
      severity: "info",
      anchor: "#boxes",
    },
    {
      key: "highValueWithoutPhotos",
      label: "High value without photos",
      count: 1,
      severity: "critical",
      anchor: "#photos",
    },
    {
      key: "photosNeedingReview",
      label: "Photos needing review",
      count: 1,
      severity: "warning",
      anchor: "#photos",
    },
    {
      key: "pendingAiSuggestions",
      label: "Pending AI suggestions",
      count: 1,
      severity: "info",
      anchor: "#ai-review-queue",
    },
    {
      key: "boxesMissingDestination",
      label: "Boxes missing destination",
      count: 1,
      severity: "warning",
      anchor: "#load-plan",
    },
    {
      key: "boxesUnassigned",
      label: "Boxes unassigned",
      count: 1,
      severity: "warning",
      anchor: "#load-plan",
    },
    {
      key: "boxesNotLoaded",
      label: "Boxes not loaded",
      count: 1,
      severity: "info",
      anchor: "#move-day",
    },
    {
      key: "boxWarnings",
      label: "Box warnings",
      count: 1,
      severity: "critical",
      anchor: "#load-plan",
    },
  ],
}));

vi.mock("../../convex/_generated/api", () => ({
  api: apiMock,
}));

vi.mock("convex/react", () => ({
  useQuery: (query: string) =>
    query === apiMock.packingDebt.summaryForMove
      ? packingDebtSummary
      : undefined,
}));

import { PackingDebtDashboard } from "@/components/packing-debt-dashboard";

function renderPackingDebtDashboard() {
  render(
    <PackingDebtDashboard
      householdId={"household_123" as Id<"households">}
      moveId={"move_123" as Id<"moves">}
    />,
  );
}

describe("PackingDebtDashboard task tabs", () => {
  it("opens on action queues and separates area metrics and shortcuts", async () => {
    const user = userEvent.setup();

    renderPackingDebtDashboard();

    expect(
      screen.getByRole("tab", { name: "Actions: 3 signals" }),
    ).toHaveAttribute("data-state", "active");
    expect(
      screen.getByText(
        "Start with the highest-impact readiness signals before move day.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Review inventory decisions")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Review inventory decisions/i }),
    ).toHaveAttribute("href", "/app/items/move_123");
    expect(screen.queryByText("Inventory")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Go fix readiness inputs"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Areas: 3 groups" }));
    expect(
      screen.getByText(
        "Group unfinished work by the part of the move that owns the cleanup.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Inventory")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Unboxed items/i }),
    ).toHaveAttribute("href", "/app/movable-units");
    expect(screen.getByText("Evidence")).toBeInTheDocument();
    expect(screen.getByText("Load readiness")).toBeInTheDocument();
    expect(
      screen.queryByText("Review inventory decisions"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Shortcuts: 4 links" }));
    expect(
      screen.getByText(
        "Jump to the source workspace and fix the data that creates readiness debt.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Go fix readiness inputs")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Inventory" })).toHaveAttribute(
      "href",
      "/app/items/move_123",
    );
    expect(screen.getByRole("link", { name: "AI review" })).toHaveAttribute(
      "href",
      "/app/moves/move_123/ai-review#ai-review-queue",
    );
    expect(screen.queryByText("Load readiness")).not.toBeInTheDocument();
  });

  it("keeps readiness tabs, area links, and shortcut buttons at >= 44px touch targets without label truncation", async () => {
    const user = userEvent.setup();
    renderPackingDebtDashboard();

    const tablist = screen.getByRole("tablist", { name: "Readiness review tasks" });
    expect(tablist.className).toContain("h-auto");
    expect(tablist.className).toContain("min-h-[50px]");
    for (const tab of screen.getAllByRole("tab")) {
      expect(tab.className).toContain("min-h-11");
    }

    await user.click(screen.getByRole("tab", { name: "Areas: 3 groups" }));
    const unboxedLink = screen.getByRole("link", { name: /Unboxed items/i });
    expect(unboxedLink.className).toContain("min-h-11");
    expect(unboxedLink.querySelector(".truncate")).toBeNull();

    await user.click(screen.getByRole("tab", { name: "Shortcuts: 4 links" }));
    const inventoryShortcut = screen.getByRole("link", { name: "Inventory" });
    expect(inventoryShortcut.className).toContain("min-h-11");
  });
});
