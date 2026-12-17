import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";

const apiMock = vi.hoisted(() => ({
  photos: {
    checkWebFileDraft: "photos.checkWebFileDraft",
    cancelUploadSession: "photos.cancelUploadSession",
    finalizeUpload: "photos.finalizeUpload",
    initUpload: "photos.initUpload",
    uploadImageCap: "photos.uploadImageCap",
  },
}));

const photoUploadData = vi.hoisted(() => {
  let uploadIndex = 0;

  return {
    reset() {
      uploadIndex = 0;
    },
    initUpload: vi.fn(async (...args: Record<string, unknown>[]) => {
      void args;
      uploadIndex += 1;
      return {
        uploadSessionId: `session_${uploadIndex}`,
        uploadUrl: `https://uploads.example.com/original-${uploadIndex}`,
        headers: { "Content-Type": "image/jpeg" },
        derivativeUploads: [],
      };
    }),
    finalizeUpload: vi.fn(async () => ({
      photoId: `photo_${uploadIndex}`,
      derivativeStatus: "ready",
    })),
    cancelUploadSession: vi.fn(),
    fileSha256Hex: vi.fn(async (file: File) => `hash-${file.name}`),
    imageDimensions: vi.fn(async () => ({ width: 1600, height: 1200 })),
    uploadFileWithProgress: vi.fn(
      async ({ onProgress }: { onProgress: (progress: number) => void }) => {
        onProgress(100);
      },
    ),
    validatePhotoUploadFile: vi.fn((file: File) => ({
      ok: file.type.startsWith("image/"),
      message: file.type.startsWith("image/") ? undefined : "Unsupported file.",
    })),
  };
});

vi.mock("../../convex/_generated/api", () => ({
  api: apiMock,
}));

const draftQuery = vi.hoisted(() => vi.fn<
  (query: string, args: { fileCount: number }) => Promise<string | null>
>(async () => null));

vi.mock("convex/react", () => ({
  useConvex: () => ({ query: draftQuery }),
  useQuery: () => 25 * 1024 * 1024,
  useAction: (action: string) => {
    if (action === apiMock.photos.initUpload) {
      return photoUploadData.initUpload;
    }
    if (action === apiMock.photos.finalizeUpload) {
      return photoUploadData.finalizeUpload;
    }
    throw new Error(`Unexpected action ${action}`);
  },
  useMutation: (mutation: string) => {
    if (mutation === apiMock.photos.cancelUploadSession) {
      return photoUploadData.cancelUploadSession;
    }
    throw new Error(`Unexpected mutation ${mutation}`);
  },
}));

vi.mock("@/lib/photo-upload", async (load) => ({
  ...await load<typeof import("@/lib/photo-upload")>(),
  fileSha256Hex: photoUploadData.fileSha256Hex,
  imageDimensions: photoUploadData.imageDimensions,
  uploadFileWithProgress: photoUploadData.uploadFileWithProgress,
  validatePhotoUploadFile: photoUploadData.validatePhotoUploadFile,
}));

import { PhotoUploadControl } from "@/components/photo-upload-control";

describe("PhotoUploadControl", () => {
  beforeEach(() => {
    draftQuery.mockReset().mockResolvedValue(null);
    photoUploadData.reset();
    vi.clearAllMocks();
  });

  it("uploads a selected photo batch through the normal photo session flow", async () => {
    const user = userEvent.setup();
    const onUploaded = vi.fn();

    render(
      <PhotoUploadControl
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
        room="Kitchen"
        label="Room photos"
        multiple
        onUploaded={onUploaded}
      />,
    );

    expect(screen.getByText("Drop photos here or choose files.")).toBeInTheDocument();
    expect(
      screen.getByText("JPEG, PNG, WebP, HEIC, HEIF, and PDF. Web versions are prepared after upload."),
    ).toBeInTheDocument();

    await user.upload(screen.getByLabelText("Room photos"), [
      new File(["front"], "front.jpg", { type: "image/jpeg" }),
      new File(["side"], "side.jpg", { type: "image/jpeg" }),
    ]);

    expect(screen.getByText("2 photos selected")).toBeInTheDocument();
    expect(screen.getByText("front.jpg · 5 B")).toBeInTheDocument();
    expect(screen.getByText("side.jpg · 4 B")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Retry upload" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Upload 2" }));

    await waitFor(() => {
      expect(
        screen.getByText("2 photos uploaded. Web versions ready."),
      ).toBeInTheDocument();
    });

    expect(photoUploadData.initUpload).toHaveBeenCalledTimes(2);
    expect(photoUploadData.finalizeUpload).toHaveBeenCalledTimes(2);
    expect(photoUploadData.uploadFileWithProgress).toHaveBeenCalledTimes(2);
    expect(onUploaded).toHaveBeenCalledTimes(2);
    expect(photoUploadData.cancelUploadSession).not.toHaveBeenCalled();
    expect(photoUploadData.initUpload.mock.calls[0]?.[0]).not.toHaveProperty(
      "derivatives",
    );
    expect(photoUploadData.initUpload).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        mimeType: "image/jpeg",
        room: "Kitchen",
      }),
    );
    expect(photoUploadData.finalizeUpload).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        confidence: "manual",
        originalHash: "hash-front.jpg",
        photoType: "item",
        verificationStatus: "unreviewed",
      }),
    );
  });

  it("keeps remaining photos available for retry after a partial batch failure", async () => {
    const user = userEvent.setup();
    const onUploaded = vi.fn();
    photoUploadData.finalizeUpload
      .mockResolvedValueOnce({ photoId: "photo_1", derivativeStatus: "ready" })
      .mockRejectedValueOnce(new Error("Unexpected service error"));

    render(
      <PhotoUploadControl
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
        room="Kitchen"
        label="Room photos"
        multiple
        onUploaded={onUploaded}
      />,
    );

    await user.upload(screen.getByLabelText("Room photos"), [
      new File(["front"], "front.jpg", { type: "image/jpeg" }),
      new File(["side"], "side.jpg", { type: "image/jpeg" }),
    ]);
    await user.click(screen.getByRole("button", { name: "Upload 2" }));

    await waitFor(() => {
      expect(
        screen.getByText("1 photo uploaded. Upload failed. Retry when ready."),
      ).toBeInTheDocument();
    });

    expect(screen.getByText("side.jpg")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Retry upload" }),
    ).toBeInTheDocument();
    expect(onUploaded).toHaveBeenCalledTimes(1);
    expect(photoUploadData.cancelUploadSession).toHaveBeenCalledTimes(1);
  });

  it("keeps prior item photos and caption when a drop would exceed the draft limit", async () => {
    const user = userEvent.setup();
    draftQuery.mockImplementation(async (_, { fileCount }) => fileCount > 50 ? "Free plans allow 50 files." : null);
    render(
      <PhotoUploadControl
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
        itemId={"item_123" as Id<"items">}
        label="Item photos"
        multiple
      />,
    );
    const picker = screen.getByLabelText("Item photos");
    const file = (name: string) => new File(["image"], name, { type: "image/jpeg" });
    await user.upload(picker, file("keep.jpg"));
    const caption = screen.getByRole("textbox", { name: "Photo caption" });
    expect(caption.tagName).toBe("TEXTAREA");
    expect(caption).toHaveAttribute("rows", "2");
    await user.type(caption, "Keep my caption{Enter}Second line");
    fireEvent.drop(picker, {
      dataTransfer: { files: Array.from({ length: 50 }, (_, i) => file(`drop-${i}.jpg`)) },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Free plans allow 50 files.");
    const remove = screen.getByRole("button", { name: "Remove keep.jpg" });
    expect(remove).toBeVisible();
    expect(caption).toHaveValue("Keep my caption\nSecond line");
    expect(photoUploadData.initUpload).not.toHaveBeenCalled();
    await user.upload(picker, [file("fits.jpg"), file("last.jpg")]);
    expect(await screen.findByText("3 photos selected")).toBeVisible();
    expect(draftQuery.mock.calls.map(([, args]) => args.fileCount)).toEqual([1, 51, 3]);

    fireEvent.click(remove, { detail: 1 });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove keep.jpg" })).not.toBeInTheDocument();
    const next = screen.getByRole("button", { name: "Remove fits.jpg" });
    expect(next).toHaveFocus();

    screen.getByRole("button", { name: "Remove last.jpg" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("button", { name: "Remove last.jpg" })).not.toBeInTheDocument();
    expect(next).toHaveFocus();

    await user.keyboard(" ");
    expect(screen.getByRole("button", { name: "Choose photos" })).toHaveFocus();
  });

  it("focuses the next Remove button and then the picker after detail=1 removal", async () => {
    const user = userEvent.setup();
    render(
      <PhotoUploadControl
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
        label="Item photos"
        multiple
      />,
    );
    await user.upload(screen.getByLabelText("Item photos"), [
      new File(["image"], "first.jpg", { type: "image/jpeg" }),
      new File(["image"], "last.jpg", { type: "image/jpeg" }),
    ]);
    const first = await screen.findByRole("button", { name: "Remove first.jpg" });
    fireEvent.click(first, { detail: 1 });

    expect(first).not.toBeInTheDocument();
    const next = screen.getByRole("button", { name: "Remove last.jpg" });
    expect(next).toHaveFocus();

    fireEvent.click(next, { detail: 1 });
    expect(next).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose photos" })).toHaveFocus();
  });

  it("removes one file for a held Enter and one per later Enter or Space press", async () => {
    const user = userEvent.setup();
    render(
      <PhotoUploadControl
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
        label="Item photos"
        multiple
      />,
    );
    await user.upload(screen.getByLabelText("Item photos"), ["first", "second", "third", "fourth"].map(
      (name) => new File(["image"], `${name}.jpg`, { type: "image/jpeg" }),
    ));

    const first = await screen.findByRole("button", { name: "Remove first.jpg" });
    first.focus();
    await user.keyboard("{Enter>}");
    expect(first).not.toBeInTheDocument();

    for (let repeat = 0; repeat < 3; repeat += 1) {
      const target = document.activeElement!;
      // JSDOM needs the button's default keyboard click simulated explicitly.
      if (fireEvent.keyDown(target, { key: "Enter", code: "Enter", repeat: true })) {
        fireEvent.click(target);
      }
    }
    await user.keyboard("{/Enter}");

    const remaining = () => screen.queryAllByRole("button", { name: /^Remove .*\.jpg$/ });
    expect(remaining()).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Remove second.jpg" })).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(remaining()).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Remove third.jpg" })).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(remaining()).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Remove fourth.jpg" })).toHaveFocus();

    await user.keyboard(" ");
    expect(remaining()).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Choose photos" })).toHaveFocus();
  });

  it("rechecks the draft before starting photo uploads and preserves the selection on refusal", async () => {
    const user = userEvent.setup();
    render(
      <PhotoUploadControl
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
        label="Item photos"
        multiple
      />,
    );
    const files = Array.from({ length: 51 }, (_, i) => new File(["image"], `photo-${i}.jpg`, { type: "image/jpeg" }));
    await user.upload(screen.getByLabelText("Item photos"), files);
    expect(await screen.findByText("51 photos selected")).toBeVisible();
    const refusal = "Nothing was added. The Free plan allows up to 50 files at a time. Remove some files or choose fewer.";
    draftQuery.mockResolvedValueOnce(refusal);
    await user.click(screen.getByRole("button", { name: "Upload 51" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(refusal);
    expect(draftQuery.mock.calls.map(([, args]) => args.fileCount)).toEqual([51, 51]);
    expect(photoUploadData.initUpload).not.toHaveBeenCalled();
    expect(screen.getByText("51 photos selected")).toBeVisible();
  });
});
