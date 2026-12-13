import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { UrlPager } from "@/components/url-pager";
import { usePagedRows, useUrlState } from "@/components/url-state";

vi.mock("next/navigation", () => import("../helpers/live-navigation"));
vi.mock("next/link", async () => ({
  default: (await import("../helpers/live-navigation")).LiveLink,
}));

const ROWS = Array.from({ length: 60 }, (_, index) => `Row ${index + 1}`);

function List() {
  const [query, setQuery] = useUrlState<string>("q", "");
  const [show, setShow] = useUrlState("show", "all", {
    allowed: ["all", "even"],
  });
  const matching = ROWS.filter(
    (row, index) => row.includes(query) && (show === "all" || index % 2 === 1),
  );
  const { page, rows } = usePagedRows(matching, 25);
  return (
    <div id="list">
      <input
        aria-label="Search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <button onClick={() => setShow(show === "all" ? "even" : "all")}>
        {show}
      </button>
      {rows.map((row) => (
        <p key={row}>{row}</p>
      ))}
      <UrlPager
        page={page}
        pageSize={25}
        total={matching.length}
        label="Row pages"
        listId="list"
      />
    </div>
  );
}

describe("a list whose view lives in the address", () => {
  it("opens the page and filters a shared link asks for", () => {
    window.history.replaceState(null, "", "/rows?show=even&page=2");
    render(<List />);
    expect(screen.getByText("26–30 of 30")).toBeInTheDocument();
    expect(screen.getByText("Row 52")).toBeInTheDocument();
  });

  it("goes back to page 1 when a filter changes, keeping the other filters", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/rows?show=even&page=2");
    render(<List />);
    await user.type(screen.getByLabelText("Search"), "Row 1");
    expect(window.location.search).toBe("?show=even&q=Row+1");
  });

  it("keeps filters on the page links", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/rows?show=even");
    render(<List />);
    await user.click(screen.getByRole("link", { name: "Next page" }));
    expect(window.location.search).toBe("?show=even&page=2");
  });

  it("shows the last page, with a way back, for a page past the end", () => {
    window.history.replaceState(null, "", "/rows?page=99");
    render(<List />);
    expect(screen.getByText("51–60 of 60")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Previous page" }),
    ).toHaveAttribute("href", "/rows?page=2");
  });

  it("ignores a filter value the list does not have", () => {
    window.history.replaceState(null, "", "/rows?show=nonsense");
    render(<List />);
    expect(screen.getByRole("button", { name: "all" })).toBeInTheDocument();
  });
});
