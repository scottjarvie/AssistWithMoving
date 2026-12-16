/**
 * The floor-plan manifest and the phone-first mover packet: rooms announce
 * their counts, act as filters, labels settle once when a box changes room,
 * and the amber "needs handling" filter narrows every packet section.
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const access = vi.hoisted(() => ({ canReadPacket: true as boolean | undefined }));
const csv = vi.hoisted(() => ({ downloads: [] as Array<{ filename: string; body: string }> }));

vi.mock("convex/react", () => ({
  // The only live query these screens make here is the packet access check.
  useQuery: () => access.canReadPacket,
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
vi.mock("@/lib/csv", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/csv")>()),
  downloadCsv: (filename: string, body: string) => csv.downloads.push({ filename, body }),
}));
vi.mock("@/components/print-move", () => ({
  usePrintMove: () => ({ householdId: "h", moveId: "m", loading: false }),
  PrintMovePicker: () => null,
}));

import { PackingManifestFrame } from "@/components/packing-manifest/packing-manifest";
import { MoveManifestPanel } from "@/components/packing-manifest/move-manifest-panel";
import { MoverPacketView } from "@/components/printable-mover-packet";
import { buildPackingManifest, manifestRoomKey } from "@/lib/packing-manifest";
import { fixtureManifestInputs, fixtureMoverPacket } from "../fixtures/packing-manifest";

describe("PackingManifestFrame", () => {
  it("draws each destination room with its inline count and box labels", () => {
    render(<PackingManifestFrame manifest={buildPackingManifest(fixtureManifestInputs())} />);

    expect(screen.getByRole("heading", { name: "Packing manifest" })).toBeInTheDocument();
    const rooms = screen.getByRole("list", { name: "Packing manifest: rooms" });
    expect(within(rooms).getByText("Kitchen: 4 of 6 packed, 1 need handling")).toBeInTheDocument();
    const kitchen = screen.getByRole("list", { name: "Boxes for Kitchen" });
    expect(within(kitchen).getAllByRole("listitem")).toHaveLength(6);
    expect(within(kitchen).getByText(", packed, needs handling: fragile")).toBeInTheDocument();
    // Decorative glyphs never reach assistive technology.
    for (const svg of document.querySelectorAll("svg")) {
      expect(svg).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("offers the first box instead of an empty plan", () => {
    render(
      <PackingManifestFrame
        manifest={buildPackingManifest([])}
        empty={<a href="/app/movable-units">Pack the first box</a>}
      />,
    );
    expect(screen.getByRole("link", { name: "Pack the first box" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: /rooms/ })).not.toBeInTheDocument();
  });

  it("toggles a room filter and settles a label once when its room changes", async () => {
    const user = userEvent.setup();
    const onSelectRoom = vi.fn();
    const inputs = fixtureManifestInputs();
    const { rerender, container } = render(
      <PackingManifestFrame manifest={buildPackingManifest(inputs)} onSelectRoom={onSelectRoom} />,
    );
    // Loading a page never animates.
    expect(container.querySelectorAll("[data-settle]")).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: /^Office:/ }));
    expect(onSelectRoom).toHaveBeenCalledWith(manifestRoomKey("Office"));

    rerender(
      <PackingManifestFrame
        manifest={buildPackingManifest(inputs)}
        onSelectRoom={onSelectRoom}
        selectedRoom={manifestRoomKey("Office")}
      />,
    );
    expect(screen.getByRole("button", { name: /^Office:/ })).toHaveAttribute("aria-pressed", "true");

    const moved = inputs.map((box) => (box.code === "G-41" ? { ...box, destinationRoom: "Office" } : box));
    rerender(<PackingManifestFrame manifest={buildPackingManifest(moved)} onSelectRoom={onSelectRoom} />);
    const settling = container.querySelectorAll("[data-settle]");
    expect(settling).toHaveLength(1);
    expect(settling[0]).toHaveTextContent("G-41");
    expect(within(screen.getByRole("list", { name: "Boxes for Office" })).getByText("G-41")).toBeInTheDocument();
  });
});

describe("MoverPacketView", () => {
  const renderPacket = (props: Partial<Parameters<typeof MoverPacketView>[0]> = {}) =>
    render(
      <MoverPacketView
        householdId="h"
        moveId="m"
        mode="movingCompany"
        packet={fixtureMoverPacket()}
        {...props}
      />,
    );

  it("keeps mode, CSV and Print in one toolbar", () => {
    renderPacket();
    const toolbar = screen.getByRole("toolbar", { name: "Packet mode and output" });
    expect(within(toolbar).getByRole("link", { name: /Moving company/ })).toHaveAttribute("aria-current", "page");
    expect(within(toolbar).getByRole("link", { name: /Owner private/ })).toHaveAttribute(
      "href",
      "/app/mover-packet?householdId=h&moveId=m&mode=owner",
    );
    // Label in name: each mode is named by the words it shows (the short word
    // on a phone, the long one on a desk), never by a hidden override.
    for (const link of within(toolbar).getAllByRole("link")) {
      expect(link).not.toHaveAttribute("aria-label");
    }
    expect(within(toolbar).getByRole("link", { name: /Movers/ })).toHaveAttribute("aria-current", "page");
    expect(within(toolbar).getByRole("button", { name: "Download CSV" })).toBeEnabled();
    expect(within(toolbar).getByRole("button", { name: "Print" })).toBeEnabled();
  });

  it("narrows every section to the boxes that need handling", async () => {
    const user = userEvent.setup();
    renderPacket();
    const filters = screen.getByRole("group", { name: "Filter boxes" });
    await user.click(within(filters).getByRole("button", { name: /Needs handling/ }));

    expect(within(filters).getByRole("status")).toHaveTextContent("4/13 boxes");
    expect(window.location.search).toContain("focus=handling");
    const unassigned = screen.getByRole("heading", { name: "Unassigned" }).closest("section")!;
    // O-21 (do not move) and N-31 (first night) are off the truck and flagged.
    const labels = within(unassigned).getAllByRole("listitem").filter((item) => item.classList.contains("pm-label"));
    expect(labels.map((item) => item.getAttribute("data-room"))).toEqual([
      manifestRoomKey("Office"),
      manifestRoomKey("Nursery"),
    ]);
  });

  it("opens on a room from a deep link and clears it from the filter bar", async () => {
    const user = userEvent.setup();
    renderPacket({ initialRoom: manifestRoomKey("Main bedroom") });
    expect(screen.getByRole("button", { name: /^Main bedroom: \d/ })).toHaveAttribute("aria-pressed", "true");
    const filters = screen.getByRole("group", { name: "Filter boxes" });
    expect(within(filters).getByRole("status")).toHaveTextContent("3/13 boxes");
    // The Unassigned section lists no Main bedroom boxes.
    expect(screen.getAllByText("No boxes in this section.").length).toBeGreaterThan(0);

    await user.click(within(filters).getByRole("button", { name: "Main bedroom: clear room filter" }));
    expect(within(filters).queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^All/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows label rows with destination squares and amber handling tags", () => {
    renderPacket();
    const label = document.querySelector('.pm-label[data-handling][data-room="r:kitchen"]')!;
    expect(label).toHaveTextContent("K-01");
    expect(label).toHaveTextContent("to Kitchen");
    expect(within(label as HTMLElement).getByRole("list", { name: "Handling" })).toHaveTextContent("fragile");
  });

  it("prints and counts only what a filtered copy shows", () => {
    renderPacket({ initialRoom: manifestRoomKey("Office") });
    // The full plan stays on screen but never prints; paper gets this copy's rooms.
    expect(screen.getByRole("heading", { name: "Rooms" }).closest(".packet-section")).toHaveClass("print:hidden");
    const printed = screen.getByTestId("packet-print-rooms");
    expect(printed).toHaveClass("hidden", "print:block");
    const printedCodes = Array.from(printed.querySelectorAll(".pm-code")).map((node) => node.textContent);
    expect(printedCodes.sort()).toEqual(["O-21", "O-22"]);

    // Counts and checks are for this copy, and say so.
    expect(screen.getByTestId("packet-scope")).toHaveTextContent(
      "This copy: Office. Counts below cover only these 2 of 13 boxes.",
    );
    expect(screen.getByText("Boxes").nextElementSibling).toHaveTextContent("2");
    expect(screen.getByText("Checks for this copy only:")).toHaveTextContent("Office");
    expect(screen.getByText("2 boxes and 3 boxed items are included.")).toBeInTheDocument();
    // No other room's boxes anywhere in the packet body.
    const body = document.querySelector(".packet-page")!;
    const rows = Array.from(body.querySelectorAll(".pm-label")).map((row) => row.getAttribute("data-room"));
    expect(new Set(rows)).toEqual(new Set([manifestRoomKey("Office")]));
  });

  it("keeps an unknown room's filter, says it is not found, and offers the way back", async () => {
    const user = userEvent.setup();
    renderPacket({ initialRoom: manifestRoomKey("Sunroom") });
    expect(screen.getByRole("heading", { name: "Room not found" })).toBeInTheDocument();
    const filters = screen.getByRole("group", { name: "Filter boxes" });
    expect(within(filters).getByRole("status")).toHaveTextContent("0/13 boxes");
    expect(document.querySelectorAll(".packet-page .pm-label")).toHaveLength(0);
    expect(screen.getByRole("button", { name: /^All/ })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: /Download CSV/ })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Show all boxes" }));
    expect(screen.queryByRole("heading", { name: "Room not found" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^All/ })).toHaveAttribute("aria-pressed", "true");
    expect(window.location.search).not.toContain("room=");
  });

  it("downloads a CSV of just the filtered boxes, named for its scope", async () => {
    const user = userEvent.setup();
    csv.downloads.length = 0;
    renderPacket({ initialRoom: manifestRoomKey("Kitchen"), initialHandlingOnly: true });
    await user.click(screen.getByRole("button", { name: "Download CSV: Kitchen, needs handling" }));
    expect(csv.downloads).toHaveLength(1);
    const [{ filename, body }] = csv.downloads;
    expect(filename).toBe("assistwithmoving-mover-movingCompany-kitchen-needs-handling.csv");
    const boxRows = body.split("\n").filter((line) => line.startsWith("Box,"));
    expect(boxRows.map((line) => line.split(",")[1])).toEqual(["K-01"]);
    expect(body).toContain("1 boxes and 12 boxed items are included.");
  });

  it("shows the exact status on a phone label, like the table", () => {
    const packet = fixtureMoverPacket();
    const [lost, broken] = packet.sections.unassigned;
    const relabel = (box: typeof lost, status: string) => Object.assign(box, { status });
    relabel(lost, "missing");
    relabel(broken, "damaged");
    renderPacket({ packet });
    const rows = (code: string) =>
      Array.from(document.querySelectorAll(".pm-label")).filter((row) => row.textContent?.startsWith(code));
    for (const row of rows(lost.code)) expect(row.querySelector(".pm-label-state")).toHaveTextContent(/^missing$/);
    for (const row of rows(broken.code)) expect(row.querySelector(".pm-label-state")).toHaveTextContent(/^damaged$/);
  });

  it("keeps a long right-to-left room's clear button whole", () => {
    const packet = fixtureMoverPacket();
    const longName = "חדר השינה הגדול של ההורים בקומה השנייה ליד המרפסת";
    for (const box of packet.sections.allBoxes) {
      if (box.destinationRoom === "Office") Object.assign(box, { destinationRoom: longName });
    }
    renderPacket({ packet, initialRoom: manifestRoomKey(longName) });
    const chip = screen.getByRole("button", { name: `${longName}: clear room filter` });
    expect(chip).toHaveClass("max-w-full", "min-w-11");
    const name = chip.querySelector("span")!;
    expect(name).toHaveAttribute("dir", "auto");
    expect(name).toHaveClass("min-w-0", "truncate");
    expect(chip.querySelector("svg")).toHaveClass("shrink-0");
  });
});

describe("MoveManifestPanel", () => {
  const boxes = [
    { box: { _id: "b1", code: "K-01", status: "sealed", destinationRoom: "Kitchen" }, contents: [] },
    { box: { _id: "b2", code: "K-02", status: "open", destinationRoom: "Kitchen", assignmentWarnings: ["heavy"] }, contents: [] },
  ];

  it("links rooms to the packet for people who can open it", () => {
    access.canReadPacket = true;
    render(<MoveManifestPanel householdId="h" moveId="m" boxes={boxes} />);
    expect(screen.getByRole("link", { name: /^Kitchen:/ })).toHaveAttribute(
      "href",
      "/app/mover-packet?householdId=h&moveId=m&mode=owner&room=r%3Akitchen",
    );
    expect(screen.getByRole("link", { name: /Packet/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^1\s*need handling$/ })).toHaveAttribute("href", expect.stringContaining("focus=handling"));
  });

  it("shows a guest the same plan with no packet links", () => {
    access.canReadPacket = false;
    render(<MoveManifestPanel householdId="h" moveId="m" boxes={boxes} />);
    expect(screen.getByText("Kitchen: 1 of 2 packed, 1 need handling")).toBeInTheDocument();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    access.canReadPacket = true;
  });

  it("holds its place while the access check loads", () => {
    access.canReadPacket = undefined;
    render(<MoveManifestPanel householdId="h" moveId="m" boxes={boxes} />);
    expect(screen.getByRole("status", { name: "Loading packing manifest" })).toBeInTheDocument();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    access.canReadPacket = true;
  });
});
