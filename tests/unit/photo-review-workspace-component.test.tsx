import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";

const apiMock = vi.hoisted(() => ({
  photos: {
    evidenceSummary: "photos.evidenceSummary",
    getDisplayUrl: "photos.getDisplayUrl",
    getOriginalDownloadUrl: "photos.getOriginalDownloadUrl",
    listForMove: "photos.listForMove",
    updateEvidence: "photos.updateEvidence",
  },
}));

const photoData = vi.hoisted(() => ({
  getDisplayUrl: vi.fn(async () => ({ url: "https://example.com/card.jpg" })),
  getOriginalDownloadUrl: vi.fn(async () => ({
    url: "https://example.com/original.jpg",
  })),
  updateEvidence: vi.fn(),
  photos: null as unknown[] | null,
  summary: null as Record<string, number> | null | undefined,
}));

vi.mock("next/navigation", () => import("../helpers/live-navigation"));
vi.mock("next/link", async () => ({
  default: (await import("../helpers/live-navigation")).LiveLink,
}));

vi.mock("../../convex/_generated/api", () => ({
  api: apiMock,
}));

vi.mock("convex/react", () => ({
  useAction: (action: string) => {
    if (action === apiMock.photos.getOriginalDownloadUrl) {
      return photoData.getOriginalDownloadUrl;
    }
    return photoData.getDisplayUrl;
  },
  useMutation: () => photoData.updateEvidence,
  useQuery: (query: string) => {
    if (query === apiMock.photos.listForMove && photoData.photos) {
      return photoData.photos;
    }
    if (
      query === apiMock.photos.evidenceSummary &&
      photoData.summary !== null
    ) {
      return photoData.summary;
    }
    if (query === apiMock.photos.listForMove) {
      return [
        {
          _id: "photo_1" as Id<"itemPhotos">,
          _creationTime: 1,
          householdId: "household_123" as Id<"households">,
          moveId: "move_123" as Id<"moves">,
          photoType: "condition",
          caption: "Kitchen table photo",
          room: "Kitchen",
          privacyLevel: "normal",
          visibilityScope: "moveCollaborators",
          verificationStatus: "needsReview",
          aiProcessed: false,
          confidence: "medium",
          derivativeStatus: "ready",
          mimeType: "image/jpeg",
          sizeBytes: 2048,
          source: "web",
          width: 1600,
          height: 1200,
          uploadedByUserId: "user_1" as Id<"users">,
          documentationProfileTypes: [],
          originalStorageKey: "photo_1.jpg",
          originalBucket: "photos",
          derivativeRefs: {},
          exifHandlingStatus: "stripped",
          createdAt: 1,
          updatedAt: 1,
        } as unknown as Doc<"itemPhotos">,
        {
          _id: "photo_2" as Id<"itemPhotos">,
          _creationTime: 2,
          householdId: "household_123" as Id<"households">,
          moveId: "move_123" as Id<"moves">,
          photoType: "room",
          caption: "Garage shelf photo",
          room: "Garage",
          privacyLevel: "claimOnly",
          visibilityScope: "documentationScoped",
          verificationStatus: "verified",
          aiProcessed: true,
          confidence: "high",
          derivativeStatus: "ready",
          mimeType: "image/jpeg",
          sizeBytes: 1048576,
          source: "api",
          width: 2400,
          height: 1800,
          uploadedByUserId: "user_1" as Id<"users">,
          documentationProfileTypes: [],
          originalStorageKey: "photo_2.jpg",
          originalBucket: "photos",
          derivativeRefs: {},
          exifHandlingStatus: "stripped",
          createdAt: 2,
          updatedAt: 2,
        } as unknown as Doc<"itemPhotos">,
      ];
    }
    if (query === apiMock.photos.evidenceSummary) {
      return {
        photoCount: 2,
        unassignedCount: 0,
        needsReviewCount: 1,
        highValueWithoutPhotoCount: 0,
      };
    }
    return undefined;
  },
}));

import { PhotoReviewWorkspace } from "@/components/photo-review-workspace";

describe("PhotoReviewWorkspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    photoData.photos = null;
    photoData.summary = null;
  });

  it("keeps photo cards scan-first and moves review controls into one selected panel", async () => {
    const user = userEvent.setup();

    render(
      <PhotoReviewWorkspace
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Review Kitchen table photo" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Review Garage shelf photo" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "All: 2 photos" }),
    ).toHaveAttribute("data-variant", "default");
    expect(
      screen.getByRole("button", { name: "Review: 1 photo" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sensitive: 1 photo" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Every photo tied to this move."),
    ).toBeInTheDocument();
    expect(screen.getAllByText("needsReview").length).toBeGreaterThan(0);
    expect(
      screen.getByRole("heading", { name: "Selected photo" }),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Privacy level for Kitchen table photo"),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Visibility scope for Kitchen table photo"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Original" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Privacy" }),
    ).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Review Garage shelf photo" }),
    );

    expect(
      screen.getByLabelText("Privacy level for Garage shelf photo"),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Visibility scope for Garage shelf photo"),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(photoData.getDisplayUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          photoId: "photo_1",
          variant: "card",
        }),
      );
    });

    await user.click(
      screen.getByRole("button", { name: "Sensitive: 1 photo" }),
    );

    expect(
      screen.getByText("Photos with restricted privacy settings."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Review Kitchen table photo" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Review Garage shelf photo" }),
    ).toBeInTheDocument();
  });

  describe("with a full list of 120", () => {
    // Every fourth photo needs review; every third is sensitive.
    const photos = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        _id: `photo_${index}`,
        photoType: "serialNumber",
        caption: `Photo ${index + 1}`,
        room: "Garage",
        privacyLevel: index % 3 ? "normal" : "sensitive",
        visibilityScope: "private",
        verificationStatus: index % 4 ? "verified" : "needsReview",
        aiProcessed: true,
        documentationProfileTypes: [],
        derivativeRefs: {},
        createdAt: 1,
        updatedAt: 1,
      }));
    const summary = (overrides: Record<string, number>) => ({
      photoCount: 120,
      unassignedCount: 0,
      needsReviewCount: 30,
      sensitiveCount: 40,
      highValueWithoutPhotoCount: 0,
      ...overrides,
    });
    const open = (search = "") => {
      window.history.replaceState(null, "", `/photos${search}`);
      return render(
        <PhotoReviewWorkspace
          householdId={"household_123" as Id<"households">}
          moveId={"move_123" as Id<"moves">}
        />,
      );
    };

    it("treats exactly 120 photos as all of them", () => {
      photoData.photos = photos(120);
      photoData.summary = summary({});
      open();
      expect(screen.getByText("1–24 of 120")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Page 5" })).toBeInTheDocument();
      expect(screen.queryByText(/newest/)).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Serial: 120 photos" }),
      ).toBeInTheDocument();
    });

    it("says newest 120 of 200 and never calls 120 the total", () => {
      photoData.photos = photos(120);
      photoData.summary = summary({
        photoCount: 200,
        unassignedCount: 7,
        needsReviewCount: 50,
        sensitiveCount: 40,
      });
      open();
      expect(
        screen.getByText("Showing the newest 120 of 200 photos."),
      ).toBeInTheDocument();
      expect(screen.getByText("1–24")).toBeInTheDocument();
      expect(screen.queryByText(/of 120$/)).not.toBeInTheDocument();
      for (const name of [
        "All: 200 photos",
        "Review: 50 photos",
        "Unassigned: 7 photos",
        "Sensitive: 40 photos",
        "Serial: 120+ photos",
      ]) {
        expect(screen.getByRole("button", { name })).toBeInTheDocument();
      }
    });

    it("ends the newest 120 at page 5 and says so past it", () => {
      photoData.photos = photos(120);
      photoData.summary = summary({ photoCount: 200 });
      const view = open("?page=5");
      expect(screen.getByText("97–120")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Next page" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      view.unmount();
      open("?page=6");
      expect(screen.getByText(/past the photos listed here/)).toHaveTextContent(
        "Page 6 is past the photos listed here. Showing the newest 120 of 200 photos.",
      );
      expect(screen.getByRole("link", { name: "Go to page 5" })).toHaveAttribute(
        "href",
        "/photos?page=5",
      );
      expect(screen.queryByRole("button", { name: /^Review Photo/ })).toBeNull();
    });

    it("gives a filter its true total, and no total it cannot know", () => {
      photoData.photos = photos(120);
      photoData.summary = summary({ photoCount: 200, needsReviewCount: 50 });
      const review = open("?view=review");
      expect(
        screen.getByText(
          "Showing 30 of 50, found in the newest 120 of 200 photos.",
        ),
      ).toBeInTheDocument();
      expect(screen.getByText("1–24")).toBeInTheDocument();
      review.unmount();
      // All 40 sensitive photos are in the list, so this total is exact.
      const sensitive = open("?view=sensitive");
      expect(screen.getByText("1–24 of 40")).toBeInTheDocument();
      sensitive.unmount();
      open("?view=serialNumber");
      expect(
        screen.getByText(
          "Showing 120, found in the newest 120 of 200 photos.",
        ),
      ).toBeInTheDocument();
    });

    it("claims no total while the summary is still loading", () => {
      photoData.photos = photos(120);
      photoData.summary = undefined;
      open();
      expect(screen.getByText("1–24")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "All: 120+ photos" }),
      ).toBeInTheDocument();
      expect(screen.queryByText(/newest/)).not.toBeInTheDocument();
    });
  });
});
