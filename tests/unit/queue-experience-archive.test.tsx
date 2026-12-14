import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { QueueExperience } from "@/components/queue-experience-data";

type Notice = {
  action: { label: string; onClick: () => void | Promise<void> };
  onAutoClose?: () => void;
  onDismiss?: () => void;
};

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  review: vi.fn(),
  saved: vi.fn(),
  toast: Object.assign(vi.fn<(_: string, options: Notice) => number>(), {
    dismiss: vi.fn(),
  }),
}));

vi.mock("@/lib/toast", () => ({
  toast: mocks.toast,
  toastSaved: mocks.saved,
  toastError: vi.fn(),
}));
vi.mock("next/navigation", () => import("../helpers/live-navigation"));
vi.mock("convex/react", () => ({
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref) === "queue:reviewSuggestion" ? mocks.review :
      getFunctionName(ref) === "queue:createDirective" ? mocks.create : vi.fn(),
  useQuery(ref: Parameters<typeof getFunctionName>[0]) {
    switch (getFunctionName(ref)) {
      case "users:current":
        return { _id: "me" };
      case "moveParticipants:queueScopes":
        return {
          canManage: true,
          delegatedOwners: [{ userId: "other", name: "Lee" }],
        };
    }
  },
  usePaginatedQuery(ref: Parameters<typeof getFunctionName>[0]) {
    const results =
      getFunctionName(ref) === "queue:listForMove"
        ? ["me", "other", "other"].map((ownerUserId, index) => ({
            queueItemId: `note-${index}`,
            ownerUserId,
            directive: `Move note ${index}`,
            state: "waitingForAi",
            version: 3,
            resultRefs: [],
            createdAt: 1,
            updatedAt: 1,
          }))
        : [];
    return { results, status: "Exhausted", loadMore: vi.fn() };
  },
}));

const scope = {
  householdId: "household" as Id<"households">,
  moveId: "move" as Id<"moves">,
};

async function openActions(index: number) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: `Move note ${index}` }));
  await user.click(screen.getByRole("button", { name: "Handoff actions" }));
  return screen.getByRole("menuitem", { name: "Archive" });
}

async function archive(index = 1) {
  const button = await openActions(index);
  await act(async () => {
    fireEvent.click(button);
  });
  return mocks.toast.mock.calls.at(-1)![1];
}

function expectArchive(index = 1) {
  expect(mocks.review).toHaveBeenCalledWith({
    ...scope,
    queueItemId: `note-${index}`,
    expectedVersion: 3,
    operationId: expect.any(String),
    action: "archive",
  });
}

describe("Queue drafts from Ideas", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/app/queue");
  });

  it("lets the person edit a starter and saves only on submit", async () => {
    window.history.replaceState(null, "", "/app/queue?owner=me&idea=Finishing%20the%20kitchen");
    const user = userEvent.setup();
    render(<QueueExperience {...scope} />);
    const input = screen.getByLabelText("What should your AI pick up next?");
    expect(input).toHaveValue("What is still unboxed for the kitchen?");
    expect(mocks.create).not.toHaveBeenCalled();
    await user.type(input, " Include the pantry.");
    await user.click(screen.getByRole("button", {name: "Save handoff"}));
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith({
      ...scope, ownerUserId: "me", directive: "What is still unboxed for the kitchen? Include the pantry.",
      idempotencyKey: expect.any(String),
    });
    expect(input).toHaveValue("");
    expect(window.location.search).not.toContain("idea=");
  });

  it("ignores arbitrary text in the idea parameter", () => {
    window.history.replaceState(null, "", "/app/queue?idea=unlisted");
    render(<QueueExperience {...scope} />);
    expect(screen.getByLabelText("What should your AI pick up next?")).toHaveValue("");
  });
});

describe("QueueExperience handoff archive", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.toast.mockImplementation(() => mocks.toast.mock.calls.length);
    mocks.review.mockResolvedValue({ version: 4 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("archives an owned handoff immediately and restores the returned version", async () => {
    render(<QueueExperience {...scope} />);
    const notice = await archive(0);
    expectArchive(0);
    expect(notice.action.label).toBe("Undo");
    await notice.action.onClick();
    expect(mocks.review).toHaveBeenCalledTimes(2);
    expect(mocks.review).toHaveBeenLastCalledWith({
      ...scope,
      queueItemId: "note-0",
      expectedVersion: 4,
      operationId: expect.any(String),
      action: "restore",
    });
    expect(mocks.saved).toHaveBeenCalledWith("Handoff restored");
  });

  it("keeps an undone handoff even if dismiss and expiry arrive after a retry", async () => {
    const view = render(<QueueExperience {...scope} />);
    const first = await archive();
    expect(mocks.review).not.toHaveBeenCalled();
    await first.action.onClick();
    expect(mocks.toast.dismiss).toHaveBeenCalledWith(1);
    expect(mocks.saved).toHaveBeenCalledWith("Handoff kept");
    const retry = await archive();
    expect(mocks.toast).toHaveBeenCalledTimes(2);
    first.onDismiss!();
    first.onAutoClose!();
    await retry.action.onClick();
    view.unmount();
    expect(mocks.review).not.toHaveBeenCalled();
  });

  it.each(["onAutoClose", "onDismiss"] as const)(
    "commits once on %s",
    async (event) => {
      const view = render(<QueueExperience {...scope} />);
      const notice = await archive();
      expect(mocks.review).not.toHaveBeenCalled();
      notice[event]!();
      expectArchive();
      notice.onDismiss!();
      notice.onAutoClose!();
      await notice.action.onClick();
      view.unmount();
      expect(mocks.review).toHaveBeenCalledTimes(1);
      expect(mocks.saved).not.toHaveBeenCalledWith("Handoff kept");
    },
  );

  it("uses a six-second deadline even when the toast countdown is paused", async () => {
    render(<QueueExperience {...scope} />);
    const button = await openActions(1);
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(button);
    });
    await vi.advanceTimersByTimeAsync(5999);
    expect(mocks.review).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expectArchive();
    expect(mocks.toast.dismiss).toHaveBeenCalledWith(1);
    mocks.toast.mock.calls[0][1].onDismiss!();
    expect(mocks.review).toHaveBeenCalledTimes(1);
  });

  it("ignores repeat attempts while pending and while the write is in flight", async () => {
    let resolveWrite!: (result: { version: number }) => void;
    const write = new Promise<{ version: number }>((resolve) => {
      resolveWrite = resolve;
    });
    mocks.review.mockReturnValueOnce(write);
    render(<QueueExperience {...scope} />);
    const notice = await archive();
    await archive();
    expect(mocks.review).not.toHaveBeenCalled();
    notice.onDismiss!();
    await archive();
    expect(mocks.toast).toHaveBeenCalledTimes(1);
    expect(mocks.review).toHaveBeenCalledTimes(1);
    resolveWrite({ version: 4 });
  });

  it.each(["pagehide", "unmount"] as const)(
    "flushes each pending item once on %s",
    async (event) => {
      const view = render(<QueueExperience {...scope} />);
      const first = await archive(1);
      const second = await archive(2);
      if (event === "pagehide") window.dispatchEvent(new Event("pagehide"));
      else view.unmount();
      expectArchive(1);
      expectArchive(2);
      expect(mocks.toast.dismiss).toHaveBeenCalledWith(1);
      expect(mocks.toast.dismiss).toHaveBeenCalledWith(2);
      view.unmount();
      window.dispatchEvent(new Event("pagehide"));
      first.onAutoClose!();
      second.onDismiss!();
      expect(mocks.review).toHaveBeenCalledTimes(2);
    },
  );
});
