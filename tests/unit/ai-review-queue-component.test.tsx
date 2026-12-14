import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";

const apiMock = vi.hoisted(() => ({
  aiTextIntake: {
    listForMove: "aiTextIntake.listForMove",
    approveMany: "aiTextIntake.approveMany",
    rejectMany: "aiTextIntake.rejectMany",
  },
  aiPhotoIntake: {
    listForMove: "aiPhotoIntake.listForMove",
    approveMany: "aiPhotoIntake.approveMany",
    rejectMany: "aiPhotoIntake.rejectMany",
  },
  aiPlanningSuggestions: {
    listForMove: "aiPlanningSuggestions.listForMove",
    approveMany: "aiPlanningSuggestions.approveMany",
    rejectMany: "aiPlanningSuggestions.rejectMany",
  },
}));

const queueData = vi.hoisted(() => ({
  mutation: vi.fn(),
  textSuggestions: [
    {
      _id: "text_1" as Id<"aiTextSuggestions">,
      type: "item",
      confidence: "medium",
      itemDraft: { name: "Lamp" },
      sourceLine: "Living room: brass lamp",
      reasoning: "User mentioned the lamp in text intake.",
    },
  ],
  photoSuggestions: [
    {
      _id: "photo_1" as Id<"aiPhotoSuggestions">,
      type: "duplicateCandidate",
      confidence: "high",
      itemDraft: { name: "Duplicate chair photo" },
      sourceSummary: "Same perceptual hash",
      reasoning: "Two photos appear to show the same chair.",
      duplicatePhotoIds: ["photo_a", "photo_b"],
    },
  ],
  planningSuggestions: [
    {
      _id: "planning_1" as Id<"aiPlanningSuggestions">,
      type: "estimate",
      confidence: "low",
      estimateDraft: {
        estimatedWeightLb: 45,
        estimatedVolumeCuFt: 6,
      },
      reasoning: "Dimensions were inferred from a partial photo.",
    },
  ],
}));

vi.mock("next/navigation", () => import("../helpers/live-navigation"));
vi.mock("next/link", async () => ({
  default: (await import("../helpers/live-navigation")).LiveLink,
}));

vi.mock("../../convex/_generated/api", () => ({
  api: apiMock,
}));

vi.mock("convex/react", () => ({
  useMutation: () => queueData.mutation,
  useQuery: (query: string) => {
    if (query === apiMock.aiTextIntake.listForMove) {
      return queueData.textSuggestions;
    }
    if (query === apiMock.aiPhotoIntake.listForMove) {
      return queueData.photoSuggestions;
    }
    if (query === apiMock.aiPlanningSuggestions.listForMove) {
      return queueData.planningSuggestions;
    }
    return undefined;
  },
}));

import { AiReviewQueue } from "@/components/ai-review-queue";

describe("AiReviewQueue responsive review surface", () => {
  beforeEach(() => {
    queueData.mutation.mockReset();
    queueData.mutation.mockResolvedValue(null);
  });

  it("pages a long review list with an honest range", () => {
    const original = queueData.textSuggestions;
    queueData.textSuggestions = Array.from({ length: 85 }, (_, index) => ({
      _id: `text_bulk_${index}` as Id<"aiTextSuggestions">,
      type: "item",
      confidence: "medium",
      itemDraft: { name: `Bulk item ${index}` },
      sourceLine: `Line ${index}`,
      reasoning: "Bulk intake row.",
    }));
    try {
      render(
        <AiReviewQueue
          householdId={"household_123" as Id<"households">}
          moveId={"move_123" as Id<"moves">}
        />,
      );
      // 85 text + 1 photo + 1 planning = 87.
      expect(screen.getByText("1–25 of 87")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Page 4" })).toHaveAttribute(
        "href",
        "/?page=4",
      );
    } finally {
      queueData.textSuggestions = original;
    }
  });

  it.each([
    ["some rows", false, "Everything in this view is on page 1."],
    ["no rows", true, "This view is empty right now."],
  ])("links back from page 2 of a list with %s", (_name, empty, reason) => {
    const { textSuggestions, photoSuggestions, planningSuggestions } = queueData;
    if (empty) {
      queueData.textSuggestions = [];
      queueData.photoSuggestions = [];
      queueData.planningSuggestions = [];
    }
    window.history.replaceState(null, "", "/review?page=2");
    try {
      render(
        <AiReviewQueue
          householdId={"household_123" as Id<"households">}
          moveId={"move_123" as Id<"moves">}
        />,
      );
      expect(screen.getByText(/Page 2 is past the end/)).toHaveTextContent(
        reason,
      );
      expect(screen.queryByText(/No pending AI/)).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Go to page 1" })).toHaveAttribute(
        "href",
        "/review",
      );
    } finally {
      Object.assign(queueData, {
        textSuggestions,
        photoSuggestions,
        planningSuggestions,
      });
    }
  });

  it("shows no pager when everything fits on one page", () => {
    render(
      <AiReviewQueue
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );
    expect(
      screen.queryByRole("navigation", { name: "AI review pages" }),
    ).not.toBeInTheDocument();
  });

  it("renders mobile review cards while keeping the desktop table controls", async () => {
    const user = userEvent.setup();

    render(
      <AiReviewQueue
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );

    const reviewCards = screen.getByRole("list", { name: "AI review cards" });
    expect(
      within(reviewCards).getByText("Duplicate chair photo"),
    ).toBeInTheDocument();
    expect(
      within(reviewCards).getByText("Estimate suggestion"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "AI proposal" }),
    ).toBeInTheDocument();
    expect(screen.getAllByLabelText("Use Lamp")).toHaveLength(2);
    expect(screen.getAllByText("2 duplicates").length).toBeGreaterThan(0);
    expect(
      screen
        .getAllByText("User mentioned the lamp in text intake.")
        .some((node) => node.classList.contains("line-clamp-3")),
    ).toBe(true);
    expect(
      screen
        .getAllByRole("link", { name: "Edit" })
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/app/moves/move_123/ai-review#ai-photo-intake",
      "/app/moves/move_123/ai-review#ai-planning-suggestions",
      "/app/moves/move_123/ai-review#ai-text-intake",
      "/app/moves/move_123/ai-review#ai-photo-intake",
      "/app/moves/move_123/ai-review#ai-planning-suggestions",
      "/app/moves/move_123/ai-review#ai-text-intake",
    ]);

    expect(
      screen.getByRole("button", { name: "All: 3 suggestions" }),
    ).toHaveAttribute("data-variant", "default");
    expect(
      screen.getByText("Every pending suggestion, sorted by review risk."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Photo: 1 suggestion" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Needs closer look: 2 suggestions",
      }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Photo: 1 suggestion" }),
    );
    expect(
      screen.getByText(
        "Suggestions produced from photo evidence and image analysis.",
      ),
    ).toBeInTheDocument();
    expect(
      within(reviewCards).getByText("Duplicate chair photo"),
    ).toBeInTheDocument();
    expect(
      within(reviewCards).queryByText("Estimate suggestion"),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Use Lamp")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Select visible" }));

    for (const checkbox of screen.getAllByLabelText(
      "Use Duplicate chair photo",
    )) {
      expect(checkbox).toBeChecked();
    }
  });
});
