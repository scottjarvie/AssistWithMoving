/**
 * The floor-plan manifest and the phone-first mover packet: rooms announce
 * their counts, act as filters, labels settle once when a box changes room,
 * and the amber "needs handling" filter narrows every packet section.
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
vi.mock("@/components/print-move", () => ({
  usePrintMove: () => ({ householdId: "h", moveId: "m", loading: false }),
  PrintMovePicker: () => null,
}));

import { PackingManifestFrame } from "@/components/packing-manifest/packing-manifest";
import { MoverPacketView } from "@/components/printable-mover-packet";
import { buildPackingManifest } from "@/lib/packing-manifest";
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
    expect(onSelectRoom).toHaveBeenCalledWith("office");

    rerender(
      <PackingManifestFrame
        manifest={buildPackingManifest(inputs)}
        onSelectRoom={onSelectRoom}
        selectedRoom="office"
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
    expect(within(toolbar).getByRole("link", { name: "Moving company" })).toHaveAttribute("aria-current", "page");
    expect(within(toolbar).getByRole("link", { name: "Owner private" })).toHaveAttribute(
      "href",
      "/app/mover-packet?householdId=h&moveId=m&mode=owner",
    );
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
    expect(labels.map((item) => item.getAttribute("data-room"))).toEqual(["office", "nursery"]);
  });

  it("opens on a room from a deep link and clears it from the filter bar", async () => {
    const user = userEvent.setup();
    renderPacket({ initialRoom: "main-bedroom" });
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
    const label = document.querySelector('.pm-label[data-handling][data-room="kitchen"]')!;
    expect(label).toHaveTextContent("K-01");
    expect(label).toHaveTextContent("to Kitchen");
    expect(within(label as HTMLElement).getByRole("list", { name: "Handling" })).toHaveTextContent("fragile");
  });
});
