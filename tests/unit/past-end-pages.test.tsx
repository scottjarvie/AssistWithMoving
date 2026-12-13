import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";

/** One cursor list per query; `loadMore` hands out the next batch, as Convex does. */
const server = vi.hoisted(() => ({
  lists: {} as Record<string, unknown[]>,
  counts: undefined as Record<string, number> | undefined,
  loadMore: vi.fn(),
}));

vi.mock("next/navigation", () => import("../helpers/live-navigation"));
vi.mock("next/link", async () => ({
  default: (await import("../helpers/live-navigation")).LiveLink,
}));
vi.mock("../../convex/_generated/api", () => ({
  api: new Proxy(
    {},
    {
      get: (_api, ns) =>
        new Proxy({}, { get: (_ns, fn) => `${String(ns)}.${String(fn)}` }),
    },
  ),
}));
vi.mock("convex/react", async () => {
  const { useCallback, useState } = await import("react");
  return {
    useMutation: () => vi.fn(),
    useQuery: (name: string, args: unknown) => {
      if (args === "skip") return undefined;
      if (name === "queue.counts") return server.counts;
      if (name === "users.current") return { _id: "user_1" };
      if (name === "moveParticipants.queueScopes") {
        return { canManage: false, delegatedOwners: [] };
      }
      return undefined;
    },
    usePaginatedQuery: (
      name: string,
      args: unknown,
      { initialNumItems }: { initialNumItems: number },
    ) => {
      const [read, setRead] = useState(initialNumItems);
      const loadMore = useCallback(
        (count: number) => {
          server.loadMore(name, count);
          setRead((now) => now + count);
        },
        [name],
      );
      const all = server.lists[name] ?? [];
      return args === "skip"
        ? { status: "LoadingFirstPage", results: [], loadMore }
        : {
            status: read < all.length ? "CanLoadMore" : "Exhausted",
            results: all.slice(0, read),
            loadMore,
          };
    },
  };
});

import { QueueDesk, type QueueDeskItem } from "@/components/queue-experience";
import { QueueExperience } from "@/components/queue-experience-data";
import { QueueSuggestions } from "@/components/queue-suggestions";
import { DataTable } from "@/components/ui/data-table";
import { UrlPager, useUrlPage } from "@/components/url-pager";
import { usePagedRows } from "@/components/url-state";

const householdId = "household_1" as Id<"households">;
const moveId = "move_1" as Id<"moves">;
const SIZE = 25;

const named = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `row_${index + 1}`,
    name: `Row ${index + 1}`,
  }));

function PlainList({ count }: { count: number }) {
  const { page, rows, total } = usePagedRows(named(count), SIZE);
  return (
    <div id="list">
      {rows.map((row) => (
        <p key={row.id}>{row.name}</p>
      ))}
      <UrlPager
        page={page}
        pageSize={SIZE}
        total={total}
        label="Pages"
        listId="list"
      />
    </div>
  );
}

function Table({ count }: { count: number }) {
  return (
    <DataTable
      data={named(count)}
      columns={[{ accessorKey: "name", header: "Name" }]}
      getRowId={(row) => row.id}
      pageSize={SIZE}
      emptyState={<p>Nothing here yet</p>}
    />
  );
}

const handoff = (index: number): QueueDeskItem => ({
  id: `handoff_${index}`,
  source: "handoff",
  ownerUserId: "user_1",
  ownerLabel: null,
  directive: `Row ${index}`,
  summary: null,
  state: "waitingForAi",
  stateLabel: "Waiting on AI",
  requiredAction: null,
  nextStep: null,
  waitingReason: null,
  resultSummary: null,
  resultRefs: [],
  claimLabel: null,
  claimExpiresAt: null,
  terminalReason: null,
  failure: null,
  version: 1,
  createdAt: 1_750_000_000_000 - index,
  updatedAt: 1_750_000_000_000 - index,
});
const handoffs = (count: number) =>
  Array.from({ length: count }, (_, index) => handoff(index + 1));

function Desk({
  count,
  ...rest
}: { count: number } & Partial<React.ComponentProps<typeof QueueDesk>>) {
  return (
    <QueueDesk
      items={handoffs(count)}
      page={useUrlPage()}
      activeApiKeyCount={1}
      loading={false}
      onCreateDirective={vi.fn()}
      onSelectItem={vi.fn()}
      ownerScope="user_1"
      ownerOptions={[]}
      onOwnerScopeChange={vi.fn()}
      activities={[]}
      activitiesLoading={false}
      hasMoreActivities={false}
      onLoadMoreActivities={vi.fn()}
      onProvideInput={vi.fn()}
      onCancel={vi.fn()}
      captureWorkspacePath={null}
      savedWorkPath={null}
      {...rest}
    />
  );
}

const suggestions = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    queueItemId: `suggestion_${index + 1}`,
    directive: `Row ${index + 1}`,
    addedBy: "ai_suggestion",
    suggestionStatus: "open",
    suggestionReason: "",
    suggestionOptions: [],
    dismissReason: null,
  }));

/** What the server holds; `QueueSuggestions` reads it for itself. */
function seedSuggestions(count: number) {
  server.lists["queue.suggestionPage"] = suggestions(count);
  server.counts = { suggestions: count };
}

function Suggestions({
  archived = false,
}: {
  count: number;
  archived?: boolean;
}) {
  return (
    <QueueSuggestions
      householdId={householdId}
      moveId={moveId}
      active
      archived={archived}
      page={useUrlPage()}
      onViewChange={vi.fn()}
    />
  );
}

const go = (search: string) =>
  window.history.replaceState(null, "", `/list${search}`);

function expectNoLies() {
  expect(screen.queryByText(/^Row \d+$/)).not.toBeInTheDocument();
  expect(
    screen.queryByText(/nothing (here|waiting)|nothing is waiting/i),
  ).not.toBeInTheDocument();
  expect(screen.queryByText(/\d+–\d+/)).not.toBeInTheDocument();
  expect(document.querySelector(".awk-page-range")).toBeNull();
  expect(screen.queryByRole("link", { name: "Previous page" })).toBeNull();
}

beforeEach(() => {
  server.lists = {};
  server.counts = undefined;
  server.loadMore.mockClear();
});

describe.each([
  ["usePagedRows with UrlPager", PlainList],
  ["DataTable", Table],
  ["QueueDesk", Desk],
  ["QueueSuggestions", Suggestions],
])("a page past the end of %s", (_name, List) => {
  it("with no rows offers page 1 instead of an empty state", () => {
    go("?q=lamp&page=2");
    seedSuggestions(0);
    render(<List count={0} />);
    expectNoLies();
    expect(screen.getByText(/Page 2 is past the end/)).toHaveTextContent(
      "This view is empty right now.",
    );
    const back = screen.getByRole("link", { name: "Go to page 1" });
    expect(back).toHaveAttribute("href", "/list?q=lamp");
    expect(back).toHaveClass("min-h-11");
    expect(screen.queryByRole("link", { name: /Go to page [^1]/ })).toBeNull();
  });

  it("with one page of rows does not pass page 1 off as page 2", () => {
    go("?sort=name&page=2");
    seedSuggestions(SIZE);
    render(<List count={SIZE} />);
    expectNoLies();
    expect(screen.getByText(/Page 2 is past the end/)).toHaveTextContent(
      "Everything in this view is on page 1.",
    );
    expect(screen.getByRole("link", { name: "Go to page 1" })).toHaveAttribute(
      "href",
      "/list?sort=name",
    );
    expect(screen.queryByRole("link", { name: /Go to page [^1]/ })).toBeNull();
  });

  it("with more pages links the first and the last real one", async () => {
    go("?sort=name&page=9000");
    seedSuggestions(60);
    render(<List count={60} />);
    expectNoLies();
    expect(screen.getByText(/Page 9,000 is past the end/)).toHaveTextContent(
      "This view has 3 pages.",
    );
    expect(screen.getByRole("link", { name: "Go to page 1" })).toHaveAttribute(
      "href",
      "/list?sort=name",
    );
    const last = screen.getByRole("link", { name: "Go to page 3" });
    expect(last).toHaveAttribute("href", "/list?sort=name&page=3");
    expect(last).toHaveClass("min-h-11");
    await userEvent.click(last);
    expect(screen.getByText("51–60 of 60")).toBeInTheDocument();
    expect(screen.queryByText(/past the end/)).not.toBeInTheDocument();
  });

  it("still opens the last real page directly", () => {
    go("?page=3");
    seedSuggestions(60);
    render(<List count={60} />);
    expect(screen.getByText("51–60 of 60")).toBeInTheDocument();
    expect(screen.queryByText(/past the end/)).not.toBeInTheDocument();
  });
});

describe("reading ahead in the Queue", () => {
  const captures = "queue.listCaptureAdapter";
  const rows = (count: number) =>
    handoffs(count).map((item) => ({
      ...item,
      queueItemId: item.id,
      claim: null,
      resultRefs: [],
    }));
  const calls = (name: string) =>
    server.loadMore.mock.calls.filter(([called]) => called === name).length;
  const renderQueue = () =>
    render(<QueueExperience householdId={householdId} moveId={moveId} />);
  const list = () => document.getElementById("queue-list")!.parentElement!;

  it("stops after a fixed budget when nobody counted the rows", async () => {
    go("?page=9000");
    server.lists["queue.listForMove"] = rows(1200);
    renderQueue();
    expect(calls("queue.listForMove")).toBe(4);
    expect(calls(captures)).toBe(0);
    expect(within(list()).getByRole("status")).toHaveTextContent(
      "Nothing on page 9,000 so far. Older handoffs have not been read yet.",
    );
    expect(list()).not.toHaveTextContent(/–|last page|past the end/);
    expect(
      within(list()).getByRole("link", { name: "Go to page 1" }),
    ).toHaveClass("min-h-11");
    expect(
      within(list()).getByRole("link", { name: "Go to page 10" }),
    ).toHaveAttribute("href", "/list?page=10");

    const more = within(list()).getByRole("button", { name: "Keep looking" });
    expect(more).toHaveClass("min-h-11");
    await userEvent.click(more);
    expect(calls("queue.listForMove")).toBe(8);
  });

  it("finds the true end when Keep looking reaches it", async () => {
    go("?page=9000");
    server.lists["queue.listForMove"] = rows(300);
    renderQueue();
    await userEvent.click(screen.getByRole("button", { name: "Keep looking" }));
    expect(screen.queryByRole("button", { name: "Keep looking" })).toBeNull();
    expect(within(list()).getByRole("status")).toHaveTextContent(
      "Page 9,000 is past the end. This view has 12 pages.",
    );
  });

  it("reads nothing extra when the count already rules the page out", () => {
    go("?page=9000");
    server.lists["queue.listForMove"] = rows(1200);
    server.counts = { waitingForAi: 1200 };
    renderQueue();
    expect(server.loadMore).not.toHaveBeenCalled();
    expect(within(list()).getByRole("status")).toHaveTextContent(
      "This view has 48 pages.",
    );
  });

  it("reads a counted page in full, however deep", () => {
    go("?page=40");
    server.lists["queue.listForMove"] = rows(1200);
    server.counts = { waitingForAi: 1200 };
    renderQueue();
    expect(screen.getByText("976–1,000 of 1,200")).toBeInTheDocument();
  });

  it("prints no range for a sparse search that has not finished", () => {
    go("?q=no-such-handoff&page=2");
    server.lists["queue.listForMove"] = rows(1200);
    server.counts = { waitingForAi: 1200 };
    renderQueue();
    expect(calls("queue.listForMove")).toBe(4);
    expect(within(list()).getByRole("status")).toHaveTextContent(
      "No matches on page 2 so far.",
    );
    expect(list()).not.toHaveTextContent(/–|past the end/);
  });

  it("says a finished search found nothing", () => {
    go("?q=no-such-handoff");
    server.lists["queue.listForMove"] = rows(30);
    renderQueue();
    expect(within(list()).getByText("No matching handoffs.")).toBeInTheDocument();
  });

  it("caps archived suggestions, which have no count", async () => {
    go("?page=9000");
    seedSuggestions(1200);
    render(<Suggestions count={1200} archived />);
    expect(calls("queue.suggestionPage")).toBe(4);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Nothing on page 9,000 so far. Older ones have not been read yet.",
    );
    expect(screen.queryByText(/\d+–\d+/)).not.toBeInTheDocument();
    await act(async () =>
      screen.getByRole("button", { name: "Keep looking" }).click(),
    );
    expect(calls("queue.suggestionPage")).toBe(8);
  });
});
