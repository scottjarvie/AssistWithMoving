import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { CpscRecallSheet } from "@/components/cpsc-recall-sheet";

const { checkRecalls } = vi.hoisted(() => ({ checkRecalls: vi.fn() }));
vi.mock("convex/react", () => ({ useAction: () => checkRecalls }));

beforeEach(() => checkRecalls.mockReset());

it("checks only on explicit submit and renders the notice, source, and safety guidance", async () => {
  checkRecalls.mockResolvedValue({
    status: "ok", sinceDate: "2023-12-10", totalCount: 1,
    recalls: [{
      recallId: 1, recallNumber: "26001", recallDate: "2026-01-01",
      title: "Example heater recalled", product: "Example heater",
      hazard: "Overheating", remedy: "Get a refund",
      url: "https://www.cpsc.gov/Recalls/2026/example-heater",
    }],
  });
  const user = userEvent.setup();
  render(<CpscRecallSheet />);
  expect(checkRecalls).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Check CPSC Recalls" }));
  const drawer = within(screen.getByRole("dialog"));
  expect(checkRecalls).not.toHaveBeenCalled();
  await user.click(drawer.getByRole("button", { name: "space heater" }));
  expect(drawer.getByRole("textbox", { name: "Product keyword" })).toHaveValue("space heater");
  expect(checkRecalls).not.toHaveBeenCalled();

  const input = drawer.getByRole("textbox", { name: "Product keyword" });
  await user.clear(input);
  await user.type(input, "  EXAMPLE heater  ");
  await user.click(drawer.getByRole("button", { name: "Search" }));
  expect(checkRecalls).toHaveBeenCalledExactlyOnceWith({ keyword: "example heater" });
  expect(await drawer.findByText("Showing 1 of 1 matching U.S. CPSC recalls since 2023-12-10")).toBeInTheDocument();
  expect(await drawer.findByRole("heading", { name: "Example heater recalled" })).toBeInTheDocument();
  expect(drawer.getByText(/Recall 26001/)).toBeInTheDocument();
  expect(drawer.getByText("2026-01-01")).toBeInTheDocument();
  expect(drawer.getByText("Example heater")).toBeInTheDocument();
  expect(drawer.getByText("Overheating")).toBeInTheDocument();
  expect(drawer.getByText("Get a refund")).toBeInTheDocument();
  const link = drawer.getByRole("link", { name: "Official CPSC notice" });
  expect(link).toHaveAttribute("href", "https://www.cpsc.gov/Recalls/2026/example-heater");
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
  expect(drawer.getByText(/Safety recall data from the U.S. Consumer Product Safety Commission/)).toBeInTheDocument();
  expect(drawer.getByText(/verify exact model\/serial numbers on cpsc.gov/)).toBeInTheDocument();
});

it("guides invalid searches and distinguishes zero matches from an unavailable source", async () => {
  checkRecalls
    .mockResolvedValueOnce({ status: "ok", sinceDate: "2016-12-10", totalCount: 0, recalls: [] })
    .mockResolvedValueOnce({ status: "unavailable" });
  const user = userEvent.setup();
  render(<CpscRecallSheet />);
  await user.click(screen.getByRole("button", { name: "Check CPSC Recalls" }));
  const drawer = within(screen.getByRole("dialog"));
  const submit = drawer.getByRole("button", { name: "Search" });
  await user.click(submit);
  expect(drawer.getByRole("status")).toHaveTextContent("Enter a product keyword");
  expect(checkRecalls).not.toHaveBeenCalled();

  await user.click(drawer.getByRole("button", { name: "microwave" }));
  await user.click(submit);
  expect(await drawer.findByText("No matching U.S. CPSC recalls found since 2016-12-10")).toBeInTheDocument();
  await user.click(submit);
  expect(await drawer.findByText(/CPSC results are unavailable/)).toBeInTheDocument();
});
