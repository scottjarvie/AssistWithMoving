import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";

import { WalkthroughWorkspacePage } from "@/components/walkthrough/walkthrough-page";
import type { WalkthroughCaptureBundle } from "../../lib/walkthroughV2/browserCapture";

const { extract, upload, finalize } = vi.hoisted(() => ({ extract: vi.fn(), upload: vi.fn(), finalize: vi.fn() }));

vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">) => getFunctionName(ref) === "walkthroughs:capturePolicy"
    ? { plan: "free", maxSeconds: 15, openWalkthroughs: 0, maxOpenWalkthroughs: 3 }
    : undefined,
  useAction: vi.fn(),
  useMutation: vi.fn(),
}));
vi.mock("@/components/move-workspace-context", () => ({
  useMoveWorkspace: () => ({ householdId: "household", moveId: "move" }),
}));
vi.mock("@/components/move-workspace-header", () => ({ MoveWorkspaceHeader: () => null }));
vi.mock("@/components/move-operations-nav", () => ({ MoveOperationsNav: () => null }));
vi.mock("@/lib/walkthrough/upload", () => ({ uploadWalkthrough: upload }));
vi.mock("../../lib/walkthroughV2/browserCapture", () => ({
  extractWalkthroughFromVideoFile: extract,
  finalizeWalkthroughReview: finalize,
  captureWalkthroughFrame: vi.fn(),
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("URL", Object.assign(class extends URL {}, {
    createObjectURL: () => "blob:review-photo",
    revokeObjectURL: vi.fn(),
  }));
});
afterEach(() => vi.unstubAllGlobals());

async function importPortrait() {
  const capture: WalkthroughCaptureBundle = {
    audio: null,
    durationSec: 12,
    chapterMarksSec: [],
    voicePauseMarksSec: [],
    contactSheets: [],
    orientation: "portrait",
    candidates: [1, 2].map((frameNumber) => ({
      frameNumber, timestampSec: frameNumber, sharpnessScore: 10, chapterNumber: 1,
      isManualSnap: false, hasDetailCrop: false, blob: new Blob(), width: 900, height: 1600,
    })),
  };
  extract.mockResolvedValue(capture);
  const { container } = render(<WalkthroughWorkspacePage />);
  const file = new File(["test video"], "walk.mp4", { type: "video/mp4" });
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
  await screen.findByRole("heading", { name: "Review photos" });
  expect(extract).toHaveBeenCalledWith(file, expect.objectContaining({ keepVideoClip: false }));
  expect(screen.getByRole("checkbox", { name: /also keep the original video/i })).toBeDisabled();
  expect(screen.getByRole("button", { name: /pick a frame/i })).toBeEnabled();
  expect(upload).not.toHaveBeenCalled();
  return capture;
}

it("uploads the reviewed frames on save and keeps the import clip local by default", async () => {
  const capture = await importPortrait();
  const reviewed = { ...capture, candidates: [{ ...capture.candidates[1], frameNumber: 1 }] };
  finalize.mockResolvedValue(reviewed);
  upload.mockResolvedValue({ frames: 1 });

  fireEvent.click(screen.getByRole("button", { name: /remove photo 1/i }));
  fireEvent.click(screen.getByRole("button", { name: "Save 1 photo" }));

  await waitFor(() => expect(screen.queryByRole("heading", { name: "Review photos" })).not.toBeInTheDocument());
  expect(finalize).toHaveBeenCalledWith(capture, [capture.candidates[1]]);
  expect(upload).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    source: "import", retainVideoClip: false, measuredDurationSec: 12, bundle: reviewed,
  }), expect.any(Function), expect.any(AbortSignal));
});

it("discards an import before any upload", async () => {
  await importPortrait();
  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  expect(screen.queryByRole("heading", { name: "Review photos" })).not.toBeInTheDocument();
  expect(upload).not.toHaveBeenCalled();
});
