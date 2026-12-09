import { render, screen } from "@testing-library/react";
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
    return undefined;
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
    expect(calls.list.at(-1)).toEqual({ status: "live", search: "" });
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
});
