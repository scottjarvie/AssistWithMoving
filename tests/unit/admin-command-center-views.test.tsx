import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import {
  AdminPageHeader,
  AdminSiteStoryView,
  AdminUsageHeader,
} from "../../src/components/admin/commandCenter/AdminCommandCenter";
import { MovingUsageReport, MovingUsersReport } from "../../src/components/admin/moving-admin-reports";
import story from "../../src/lib/admin/siteStory.json";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  vi.useRealTimers();
  refresh.mockReset();
});

it("previews 15 plain-English shipped entries and lets the operator expand the list", () => {
  render(<AdminSiteStoryView story={story} now={Date.parse(story.generatedAt)} />);
  const shipped = screen.getByRole("region", { name: "Shipped" });
  expect(within(shipped).getAllByRole("listitem")).toHaveLength(15);
  expect(within(shipped).getByText("Put site and account links in one menu")).toBeVisible();
  fireEvent.click(within(shipped).getByRole("button", { name: "Show all (60)" }));
  expect(within(shipped).getAllByRole("listitem")).toHaveLength(60);
  fireEvent.click(within(shipped).getByRole("button", { name: "Show less" }));
  expect(within(shipped).getAllByRole("listitem")).toHaveLength(15);
});

it("switches actual usage history, refreshes, and updates the age without showing unknown storage as zero", async () => {
  vi.useFakeTimers();
  const now = Date.parse("2026-12-14T12:00:00Z");
  vi.setSystemTime(now);
  const latest = { type: "moves", label: "Moves", total: 10, added: 3, daysReported: 1 };
  const series = { metric: "moves", label: "New moves", points: [{ day: "2026-12-13", value: 3 }] };
  render(<MovingUsageReport generatedAt={now} storage={{ b2Bytes: null, measuredAt: null }}
    topAccounts={[]} failingUploads={[]} dataByPeriod={{
      "7d": { recordsByType: [latest], daily: [series] },
      "30d": { recordsByType: [{ ...latest, added: 10, daysReported: 2 }],
        daily: [{ ...series, points: [{ day: "2026-11-20", value: 7 }, ...series.points] }] },
    }} />);
  const period = screen.getByRole("combobox", { name: "Usage period" });
  expect(within(period).getAllByRole("option").map((option) => option.textContent)).toEqual(["7 days", "30 days"]);
  expect(screen.getByRole("img", { name: /New moves/ })).toHaveAccessibleName(/peak 7/i);
  fireEvent.change(period, { target: { value: "7d" } });
  expect(screen.getByRole("img", { name: /New moves/ })).toHaveAccessibleName(/peak 3/i);
  expect(screen.getByText("Awaiting the first storage rollup.")).toBeVisible();
  expect(screen.queryByText("0 B")).not.toBeInTheDocument();
  expect(screen.getByText(/^just now$/i)).toBeVisible();
  act(() => vi.advanceTimersByTime(120_000));
  expect(screen.getByText("2 min ago")).toBeVisible();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Refresh" })); });
  expect(refresh).toHaveBeenCalledOnce();
});

it("keeps the Users table's records, storage, and relative activity readable", () => {
  vi.useFakeTimers();
  const now = Date.parse("2026-12-14T12:00:00Z");
  vi.setSystemTime(now);
  render(<MovingUsersReport generatedAt={now} users={[{
    id: "example", displayName: "Account example", email: null, plan: "free", joinedAt: now,
    lastSeenAt: now, recordCount: 2, storedBytes: Number.NaN, quotaBytes: 1000, aiConnections: 0,
  }]} />);
  expect(screen.getByRole("columnheader", { name: "Records" })).toBeVisible();
  expect(screen.getByRole("columnheader", { name: "Storage" })).toBeVisible();
  const row = screen.getByRole("row", { name: /Account example/ });
  expect(within(row).getByRole("cell", { name: "2" })).toBeVisible();
  expect(within(row).getByRole("cell", { name: "—" })).toBeVisible();
  act(() => vi.advanceTimersByTime(120_000));
  expect(within(row).getByRole("cell", { name: "2 min ago" })).toBeVisible();
});

it.each([
  1e16,
  -1e16,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
])("hardened AdminCommandCenter headers ignore out-of-range or non-finite generatedAt=%s without RangeError", (badGeneratedAt) => {
  const { container, unmount } = render(
    <>
      <AdminPageHeader title="Overview" generatedAt={badGeneratedAt} />
      <AdminUsageHeader generatedAt={badGeneratedAt} period="30d" />
    </>,
  );
  expect(container.querySelector("time")).toBeNull();
  expect(screen.getByRole("heading", { name: "Overview" })).toBeVisible();
  unmount();
});

it.each([
  1e16,
  -1e16,
  Number.NaN,
  Number.POSITIVE_INFINITY,
])("MovingUsageReport and MovingUsersReport survive invalid timestamps (%s) without RangeError", (badMs) => {
  vi.useFakeTimers();
  const now = Date.parse("2026-12-14T12:00:00Z");
  vi.setSystemTime(now);
  const { container } = render(
    <>
      <MovingUsageReport
        generatedAt={badMs}
        storage={{ b2Bytes: null, measuredAt: null }}
        topAccounts={[]}
        failingUploads={[
          {
            id: "u1",
            accountLabel: "Test household",
            fileKind: "photo",
            bytes: 1200,
            state: "failed",
            startedAt: badMs,
          },
        ]}
        dataByPeriod={{
          "7d": { recordsByType: [], daily: [] },
          "30d": { recordsByType: [], daily: [] },
        }}
      />
      <MovingUsersReport
        generatedAt={badMs}
        users={[
          {
            id: "u-bad-clock",
            displayName: "Bad Clock User",
            email: null,
            plan: "free",
            joinedAt: now,
            lastSeenAt: now - 120_000,
            recordCount: 1,
            storedBytes: 100,
            quotaBytes: 1000,
            aiConnections: 0,
          },
        ]}
      />
    </>,
  );
  const times = container.querySelectorAll("time");
  for (const el of times) {
    expect(el.getAttribute("dateTime")).toBeNull();
  }
  expect(screen.getByText("Test household")).toBeVisible();
  act(() => vi.advanceTimersByTime(10));
  const row = screen.getByRole("row", { name: /Bad Clock User/ });
  expect(within(row).getByRole("cell", { name: "2 min ago" })).toBeVisible();
});
