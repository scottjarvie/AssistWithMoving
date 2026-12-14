import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";

const apiMock = vi.hoisted(() => ({
  usageLimits: { forHousehold: "storage" },
  connectionSettings: { list: "ai" },
  accountPrivacy: { status: "privacy" },
  featureFlags: {
    effective: "featureFlags.effective",
  },
  users: {
    current: "users.current",
  },
  households: {
    listMine: "households.listMine",
  },
}));

vi.mock("../../convex/_generated/api", () => ({
  api: apiMock,
}));

vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true }),
}));

vi.mock("convex/react", () => ({
  useQuery: (query: string) => {
    switch (query) {
      case apiMock.featureFlags.effective:
        return [
          {
            key: "billingGates",
            enabled: true,
            environment: "development",
          },
        ];
      case apiMock.users.current:
        return {
          email: "scott@example.com",
          name: "Scott",
          appRole: "member",
          status: "active",
        };
      case apiMock.households.listMine:
        return [
          {
            household: {
              _id: "household_123" as Id<"households">,
              name: "Jarvie household",
            },
            role: "owner",
          },
        ];
      case "storage":
        return { line: "1 MB used" };
      case "ai":
        return { connections: [{ label: "Claude", status: "active" }] };
      case "privacy":
        return { exports: [] };
      default:
        return undefined;
    }
  },
}));

vi.mock("@/components/household-member-manager", () => ({
  HouseholdMemberManager: () => <div>Household members surface</div>,
}));

vi.mock("@/components/api-key-manager", () => ({
  ApiKeyManager: () => <div>AI access surface</div>,
}));

vi.mock("@/components/account-privacy-controls", () => ({
  AccountPrivacyControls: () => <div>Privacy controls surface</div>,
}));

vi.mock("@/components/billing-readiness-panel", () => ({
  BillingReadinessPanel: () => <div>Billing readiness surface</div>,
}));

import { SettingsFeatureSections } from "@/components/settings-feature-sections";

describe("SettingsFeatureSections", () => {
  it("opens on five current values and keeps the controls separate from admin reports", async () => {
    const user = userEvent.setup();
    render(<SettingsFeatureSections />);
    expect(screen.getAllByRole("button")).toHaveLength(5);
    expect(
      screen.queryByText(/billing|security posture/i),
    ).not.toBeInTheDocument();
    for (const [name, content] of [
      [/You Scott/, "scott@example.com"],
      [/People Jarvie household/, "Household members surface"],
      [/Your AI Claude/, "AI access surface"],
      [/Storage 1 MB used/, "Jarvie household"],
      [/Privacy No exports requested/, "Privacy controls surface"],
    ] as const) {
      await user.click(screen.getByRole("button", { name }));
      expect(screen.getAllByText(content).length).toBeGreaterThan(0);
      expect(screen.getAllByRole("button", { expanded: true })).toHaveLength(1);
    }
  });
});
