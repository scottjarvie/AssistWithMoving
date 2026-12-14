import { render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";

import { PrintableBoxLabels } from "@/components/printable-box-labels";
import { PrintableClaimPacket } from "@/components/printable-claim-packet";
import { PrintableEmployerPacket } from "@/components/printable-employer-packet";
import { PrintableLoadPlanPacket } from "@/components/printable-load-plan-packet";
import { PrintableMoverPacket } from "@/components/printable-mover-packet";
import { PrintablePcsPacket } from "@/components/printable-pcs-packet";
import { PrintableSubManifest } from "@/components/printable-sub-manifest";

const state = vi.hoisted(() => {
  const chosen = { _id: "chosen", householdId: "home", title: "Chosen move" };
  return {
    workspace: {
      selectedMove: chosen,
      activeMoves: [{ ...chosen, _id: "first" }, chosen],
      selectMove: vi.fn(),
      selectHousehold: vi.fn(),
    },
    read: vi.fn(),
  };
});
vi.mock("@/components/move-workspace-context", () => ({
  useMoveWorkspace: () => state.workspace,
}));
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQuery(
    ref: Parameters<typeof getFunctionName>[0],
    args: { moveId: string } | "skip",
  ) {
    if (args === "skip") return;
    const name = getFunctionName(ref);
    if (name === "moves:getForLink") {
      return args.moveId === "linked"
        ? { _id: "linked", householdId: "other" }
        : null;
    }
    state.read(name, args);
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

it.each([
  ["boxes:listForMove", PrintableBoxLabels],
  ["claimPackets:getForMove", PrintableClaimPacket],
  ["employerPackets:getForMove", PrintableEmployerPacket],
  ["estimates:reportForMove", PrintableLoadPlanPacket],
  ["moverPackets:getForMove", PrintableMoverPacket],
  ["pcsPackets:getForMove", PrintablePcsPacket],
  ["subManifests:getForMove", PrintableSubManifest],
] as const)(
  "prints the workspace selection and honors move-only links for %s",
  (query, Page) => {
    const { rerender } = render(<Page kind="storage" />);
    expect(state.read).toHaveBeenCalledWith(
      query,
      expect.objectContaining({ moveId: "chosen", householdId: "home" }),
    );
    rerender(<Page kind="storage" moveId="linked" />);
    expect(state.read).toHaveBeenCalledWith(
      query,
      expect.objectContaining({ moveId: "linked", householdId: "other" }),
    );
    expect(state.workspace.selectMove).toHaveBeenCalledWith("linked");
    state.read.mockClear();
    rerender(<Page kind="storage" moveId="unavailable" />);
    expect(state.read).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Your moves" })).toHaveAttribute(
      "href",
      "/app/moves",
    );
  },
);
