import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const apiMock = vi.hoisted(() => ({
  proPasses: {
    listProPasses: "proPasses.listProPasses",
    countProPasses: "proPasses.countProPasses",
    grantFriendProPass: "proPasses.grantFriendProPass",
    extendFriendProPass: "proPasses.extendFriendProPass",
    revokeFriendProPass: "proPasses.revokeFriendProPass",
    regrantFriendProPass: "proPasses.regrantFriendProPass",
  },
}));

const calls = vi.hoisted(() => ({
  list: [] as unknown[],
  count: [] as unknown[],
  countValue: undefined as unknown,
  mutations: new Map<string, ReturnType<typeof vi.fn>>(),
}));

vi.mock("../../convex/_generated/api", () => ({ api: apiMock }));
vi.mock("convex/react", () => ({
  usePaginatedQuery: (_query: string, args: unknown) => {
    calls.list.push(args);
    return { results: [], status: "Exhausted", loadMore: vi.fn() };
  },
  useQuery: (_query: string, args: unknown) => {
    calls.count.push(args);
    return calls.countValue;
  },
  useMutation: (name: string) => {
    if (!calls.mutations.has(name)) calls.mutations.set(name, vi.fn(async () => ({ action: "create" })));
    return calls.mutations.get(name);
  },
}));

import { FriendProPasses } from "@/components/admin/friend-pro-passes";

describe("FriendProPasses", () => {
  beforeEach(() => {
    calls.list.length = 0;
    calls.count.length = 0;
    calls.countValue = undefined;
    calls.mutations.clear();
  });

  it("names the card, defaults to one year and shows dashes until server counts arrive", () => {
    render(<FriendProPasses />);
    expect(screen.getByText("Give 1-Year Friend & Tester Pro Pass")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Give 1 year of Pro" })).toBeInTheDocument();
    expect(screen.getAllByText("–").length).toBeGreaterThan(0);
  });

  it("asks the list and the counts with the same filter and search, every render", async () => {
    render(<FriendProPasses />);
    await userEvent.click(screen.getByRole("button", { name: /^Live/ }));
    expect(calls.list.at(-1)).toEqual({ status: "live", search: "", asOf: 0 });
    expect(calls.count.at(-1)).toEqual(calls.list.at(-1));
    expect(calls.list).toEqual(calls.count);
  });

  it("sends a grant with exactly the server's arguments, including an operation id", async () => {
    render(<FriendProPasses />);
    await userEvent.type(screen.getByLabelText(/email/i), "friend@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Give 1 year of Pro" }));
    const grant = calls.mutations.get(apiMock.proPasses.grantFriendProPass)!;
    expect(grant).toHaveBeenCalledTimes(1);
    expect(grant.mock.calls[0][0]).toMatchObject({ email: "friend@example.com", userId: null, durationDays: 365, note: null });
    expect(grant.mock.calls[0][0].operationId).toMatch(/^pp-/);
  });

  it("re-asks the list and the counts together when the next pass boundary passes", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000_000);
      const zero = { all: 0, live: 0, active: 0, expiring_soon: 0, expired: 0, revoked: 0 };
      calls.countValue = { counts: zero, total: 0, exact: true, truncated: false, cappedAt: null, cappedBy: null, nextBoundaryAt: 1_005_000 };
      render(<FriendProPasses />);
      expect(calls.list.at(-1)).toMatchObject({ asOf: 0 });
      act(() => { vi.advanceTimersByTime(5_500); });
      expect(calls.list.at(-1)).toMatchObject({ asOf: 0 });
      act(() => { vi.advanceTimersByTime(600); });
      expect(calls.list.at(-1)).toMatchObject({ asOf: 1_006_000 });
      expect(calls.count.at(-1)).toEqual(calls.list.at(-1));
    } finally {
      vi.useRealTimers();
    }
  });
});
