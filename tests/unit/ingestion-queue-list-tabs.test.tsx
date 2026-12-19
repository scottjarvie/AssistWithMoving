import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";

const apiMock = vi.hoisted(() => ({
  ingestionQueue: {
    capturePage: "ingestionQueue.capturePage",
    setEntryStatus: "ingestionQueue.setEntryStatus",
    updateEntry: "ingestionQueue.updateEntry",
    setMediaUploadState: "ingestionQueue.setMediaUploadState",
  },
  // Entries with media resolve thumbnail URLs through this action.
  photos: {
    checkWebFileDraft: "photos.checkWebFileDraft",
    getThumbnailUrls: "photos.getThumbnailUrls",
    getDisplayUrl: "photos.getDisplayUrl",
  },
  // Default to a personal queue without delegated scopes.
  moveParticipants: {
    queueScopes: "moveParticipants.queueScopes",
  },
}));

const queueData = vi.hoisted(() => ({
  flaggedClaim: false,
  batch: vi.fn(),
  single: vi.fn(),
  mutation: vi.fn(),
}));

const paging = vi.hoisted(() => ({ more: false, load: vi.fn() }));

const toastMock = vi.hoisted(() => ({
  toast: vi.fn(),
  toastSaved: vi.fn(),
  toastError: vi.fn(),
}));

// The list reads live background-upload jobs from the media-upload provider.
// Stub the hook so we control jobsForEntry / pendingCountForEntry per entry and
// the component never needs the real provider mounted.
const uploadStub = vi.hoisted(() => ({
  enqueue: vi.fn(),
  retry: vi.fn(),
  dismiss: vi.fn(),
  jobsForEntry: vi
    .fn<(id: Id<"ingestionQueueEntries">) => unknown[]>()
    .mockReturnValue([]),
  pendingCountForEntry: vi
    .fn<(id: Id<"ingestionQueueEntries">) => number>()
    .mockReturnValue(0),
}));

vi.mock("../../convex/_generated/api", () => ({
  api: apiMock,
}));

vi.mock("@/components/media-upload-provider", () => ({
  useMediaUpload: () => uploadStub,
}));

vi.mock("@/lib/toast", () => toastMock);

vi.mock("sonner", () => ({
  toast: toastMock.toast,
}));

const draftQuery = vi.hoisted(() => vi.fn<
  (query: string, args: { fileCount: number }) => Promise<string | null>
>(async () => null));

vi.mock("convex/react", () => ({
  useConvex: () => ({ query: draftQuery }),
  useMutation: () => queueData.mutation,
  // Entries with media render thumbnails that resolve display URLs through a
  // Convex action; stub it so the lane assertions don't depend on image loads.
  useAction: (ref: string) => ref === apiMock.photos.getThumbnailUrls ? queueData.batch : queueData.single,
  useQuery: (query: string) =>
    query === apiMock.moveParticipants.queueScopes
      ? { canManage: false, delegatedOwners: [] }
      : undefined,
  usePaginatedQuery: (_query: string, args: { legacy?: boolean } | "skip") => ({
    status: paging.more ? "CanLoadMore" : "Exhausted",
    loadMore: paging.load,
    results: args === "skip" || args.legacy ? [] : [
          queueEntry({
            _id: "entry_needs_input" as Id<"ingestionQueueEntries">,
            status: queueData.flaggedClaim ? "claimed" : "needsInput",
            needsInput: queueData.flaggedClaim ? true : undefined,
            instructions: "Identify the blue bin.",
            agentQuestion: "Which room is this from?",
            roomHint: "Garage",
            mediaPhotoIds: ["photo_1", "p2", "p3", "p4", "p5"] as Id<"itemPhotos">[],
            createdAt: 6,
          }),
          queueEntry({
            _id: "entry_processed" as Id<"ingestionQueueEntries">,
            status: "processed",
            instructions: "Turn this shelf photo into items.",
            agentSummary: "Proposed two items.",
            resultItemIds: ["item_1" as Id<"items">, "item_2" as Id<"items">],
            mediaPhotoIds: ["photo_2" as Id<"itemPhotos">],
            createdAt: 5,
          }),
          queueEntry({
            _id: "entry_queued" as Id<"ingestionQueueEntries">,
            status: "queued",
            instructions: "Holiday bins need inventory.",
            mediaPhotoIds: [],
            createdAt: 4,
          }),
          // A queued entry whose background photo upload is still in flight: the
          // server rollup says "uploading" and it promised more photos than have
          // attached so far. Drives the "Uploading…" badge.
          queueEntry({
            _id: "entry_uploading" as Id<"ingestionQueueEntries">,
            status: "queued",
            instructions: "Pantry shelf, still uploading.",
            mediaPhotoIds: [],
            expectedMediaCount: 2,
            mediaUploadState: "uploading",
            createdAt: 4.5,
          }),
          // A queued entry whose upload permanently failed with no in-session
          // jobs (e.g. after a reload). Drives the "Upload failed" badge plus the
          // recovery affordances.
          queueEntry({
            _id: "entry_failed" as Id<"ingestionQueueEntries">,
            status: "queued",
            instructions: "Closet photo failed to upload.",
            mediaPhotoIds: [],
            expectedMediaCount: 1,
            mediaUploadState: "failed",
            createdAt: 4.2,
          }),
          queueEntry({
            _id: "entry_claimed" as Id<"ingestionQueueEntries">,
            status: "claimed",
            instructions: "Kitchen counter walkthrough.",
            claimedByAgentLabel: "Codex helper",
            mediaPhotoIds: ["photo_3" as Id<"itemPhotos">],
            createdAt: 3,
          }),
          queueEntry({
            _id: "entry_resolved" as Id<"ingestionQueueEntries">,
            status: "resolved",
            instructions: "Resolved capture.",
            mediaPhotoIds: [],
            createdAt: 2,
          }),
          queueEntry({
            _id: "entry_discarded" as Id<"ingestionQueueEntries">,
            status: "discarded",
            instructions: "Discarded duplicate capture.",
            mediaPhotoIds: [],
            createdAt: 1,
          }),
        ],
  }),
}));

import { IngestionQueueList } from "@/components/ingestion-queue-list";

beforeEach(() => {
  draftQuery.mockReset().mockResolvedValue(null);
  uploadStub.enqueue.mockClear();
  queueData.batch.mockReset().mockResolvedValue([]);
  queueData.single.mockClear();
  queueData.flaggedClaim = false;
  queueData.mutation.mockReset();
  queueData.mutation.mockResolvedValue(undefined);
  toastMock.toast.mockReset();
  toastMock.toastSaved.mockReset();
  toastMock.toastError.mockReset();
  uploadStub.pendingCountForEntry.mockReturnValue(0);
  uploadStub.jobsForEntry.mockReturnValue([] as unknown[]);
});

it.each(["tabs", "todo-done"] as const)("loads both owner streams in %s", async view => {
  paging.more = true;
  paging.load.mockClear();
  try {
    render(<IngestionQueueList householdId={"h" as Id<"households">} moveId={"m" as Id<"moves">} view={view} />);
    expect(screen.getByText(/Counts cover loaded captures/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Load older captures" }));
    expect(paging.load).toHaveBeenCalledTimes(2);
  } finally {
    paging.more = false;
  }
});

describe("IngestionQueueList tabs view", () => {
  it("lets a person answer, resolve or discard a flagged claimed capture in Needs action", async () => {
    queueData.flaggedClaim = true;
    const user = userEvent.setup();
    render(
      <IngestionQueueList
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );
    expect(screen.getByRole("tab", { name: /Needs action/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText(/Which room is this from/)).toBeVisible();
    const row = screen.getByText(/Which room is this from/).closest("li")!;
    expect(within(row).getByRole("button", { name: "Discard" })).toBeEnabled();
    expect(
      within(row).getByRole("button", { name: "Mark resolved" }),
    ).toBeEnabled();
    await user.click(within(row).getByRole("button", { name: /Open capture/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/Which room is this from/)).toBeVisible();
    expect(within(dialog).getByRole("textbox")).toBeEnabled();
    expect(
      within(dialog).getByRole("button", { name: "Discard" }),
    ).toBeEnabled();
    expect(
      within(dialog).getByRole("button", { name: "Mark resolved" }),
    ).toBeEnabled();
    await user.keyboard("{Escape}");
    await user.click(
      within(row).getByRole("button", {
        name: "Answer & requeue",
      }),
    );
    await user.clear(within(row).getByRole("textbox"));
    await user.type(
      within(row).getByRole("textbox"),
      "Blue bins go in the bedroom.",
    );
    await user.click(
      within(row).getByRole("button", { name: "Save directions" }),
    );
    expect(queueData.mutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entryId: "entry_needs_input",
        instructions: "Blue bins go in the bedroom.",
      }),
    );
    await user.click(within(row).getByRole("button", { name: "Discard" }));
    expect(queueData.mutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entryId: "entry_needs_input",
        status: "discarded",
      }),
    );
    await user.click(screen.getByRole("tab", { name: /Working/ }));
    expect(
      screen.queryByText(/Which room is this from/),
    ).not.toBeInTheDocument();
  });

  it("separates needs-action, working, and archived entries", async () => {
    const user = userEvent.setup();

    render(
      <IngestionQueueList
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );

    // Default "Needs action" tab: needsInput + processed entries only.
    expect(screen.getByText(/Which room is this from?/i)).toBeInTheDocument();
    expect(screen.getByText(/Proposed two items./i)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /View 2 produced items/ }),
    ).toHaveAttribute("href", "/app/items#inventory-records");
    expect(
      screen.getByText(
        "Agent questions and processed captures waiting for your review.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Holiday bins need inventory."),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Resolved capture.")).not.toBeInTheDocument();

    // Working tab: queued + claimed (including the uploading/failed queued ones).
    await user.click(screen.getByRole("tab", { name: /Working/ }));
    expect(
      screen.getByText(
        "Queued or claimed captures still being processed by an agent.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Holiday bins need inventory."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Kitchen counter walkthrough."),
    ).toBeInTheDocument();
    expect(screen.getByText("Codex helper")).toBeInTheDocument();
    expect(
      screen.queryByText(/Which room is this from?/i),
    ).not.toBeInTheDocument();

    // Archive tab: resolved + discarded.
    await user.click(screen.getByRole("tab", { name: /Archive/ }));
    expect(
      screen.getByText(
        "Resolved or discarded captures kept out of the active queue.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Resolved capture.")).toBeInTheDocument();
    expect(
      screen.getByText("Discarded duplicate capture."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Holiday bins need inventory."),
    ).not.toBeInTheDocument();
  });

  it("surfaces upload status badges in the Working tab", async () => {
    const user = userEvent.setup();

    render(
      <IngestionQueueList
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );

    await user.click(screen.getByRole("tab", { name: /Working/ }));

    // Server rollup "uploading" with photos still owed, but no live job in this
    // session (e.g. after a reload) => uploading badge plus an orphaned-pending
    // recovery row so the user isn't stuck.
    expect(screen.getAllByText(/Uploading…/).length).toBeGreaterThan(0);
    // Server rollup "failed" with no live jobs => failed badge.
    expect(screen.getByLabelText("Upload failed")).toBeInTheDocument();
    const failed = screen.getByLabelText("Upload failed").closest("li")!;
    expect(failed).not.toHaveAttribute("role");
    expect(failed).not.toHaveAttribute("tabindex");
    const open = within(failed).getByRole("button", { name: /Open capture/ });
    expect(open.tagName).toBe("BUTTON");
    open.focus();
    await user.tab();
    const add = within(failed).getByRole("button", { name: "Add the missing photos" });
    expect(add).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.tab();
    expect(within(failed).getByRole("button", { name: "Dismiss" })).toHaveFocus();
    open.focus();
    await user.keyboard(" ");
    expect(screen.getByRole("dialog")).toBeVisible();
    await user.keyboard("{Escape}");
    // Both the failed entry and the orphaned-uploading entry expose recovery:
    // "Add the missing photos" (editable, no live job to retry) + "Dismiss".
    expect(
      screen.getAllByRole("button", { name: /Add the missing photos/ }).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      screen.getAllByRole("button", { name: /Dismiss/ }).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("handles inline status failures without an unhandled rejection", async () => {
    const user = userEvent.setup();
    queueData.mutation.mockRejectedValueOnce(new Error("network"));

    render(
      <IngestionQueueList
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Mark resolved" }));

    expect(toastMock.toastError).toHaveBeenCalledWith(
      "Could not update that capture",
    );
  });

  it("shows an undo toast for discard and restores only once when Undo is clicked twice", async () => {
    const user = userEvent.setup();

    render(
      <IngestionQueueList
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Discard" }));

    expect(queueData.mutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entryId: "entry_needs_input",
        status: "discarded",
      }),
    );
    expect(toastMock.toast).toHaveBeenCalledWith(
      "Capture discarded",
      expect.objectContaining({
        action: expect.objectContaining({ label: "Undo" }),
        duration: 6000,
      }),
    );
    expect(toastMock.toastSaved).not.toHaveBeenCalledWith("Discarded");

    const undoAction = toastMock.toast.mock.calls[0]?.[1]?.action;
    await undoAction.onClick();
    await undoAction.onClick();

    expect(
      queueData.mutation.mock.calls.filter(
        ([args]) =>
          args.entryId === "entry_needs_input" && args.status === "queued",
      ),
    ).toHaveLength(1);
    expect(toastMock.toastSaved).toHaveBeenCalledWith("Restored.");
  });

  it("shows an undo toast for mark resolved and requeues from Undo", async () => {
    const user = userEvent.setup();

    render(
      <IngestionQueueList
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Mark resolved" }));

    expect(queueData.mutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entryId: "entry_processed",
        status: "resolved",
      }),
    );
    expect(toastMock.toast).toHaveBeenCalledWith(
      "Marked resolved",
      expect.objectContaining({
        action: expect.objectContaining({ label: "Undo" }),
        duration: 6000,
      }),
    );

    const undoAction = toastMock.toast.mock.calls[0]?.[1]?.action;
    await undoAction.onClick();

    expect(queueData.mutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entryId: "entry_processed",
        status: "queued",
      }),
    );
  });

  it("renders live per-file jobs: spinner tiles, the counted badge, and Retry", async () => {
    const user = userEvent.setup();

    // Two in-flight jobs (spinner tiles + "Uploading 2…") on the uploading
    // entry, and a permanently-failed in-session job (Retry) on the failed one.
    uploadStub.pendingCountForEntry.mockImplementation(
      (id: Id<"ingestionQueueEntries">) => (id === "entry_uploading" ? 2 : 0),
    );
    uploadStub.jobsForEntry.mockImplementation(
      (id: Id<"ingestionQueueEntries">) => {
        if (id === "entry_uploading") {
          return [
            {
              id: "job_a",
              status: "uploading",
              file: new File(["x"], "a.jpg", { type: "image/jpeg" }),
            },
            {
              id: "job_b",
              status: "queued",
              file: new File(["x"], "b.jpg", { type: "image/jpeg" }),
            },
          ] as unknown[];
        }
        if (id === "entry_failed") {
          return [
            {
              id: "job_c",
              status: "error",
              error: "network blip",
              file: new File(["x"], "c.jpg", { type: "image/jpeg" }),
            },
          ] as unknown[];
        }
        return [] as unknown[];
      },
    );

    render(
      <IngestionQueueList
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );

    await user.click(screen.getByRole("tab", { name: /Working/ }));

    // Live pending count drives the counted badge text and the per-file spinner
    // tiles (one per in-flight job).
    expect(screen.getByText("Uploading 2…")).toBeInTheDocument();
    expect(screen.getByLabelText("Uploading a.jpg")).toBeInTheDocument();
    expect(screen.getByLabelText("Uploading b.jpg")).toBeInTheDocument();
    // A failed in-session job offers Retry (vs. the reload case's "Add the
    // missing photos") plus the failed tile.
    expect(
      screen.getByRole("button", { name: /Retry upload/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Upload failed for c.jpg"),
    ).toBeInTheDocument();

    uploadStub.pendingCountForEntry.mockReturnValue(0);
    uploadStub.jobsForEntry.mockReturnValue([] as unknown[]);
  });

  it("exposes an Add images affordance on editable entries", async () => {
    const user = userEvent.setup();

    render(
      <IngestionQueueList
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );

    // needsInput is editable, so it gets an "Add images" button on the default
    // (Needs action) tab.
    expect(
      screen.getAllByRole("button", { name: "Add images" }).length,
    ).toBeGreaterThan(0);

    // The processed entry is NOT editable, so beyond needsInput nothing else on
    // this tab adds the affordance. Switch to Working where queued entries are
    // editable and confirm it appears there too.
    await user.click(screen.getByRole("tab", { name: /Working/ }));
    expect(
      screen.getAllByRole("button", { name: "Add images" }).length,
    ).toBeGreaterThan(0);
  });
});

describe("IngestionQueueList todo-done view", () => {
  it("filters by lifecycle bucket with count chips", async () => {
    const user = userEvent.setup();

    render(
      <IngestionQueueList
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
        view="todo-done"
      />,
    );

    // "To do" is the default filter (queued lifecycle bucket). The three queued
    // captures show; the resolved one does not.
    expect(screen.getByRole("tab", { name: /To do/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      screen.getByText("Holiday bins need inventory."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Resolved capture.")).not.toBeInTheDocument();

    // Review bucket holds processed + needsInput.
    await user.click(screen.getByRole("tab", { name: /Review/ }));
    expect(screen.getByText(/Which room is this from?/i)).toBeInTheDocument();
    expect(
      screen.queryByText("Holiday bins need inventory."),
    ).not.toBeInTheDocument();

    // Done bucket holds resolved + discarded.
    await user.click(screen.getByRole("tab", { name: /Done/ }));
    expect(screen.getByText("Resolved capture.")).toBeInTheDocument();
    expect(
      screen.getByText("Discarded duplicate capture."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Holiday bins need inventory."),
    ).not.toBeInTheDocument();
  });
});

describe("IngestionQueueList detail modal (MOVE-356)", () => {
  it("opens a capture detail modal when an entry is clicked", async () => {
    const user = userEvent.setup();

    render(
      <IngestionQueueList
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );

    // No modal until a row is opened.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Capture 1 is the needsInput entry (editable).
    await user.click(screen.getByRole("button", { name: "Open capture 1" }));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Capture 1")).toBeInTheDocument();
    // Editable entries expose the directions textarea seeded from the entry plus
    // the save/add/discard lifecycle actions in the footer.
    expect(within(dialog).getByLabelText("Directions")).toHaveValue(
      "Identify the blue bin.",
    );
    expect(
      within(dialog).getByRole("button", { name: "Save directions" }),
    ).toBeInTheDocument();

    // Esc returns to the list with no modal.
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does not open the modal when an inline action is clicked", async () => {
    const user = userEvent.setup();

    render(
      <IngestionQueueList
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );

    // Clicking a quick-action button inside the row must not bubble up and open
    // the row's detail modal.
    await user.click(screen.getByRole("button", { name: "Add images" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does not hijack Space from inline edit controls", async () => {
    const user = userEvent.setup();

    render(
      <IngestionQueueList
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Answer & requeue" }));
    const textarea = screen.getByLabelText("Edit directions");
    await user.clear(textarea);
    await user.type(textarea, "Garage shelf");

    expect(textarea).toHaveValue("Garage shelf");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("cancels inline direction edits with Escape and discards the draft", async () => {
    const user = userEvent.setup();

    render(
      <IngestionQueueList
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Answer & requeue" }));
    const textarea = screen.getByLabelText("Edit directions");
    await user.clear(textarea);
    await user.type(textarea, "Garage shelf draft");
    await user.keyboard("{Escape}");

    expect(screen.queryByLabelText("Edit directions")).not.toBeInTheDocument();
    expect(screen.getByText("Identify the blue bin.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Answer & requeue" }));
    expect(screen.getByLabelText("Edit directions")).toHaveValue(
      "Identify the blue bin.",
    );
  });

  it("ignores Escape when no inline direction edit is active", async () => {
    const user = userEvent.setup();

    render(
      <IngestionQueueList
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );

    await user.keyboard("{Escape}");

    expect(screen.queryByLabelText("Edit directions")).not.toBeInTheDocument();
    expect(screen.getByText("Identify the blue bin.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does not show saved state when detail save fails", async () => {
    const user = userEvent.setup();
    queueData.mutation.mockRejectedValueOnce(new Error("network"));

    render(
      <IngestionQueueList
        householdId={"household_123" as Id<"households">}
        moveId={"move_123" as Id<"moves">}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Open capture 1" }));
    const dialog = screen.getByRole("dialog");
    const textarea = within(dialog).getByLabelText("Directions");
    await user.clear(textarea);
    await user.type(textarea, "Garage shelf");
    await user.click(
      within(dialog).getByRole("button", { name: "Save directions" }),
    );

    expect(
      within(dialog).queryByText("Directions saved."),
    ).not.toBeInTheDocument();
    expect(toastMock.toastError).toHaveBeenCalledWith(
      "Could not save those directions",
    );
  });
});

function queueEntry(value: Partial<Doc<"ingestionQueueEntries">>) {
  return {
    _creationTime: 1,
    householdId: "household_123" as Id<"households">,
    moveId: "move_123" as Id<"moves">,
    sortOrder: value.createdAt ?? 1,
    createdByUserId: "user_123" as Id<"users">,
    updatedAt: value.createdAt ?? 1,
    ...value,
  } as Doc<"ingestionQueueEntries">;
}

it("refuses an oversize attachment attempt on a saved entry and accepts a smaller retry", async () => {
  draftQuery.mockResolvedValueOnce("Free plans allow 50 files.");
  render(
    <IngestionQueueList
      householdId={"household_123" as Id<"households">}
      moveId={"move_123" as Id<"moves">}
    />,
  );
  const row = screen.getByText(/Which room is this from/).closest("li")!;
  const picker = row.querySelector("input[type=file]")!;
  const file = new File(["photo"], "new.jpg", { type: "image/jpeg" });
  fireEvent.change(picker, { target: { files: Array(51).fill(file) } });
  expect(await within(row).findByRole("alert")).toHaveTextContent("Free plans allow 50 files.");
  expect(uploadStub.enqueue).not.toHaveBeenCalled();
  expect(queueData.mutation).not.toHaveBeenCalled();

  fireEvent.change(picker, { target: { files: [file] } });
  await waitFor(() => expect(uploadStub.enqueue).toHaveBeenCalledWith(
    expect.objectContaining({ entryId: "entry_needs_input" }),
    [{ file, kind: "image" }],
  ));
  expect(draftQuery.mock.calls.map(([, args]) => args.fileCount)).toEqual([51, 1]);
});

it("announces saved-entry refusal and clears the row alert on Escape", async () => {
  const user = userEvent.setup();
  let resolveCheck!: (message: string) => void;
  draftQuery.mockImplementationOnce(() => new Promise((resolve) => { resolveCheck = resolve; }));
  render(
    <IngestionQueueList
      householdId={"household_123" as Id<"households">}
      moveId={"move_123" as Id<"moves">}
    />,
  );

  await user.click(screen.getByRole("tab", { name: /Working/ }));
  const row = screen.getByText("Holiday bins need inventory.").closest("li")!;
  await user.click(within(row).getByRole("button", { name: /Open capture/ }));
  const dialog = screen.getByRole("dialog");
  const add = within(dialog).getByRole("button", { name: "Add images" });
  await user.click(add);
  const file = new File(["photo"], "new.jpg", { type: "image/jpeg" });
  fireEvent.change(row.querySelector("input[type=file]")!, { target: { files: Array(51).fill(file) } });

  expect(await within(dialog).findByText("Checking file limit…")).toBeVisible();
  await waitFor(() => expect(resolveCheck).toBeTypeOf("function"));
  const refusal = "Nothing was added. The Free plan allows up to 50 files at a time. Remove some files or choose fewer.";
  resolveCheck(refusal);
  const alert = await within(dialog).findByRole("alert");
  expect(alert).toHaveTextContent(refusal);
  expect(add.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const directions = within(dialog).getByLabelText("Directions");
  const save = within(dialog).getByRole("button", { name: "Save directions" });
  const scroller = directions.closest(".overflow-y-auto");
  expect(scroller).not.toBeNull();
  for (const control of [add, alert, save]) {
    expect(control.closest(".overflow-y-auto")).toBe(scroller);
  }
  expect(uploadStub.enqueue).not.toHaveBeenCalled();
  expect(queueData.mutation).not.toHaveBeenCalled();

  await user.type(directions, " One more note.");
  await user.click(save);
  await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull());

  draftQuery.mockResolvedValueOnce(refusal);
  await user.click(add);
  fireEvent.change(row.querySelector("input[type=file]")!, { target: { files: Array(51).fill(file) } });
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(refusal);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(within(row).queryByRole("alert")).not.toBeInTheDocument();
  await user.click(within(row).getByRole("button", { name: /Open capture/ }));
  expect(within(screen.getByRole("dialog")).queryByRole("alert")).toBeNull();
});

it("signs only a nearby capture's first four photos in one request", async () => {
  const callbacks = new Map<Element, () => void>();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      callbacks.set(target, () => this.callback(
        [{ target, isIntersecting: true } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      ));
    }
    disconnect() {}
  });
  try {
    queueData.batch.mockResolvedValue([{ photoId: "photo_1", url: "/test.jpg" }]);
    render(<IngestionQueueList householdId={"h" as Id<"households">} moveId={"m" as Id<"moves">} />);
    expect(queueData.single).not.toHaveBeenCalled();
    expect(queueData.batch).not.toHaveBeenCalled();
    const row = screen.getByText("Identify the blue bin.").closest("li")!;
    const media = within(row).getByLabelText("Capture media");
    await act(async () => callbacks.get(media)!());
    expect(queueData.batch).toHaveBeenCalledTimes(1);
    expect(queueData.batch).toHaveBeenCalledWith({
      householdId: "h", moveId: "m", variant: "card",
      photoIds: ["photo_1", "p2", "p3", "p4"],
    });
    expect(within(row).getByRole("img")).toHaveAttribute("loading", "lazy");
    expect(within(row).getByText("+1")).toBeVisible();
  } finally {
    vi.unstubAllGlobals();
  }
});
