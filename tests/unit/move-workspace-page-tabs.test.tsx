import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MoveWorkspaceValue } from "@/components/move-workspace-context";
import type { Id } from "../../convex/_generated/dataModel";

const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({useRouter:()=>({replace})}));
const featureFlagState = vi.hoisted(() => ({
  enabled: true,
}));

vi.mock("@/components/move-workspace-context", () => ({
  useMoveWorkspace: () =>
    ({
      householdId: "household_123" as Id<"households">,
      moveId: "move_123" as Id<"moves">,
      selectedMove: {
        _id: "move_123" as Id<"moves">,
        _creationTime: 1,
        householdId: "household_123" as Id<"households">,
        title: "Test move",
        type: "local",
        status: "planning",
        origin: "Old home",
        destination: "New home",
        unitSystem: "imperial",
        createdByUserId: "user_123" as Id<"users">,
        createdAt: 1,
        updatedAt: 1,
      },
      selectHousehold: vi.fn(),
      households: [],
      moves: [],
      activeMoves: [],
      selectMove: vi.fn(),
      featureFlags: [],
      loadingIdentity: false,
      loadingHouseholds: false,
      loadingMoves: false,
      loadingParticipantMoves: false,
      moveLinkMessage: null,
    }) satisfies MoveWorkspaceValue,
}));

vi.mock("@/components/move-workspace-header", () => ({
  MoveWorkspaceHeader: ({ title }: { title: string }) => (
    <header>{title}</header>
  ),
}));

// The operations nav reads usePathname() + the optional workspace; stub it so
// the page-tab tests stay focused on tab routing (matches the other child mocks).
vi.mock("@/components/move-operations-nav", () => ({
  MoveOperationsNav: () => null,
}));

// The configure page reads count queries directly in its body. Returning
// undefined keeps the tab badges off and exercises the loading-tolerant path.
vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useMutation: () => async () => undefined,
}));

// Configure page child surfaces — stubbed so the tab/hash routing is what is
// under test, not the panels themselves.
vi.mock("@/components/configure/location-config-card", () => ({
  LocationConfigCard: ({ side }: { side: string }) => (
    <div>{`${side} location config surface`}</div>
  ),
}));
vi.mock("@/components/configure/move-areas-panel", () => ({
  MoveAreasPanel: ({ title }: { title: string }) => <div>{title}</div>,
}));
vi.mock("@/components/configure/move-details-panel", () => ({
  MoveDetailsPanel: () => <div>Move details surface</div>,
}));
vi.mock("@/components/configure/transport-methods-panel", () => ({
  TransportMethodsPanel: () => <div>Transport methods surface</div>,
}));
vi.mock("@/components/household-member-manager", () => ({
  HouseholdMemberManager: () => <div>Household member surface</div>,
}));

vi.mock("@/lib/feature-flags", () => ({
  flagEnabled: () => featureFlagState.enabled,
}));

vi.mock("@/components/move-questions-panel", () => ({
  MoveQuestionsPanel: () => <div>Decision questions surface</div>,
}));
vi.mock("@/components/packing-debt-dashboard", () => ({
  PackingDebtDashboard: () => <div>Readiness dashboard surface</div>,
}));
vi.mock("@/components/move-people-manager", () => ({
  MovePeopleManager: () => <div>People manager surface</div>,
}));
vi.mock("@/components/planning-defaults-panel", () => ({
  PlanningDefaultsPanel: () => <div>Planning defaults surface</div>,
}));
vi.mock("@/components/ingestion-capture-form", () => ({
  IngestionCaptureForm: () => <div>Capture form surface</div>,
}));
vi.mock("@/components/ingestion-queue-list", () => ({
  IngestionQueueList: () => <div>Ingestion queue surface</div>,
}));
vi.mock("@/components/load-planner-board", () => ({
  LoadPlannerBoard: () => <div>Load board surface</div>,
}));
vi.mock("@/components/transport-resources-panel", () => ({
  TransportResourcesPanel: () => <div>Transport resources surface</div>,
}));
vi.mock("@/components/ai-planning-suggestions", () => ({
  AiPlanningSuggestions: () => <div>AI planning surface</div>,
}));
vi.mock("@/components/documentation-packet-builder", () => ({
  DocumentationPacketBuilder: () => <div>Packet builder surface</div>,
}));
vi.mock("@/components/claims-center-panel", () => ({
  ClaimsCenterPanel: () => <div>Claims center surface</div>,
}));
vi.mock("@/components/feature-unavailable", () => ({
  FeatureUnavailable: ({
    title,
    description,
  }: {
    title: string;
    description: string;
  }) => (
    <div>
      <p>{title}</p>
      <p>{description}</p>
    </div>
  ),
}));
vi.mock("@/components/ai-review-queue", () => ({
  AiReviewQueue: () => <div>AI review queue surface</div>,
}));
vi.mock("@/components/ai-text-intake", () => ({
  AiTextIntake: () => <div>AI text intake surface</div>,
}));
vi.mock("@/components/ai-photo-intake", () => ({
  AiPhotoIntake: () => <div>AI photo intake surface</div>,
}));
vi.mock("@/components/ai-job-monitor", () => ({
  AiJobMonitor: () => <div>AI job monitor surface</div>,
}));
vi.mock("@/components/move-planning-results-panel", () => ({
  MovePlanningResultsPanel: () => <div>Saved move work surface</div>,
}));

import { AiReviewWorkspacePage } from "@/components/move-pages/ai-review-page";
import { MoveConfigurePage } from "@/components/move-pages/configure-page";
import { LoadPlanWorkspacePage } from "@/components/move-pages/load-plan-page";
import { MoveOverviewPage } from "@/components/move-pages/overview-page";
import { PacketsWorkspacePage } from "@/components/move-pages/packets-page";

describe("move workspace task tabs", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/app/moves/move_123");
    featureFlagState.enabled = true;
  });

  it("opens overview on decisions instead of stacking readiness, people, and defaults", () => {
    render(<MoveOverviewPage />);

    expect(screen.getByRole("tab", { name: "Decisions" })).toHaveAttribute(
      "data-state",
      "active"
    );
    expect(screen.getByRole("tab", { name: "Saved work" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Readiness" })).toBeInTheDocument();
    expect(screen.getByText("Questions")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Answer unresolved move questions before they affect packing, estimates, or packets.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Decision questions surface")).toBeInTheDocument();
    expect(
      screen.queryByText("Readiness dashboard surface")
    ).not.toBeInTheDocument();
  });

  it("opens overview readiness when routed to the packing-debt hash", async () => {
    window.history.replaceState(
      null,
      "",
      "/app/moves/move_123#packing-debt"
    );

    render(<MoveOverviewPage />);

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Readiness" })).toHaveAttribute(
        "data-state",
        "active"
      )
    );
    expect(screen.getByText("Readiness dashboard surface")).toBeInTheDocument();
    expect(screen.queryByText("Decision questions surface")).not.toBeInTheDocument();
  });

  it("opens Configure defaults when routed to the planning defaults hash", async () => {
    window.history.replaceState(
      null,
      "",
      "/app/moves/move_123#planning-defaults"
    );

    render(<MoveConfigurePage />);
    expect(screen.getByRole("tab", { name: "People" })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Defaults" })).toHaveAttribute(
        "data-state",
        "active"
      )
    );
    expect(screen.getByText("Planning defaults surface")).toBeInTheDocument();
    expect(screen.queryByText("Decision questions surface")).not.toBeInTheDocument();
  });

  it("opens the move on its configuration surface with the start tab active", () => {
    render(<MoveConfigurePage />);

    expect(
      screen.getByRole("tab", { name: /Start location/ }),
    ).toHaveAttribute("data-state", "active");
    expect(
      screen.getByRole("tab", { name: /End location/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: /Transportation/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Details" })).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: /Participants/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Where the move begins and the rooms or areas being packed there.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("start location config surface")).toBeInTheDocument();
    expect(screen.getByText("Start areas")).toBeInTheDocument();
    expect(
      screen.queryByText("Transport methods surface"),
    ).not.toBeInTheDocument();
  });

  it("opens the end location when routed to the end hash", async () => {
    window.history.replaceState(null, "", "/app/moves/move_123#end");

    render(<MoveConfigurePage />);

    await waitFor(() =>
      expect(
        screen.getByRole("tab", { name: /End location/ }),
      ).toHaveAttribute("data-state", "active"),
    );
    expect(screen.getByText("end location config surface")).toBeInTheDocument();
    expect(screen.getByText("End areas")).toBeInTheDocument();
    expect(
      screen.queryByText("start location config surface"),
    ).not.toBeInTheDocument();
  });

  it("opens transportation when routed to the transport hash", async () => {
    window.history.replaceState(null, "", "/app/moves/move_123#transport");

    render(<MoveConfigurePage />);

    await waitFor(() =>
      expect(
        screen.getByRole("tab", { name: /Transportation/ }),
      ).toHaveAttribute("data-state", "active"),
    );
    expect(screen.getByText("Transport methods surface")).toBeInTheDocument();
    expect(
      screen.queryByText("start location config surface"),
    ).not.toBeInTheDocument();
  });

  it("opens details when routed to the details hash", async () => {
    window.history.replaceState(null, "", "/app/moves/move_123#details");

    render(<MoveConfigurePage />);

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Details" })).toHaveAttribute(
        "data-state",
        "active",
      ),
    );
    expect(screen.getByText("Move details surface")).toBeInTheDocument();
    expect(
      screen.queryByText("start location config surface"),
    ).not.toBeInTheDocument();
  });

  it("opens the participants tab when routed to the household hash", async () => {
    window.history.replaceState(null, "", "/app/moves/move_123#household");

    render(<MoveConfigurePage />);

    await waitFor(() =>
      expect(
        screen.getByRole("tab", { name: /Participants/ }),
      ).toHaveAttribute("data-state", "active"),
    );
    // The unified participants surface is the lone card in this tab now.
    expect(screen.getByText(/what they can do/)).toBeInTheDocument();
    expect(
      screen.queryByText("start location config surface"),
    ).not.toBeInTheDocument();
  });

  it("renders just one planner and forwards legacy planning links to proposals", async () => {
    window.history.replaceState(null,"","/app/moves/move_123/load-plan#ai-planning-suggestions");
    render(<LoadPlanWorkspacePage />);
    expect(screen.getByText("Load board surface")).toBeVisible();
    await waitFor(()=>expect(replace).toHaveBeenCalledWith("/app/moves/move_123/ai-review#ai-planning-suggestions"));
  });

  it("opens load suggestions within AI proposals",async () => {
    window.history.replaceState(null,"","/app/moves/move_123/ai-review#ai-planning-suggestions");
    render(<AiReviewWorkspacePage/>);
    expect(await screen.findByText("AI planning surface")).toBeVisible();
  });

  it("opens packets on the builder and keeps claims separate", () => {
    render(<PacketsWorkspacePage />);

    expect(screen.getByRole("tab", { name: "Builder" })).toHaveAttribute(
      "data-state",
      "active"
    );
    expect(screen.getByRole("tab", { name: "Claims" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "Configure recipient packets, exports, share links, and privacy-scoped views.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Packet builder surface")).toBeInTheDocument();
    expect(screen.queryByText("Claims center surface")).not.toBeInTheDocument();
  });

  it("tells users where to enable documentation packets when rollout disables them", () => {
    featureFlagState.enabled = false;

    render(<PacketsWorkspacePage />);

    expect(screen.getByText("Documentation packets disabled")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Documentation packets aren't enabled for this household yet. They're being rolled out gradually — contact support if you need them now.",
      ),
    ).toBeInTheDocument();
  });

  it("opens packet claims when routed to the claims-center hash", async () => {
    window.history.replaceState(
      null,
      "",
      "/app/moves/move_123/packets#claims-center"
    );

    render(<PacketsWorkspacePage />);

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Claims" })).toHaveAttribute(
        "data-state",
        "active"
      )
    );
    expect(screen.getByText("Claims center surface")).toBeInTheDocument();
    expect(screen.queryByText("Packet builder surface")).not.toBeInTheDocument();
  });

  it("opens packet builder when routed to packet builder subtasks", async () => {
    window.history.replaceState(
      null,
      "",
      "/app/moves/move_123/packets#packet-exports"
    );

    render(<PacketsWorkspacePage />);

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Builder" })).toHaveAttribute(
        "data-state",
        "active"
      )
    );
    expect(screen.getByText("Packet builder surface")).toBeInTheDocument();
    expect(screen.queryByText("Claims center surface")).not.toBeInTheDocument();
  });

  it("opens packet claims when routed to claim subtasks", async () => {
    window.history.replaceState(
      null,
      "",
      "/app/moves/move_123/packets#claim-timeline"
    );

    render(<PacketsWorkspacePage />);

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Claims" })).toHaveAttribute(
        "data-state",
        "active"
      )
    );
    expect(screen.getByText("Claims center surface")).toBeInTheDocument();
    expect(screen.queryByText("Packet builder surface")).not.toBeInTheDocument();
  });

  it("opens AI review on the approval queue before intake and job details", () => {
    render(<AiReviewWorkspacePage />);

    expect(screen.getByRole("tab", { name: "Queue" })).toHaveAttribute(
      "data-state",
      "active"
    );
    expect(screen.getByRole("tab", { name: "Text intake" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Photo intake" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Jobs" })).toBeInTheDocument();
    expect(screen.getByText("AI review queue surface")).toBeInTheDocument();
    expect(screen.queryByText("AI text intake surface")).not.toBeInTheDocument();
  });

  it("opens AI text intake when routed to the text intake hash", async () => {
    window.history.replaceState(
      null,
      "",
      "/app/moves/move_123/ai-review#ai-text-intake"
    );

    render(<AiReviewWorkspacePage />);

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Text intake" })).toHaveAttribute(
        "data-state",
        "active"
      )
    );
    expect(screen.getByText("AI text intake surface")).toBeInTheDocument();
    expect(screen.queryByText("AI review queue surface")).not.toBeInTheDocument();
  });

  it("opens AI photo intake when routed to the photo intake hash", async () => {
    window.history.replaceState(
      null,
      "",
      "/app/moves/move_123/ai-review#ai-photo-intake"
    );

    render(<AiReviewWorkspacePage />);

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Photo intake" })).toHaveAttribute(
        "data-state",
        "active"
      )
    );
    expect(screen.getByText("AI photo intake surface")).toBeInTheDocument();
    expect(screen.queryByText("AI review queue surface")).not.toBeInTheDocument();
  });
});
