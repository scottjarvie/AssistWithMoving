import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { SortMenu } from "@/components/inventory-sort-menu";
import { INVENTORY_SORT_OPTIONS } from "@/lib/inventory-sort";

describe("SortMenu", () => {
  it("offers every order by default", async () => {
    render(<SortMenu value="added" onChange={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Sort by Recently added" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(
      INVENTORY_SORT_OPTIONS.map((option) => option.label),
    );
  });

  it("offers only the orders a table's column headers cannot give (Law 26)", async () => {
    const onChange = vi.fn();
    const tableOnly = INVENTORY_SORT_OPTIONS.filter((option) =>
      ["added", "volume", "boxNumber", "itemNumber"].includes(option.id),
    );
    render(<SortMenu value="alpha" onChange={onChange} options={tableOnly} />);
    // The trigger still names the active order even when it came from a header-less view.
    await userEvent.click(screen.getByRole("button", { name: "Sort by Name (A–Z)" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Recently added",
      "Cubic feet (large → small)",
      "Box number (items last)",
      "Item number (boxes last)",
    ]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Box number (items last)" }));
    expect(onChange).toHaveBeenCalledWith("boxNumber");
  });
});
