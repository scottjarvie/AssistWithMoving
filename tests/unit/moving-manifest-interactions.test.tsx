import { fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { useQuery } from "convex/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import { ManifestTools, useManifest } from "@/components/manifest-tools";
import { CaptureBar } from "@/components/capture-bar";
import { shortTime } from "@/components/ai-stamp";
import { periodStart } from "@/components/move-progress";
import { MovingFaq } from "@/components/landing/moving-faq";

vi.mock("convex/react", () => ({ useQuery: vi.fn() }));
vi.mock("next/navigation", () => import("../helpers/live-navigation"));

function Controls() {
  const state = useManifest();
  return (
    <ManifestTools
      state={state}
      label="boxes"
      facets={["Kitchen", "Study"]}
      facetLabel="Rooms"
    />
  );
}

function capture(locked = false) {
  const attach = vi.fn(),
    setText = vi.fn(),
    select = vi.fn();
  render(
    <CaptureBar
      target={{
        moveId: "move" as Id<"moves">,
        householdId: "house" as Id<"households">,
        moveTitle: "Current",
      }}
      text=""
      setText={setText}
      context=""
      select={select}
      attach={attach}
      locked={locked}
      ready={false}
      send={vi.fn()}
      media={null}
      options="Kind"
      clearOptions={vi.fn()}
      status={null}
      checkingFiles={false}
      fileRefusal={null}
      focusPickerRef={null}
      hasFiles={false}
    />,
  );
  return { attach, setText, select, form: screen.getByRole("form") };
}

afterEach(() => {
  window.history.replaceState(null, "", "/");
  vi.mocked(useQuery).mockReset();
});

describe("Moving manifest controls", () => {
  it("keeps URL search focused through clear and independent of an active facet", async () => {
    window.history.replaceState(null, "", "/?q=coffee");
    const user = userEvent.setup();
    render(<Controls />);
    const search = screen.getByRole("searchbox");
    expect(search).not.toHaveFocus();
    expect(search).toHaveValue("coffee");
    await user.clear(search);
    expect(search).toHaveFocus();
    await user.type(search, "kettle");
    const filter = screen.getByRole("button", { name: "Filter" });
    expect(filter).toHaveAttribute("aria-expanded", "false");
    await user.click(filter);
    await user.selectOptions(screen.getByRole("combobox"), "Kitchen");
    await user.click(filter);
    await user.clear(search);
    expect(filter).toHaveAccessibleName("Filter (active)");
    expect(search).toHaveFocus();
  });
  it("ignores null blur, collapses on outside pointer, and keeps the picker mounted", () => {
    const { form } = capture();
    const note = screen.getByRole("textbox");
    const picker = form.querySelector('input[type="file"]');
    fireEvent.focus(note);
    fireEvent.blur(note, { relatedTarget: null });
    expect(form.querySelector("[inert]")).toBeNull();
    fireEvent.pointerDown(document.body);
    expect(form.querySelector("[inert]")).not.toBeNull();
    expect(form.querySelector('input[type="file"]')).toBe(picker);
    fireEvent.focus(note);
    fireEvent.click(screen.getByText("Full"));
    fireEvent.focusIn(document.body);
    expect(form.querySelector("[inert]")).toBeNull();
  });
  it("loads only picker projections and keeps the capture context values", () => {
    const names: string[] = [];
    vi.mocked(useQuery).mockImplementation((...[query, args]) => {
      expect(args).toEqual({ householdId: "house", moveId: "move" });
      const name = getFunctionName(query);
      names.push(name);
      if (name === "moveSpaces:listPickerForMove") return [{ _id: "room", name: "Kitchen", kind: "originRoom" }];
      if (name === "boxes:listPickerForMove") return [{ _id: "box", code: "B-001" }];
      throw new Error(`Unexpected CaptureBar subscription: ${name}`);
    });
    const { select } = capture();
    fireEvent.focus(screen.getByRole("textbox"));
    fireEvent.click(screen.getByRole("button", { name: "+ Context" }));
    const picker = screen.getByRole("combobox", { name: "Capture context" });
    expect(names).toEqual(["moveSpaces:listPickerForMove", "boxes:listPickerForMove"]);
    expect(screen.getByRole("option", { name: "Kitchen · Origin" })).toHaveValue("Space: Kitchen (originRoom, room)");
    fireEvent.change(picker, { target: { value: "Box: B-001 (box)" } });
    expect(select).toHaveBeenCalledWith("Box: B-001 (box)");
  });
  it("handles links, keeps ordinary text drops native, and prevents busy file navigation", () => {
    const { form, setText, attach } = capture(true);
    const dataTransfer = {
      types: ["Files"],
      files: [new File(["box"], "label.png", { type: "image/png" })],
      getData: () => "",
    };
    expect(fireEvent.drop(form, { dataTransfer })).toBe(false);
    expect(attach).not.toHaveBeenCalled();
    expect(setText).not.toHaveBeenCalled();
  });
  it("attaches files and appends URI lists, leaving plain text alone", () => {
    const { form, setText, attach } = capture();
    const pdf = new File(["quote"], "quote.pdf", { type: "application/pdf" });
    const transfer = { files: [], getData: () => "" };
    expect(
      fireEvent.drop(form, {
        dataTransfer: { ...transfer, types: ["text/plain"] },
      }),
    ).toBe(true);
    fireEvent.drop(form, {
      dataTransfer: {
        types: ["text/uri-list"],
        files: [],
        getData: () => "# Note\nhttps://example.org/quote",
      },
    });
    expect(setText).toHaveBeenCalledWith("https://example.org/quote");
    fireEvent.drop(form, {
      dataTransfer: { ...transfer, types: ["Files"], files: [pdf] },
    });
    expect(attach).toHaveBeenCalledWith([pdf]);
  });
  it("uses calendar boundaries and changes from time ago at 30 days", () => {
    const today = new Date(2026, 2, 31, 12).getTime();
    expect(periodStart(today, "Month", -1)).toEqual(new Date(2026, 1, 1));
    expect(periodStart(today, "Week", 0).getDay()).toBe(1);
    expect(periodStart(today, "Year", -1)).toEqual(new Date(2025, 0, 1));
    expect(shortTime(today - 29 * 86400000, today)).toBe("29d ago");
    expect(shortTime(today - 30 * 86400000, today)).not.toMatch(/ago/);
  });
  it("keeps controls out of accordion summaries", () => {
    const { container, rerender } = render(<MovingFaq />);
    expect(container.querySelectorAll("summary")).toHaveLength(4);
    expect(container.querySelector("a[href='/faq']")).toBeTruthy();
    rerender(<MovingFaq standalone />);
    expect(container.querySelectorAll("summary").length).toBeGreaterThan(10);
    expect(container.querySelector("summary button")).toBeNull();
  });
});
