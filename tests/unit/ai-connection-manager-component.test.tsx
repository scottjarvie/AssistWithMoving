import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiConnectionManager } from "@/components/ai-connection-manager";
const mocks = vi.hoisted(() => ({
  result: undefined as unknown,
  change: vi.fn(),
  isAuthenticated: true,
}));
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: mocks.isAuthenticated }),
  useQuery: (_ref: unknown, args: unknown) => {
    if (args === "skip") return undefined;
    if (!mocks.isAuthenticated)
      throw new Error("The server refused the unauthenticated subscription");
    return mocks.result;
  },
  useMutation: () => mocks.change,
}));
vi.mock("@/components/api-key-manager", () => ({
  ApiKeyManager: () => <div>API key creation</div>,
}));
const base = {
  id: "grant-one",
  isCurrent: true,
  retired: false,
  moveCount: null,
  kind: "oauth",
  label: "My AI",
  version: 4,
  scopes: ["moving.context.read"],
  catalog: ["moving.context.read", "moving.work.write"],
  expiresAt: null,
  pausedAt: null,
  status: "active",
  lastUsedAt: null,
  narrowedBy: "ai",
  narrowedAt: 1794000000000,
};
beforeEach(() => {
  mocks.isAuthenticated = true;
  mocks.change.mockReset().mockResolvedValue({});
  mocks.result = {
    ready: true,
    initialized: true,
    nextCursor: null,
    connections: [{ ...base }],
    history: [
      {
        _id: "history-one",
        connectionId: "grant-one",
        createdAt: 1794000000000,
        actor: "ai",
        message: "Your AI removed saving.",
      },
    ],
  };
});
describe("AI settings after AWL-0015", () => {
  it("waits for a confirmed Convex session on a fresh navigation", () => {
    mocks.isAuthenticated = false;
    const { rerender } = render(<AiConnectionManager />);
    expect(
      screen.getByText(/Checking earlier connection limits/),
    ).toBeVisible();
    expect(mocks.change).not.toHaveBeenCalled();

    mocks.isAuthenticated = true;
    rerender(<AiConnectionManager />);
    expect(screen.getByRole("button", { name: /My AI/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });
  it("shows the exact opening and an honest fresh-account state without enable controls", () => {
    mocks.result = {
      ready: true,
      initialized: true,
      nextCursor: null,
      connections: [],
      history: [],
    };
    render(<AiConnectionManager />);
    expect(
      screen.getByText(
        "Your AI has full access. You can limit it here or by asking it.",
      ),
    ).toBeVisible();
    expect(screen.getByText(/No AI has connected yet/)).toBeVisible();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /approve|enable/i }),
    ).not.toBeInTheDocument();
  });
  it("keeps one connection open and filters long pages by name", async () => {
    mocks.result = {
      ready: true,
      initialized: true,
      connections: Array.from({ length: 9 }, (_, index) => ({
        ...base,
        id: String(index),
        label: "Assistant " + index,
      })),
    };
    render(<AiConnectionManager />);
    expect(screen.queryByRole("checkbox")).toBeNull();
    const first = screen.getByRole("button", { name: /Assistant 0/ });
    await userEvent.click(first);
    await userEvent.click(screen.getByRole("button", { name: /Assistant 1/ }));
    expect(first).toHaveAttribute("aria-expanded", "false");
    expect(screen.getAllByRole("button", { name: "Pause" })).toHaveLength(1);
    await userEvent.type(screen.getByRole("searchbox"), "8");
    expect(screen.getByText("Assistant 8")).toBeVisible();
    expect(screen.queryByText("Assistant 0")).toBeNull();
  });
  it("shows powers, no end date, last use, AI narrowing and attributed history", async () => {
    render(<AiConnectionManager />);
    await userEvent.click(screen.getByRole("button", { name: /My AI/ }));
    await userEvent.click(screen.getByText("Limit what it can do"));
    expect(screen.getByText("No end date")).toBeVisible();
    expect(screen.getByText("Last used: Never")).toBeVisible();
    expect(screen.getByText(/Narrowed by your AI/)).toBeVisible();
    await userEvent.click(screen.getByText("Connection history"));
    expect(
      await screen.findByText(/by your AI: Your AI removed saving/),
    ).toBeVisible();
    expect(
      screen.getByRole("checkbox", { name: "Read move context" }),
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Save move work" }),
    ).not.toBeChecked();
  });
  it.each(["Pause", "Revoke", "Restore full powers"])(
    "sends a versioned owner change for %s",
    async (label) => {
      render(<AiConnectionManager />);
      await userEvent.click(screen.getByRole("button", { name: /My AI/ }));
      if (label === "Restore full powers")
        await userEvent.click(screen.getByText("Limit what it can do"));
      await userEvent.click(screen.getByRole("button", { name: label }));
      expect(mocks.change).toHaveBeenCalledWith(
        expect.objectContaining({
          connectionId: "grant-one",
          expectedVersion: 4,
          opId: expect.any(String),
          action:
            label === "Pause"
              ? "pause"
              : label === "Revoke"
                ? "revoke"
                : "full",
        }),
      );
    },
  );
  it("offers Resume on a paused connection", async () => {
    mocks.result = {
      ready: true,
      initialized: true,
      nextCursor: null,
      connections: [{ ...base, pausedAt: 1794000000000 }],
      history: [],
    };
    render(<AiConnectionManager />);
    await userEvent.click(screen.getByRole("button", { name: /My AI/ }));
    await userEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(mocks.change).toHaveBeenCalledWith(
      expect.objectContaining({ action: "resume" }),
    );
  });
  it("restores a revoked connection without requesting new powers", async () => {
    mocks.result = {
      ready: true,
      initialized: true,
      nextCursor: null,
      connections: [{ ...base, status: "revoked" }],
      history: [],
    };
    render(<AiConnectionManager />);
    await userEvent.click(screen.getByRole("button", { name: /My AI/ }));
    await userEvent.click(
      screen.getByRole("button", { name: "Restore previous access" }),
    );
    expect(mocks.change).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "restore",
        scopes: undefined,
        expiresAt: undefined,
      }),
    );
  });
  it("manages the calling API key through the same controls", async () => {
    mocks.result = {
      ready: true,
      initialized: true,
      nextCursor: null,
      connections: [{ ...base, id: "key-one", kind: "key" }],
      history: [],
    };
    render(<AiConnectionManager />);
    await userEvent.click(screen.getByRole("button", { name: /My AI/ }));
    await userEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(mocks.change).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: "key-one" }),
    );
  });
  it("removes a power directly and reports stale-edit errors", async () => {
    mocks.change.mockRejectedValue(
      new Error("This connection changed. Reload Settings."),
    );
    render(<AiConnectionManager />);
    await userEvent.click(screen.getByRole("button", { name: /My AI/ }));
    await userEvent.click(screen.getByText("Limit what it can do"));
    await userEvent.click(
      within(screen.getByRole("group", { name: "What it can do" })).getByRole(
        "checkbox",
        { name: "Read move context" },
      ),
    );
    expect(mocks.change).toHaveBeenCalledWith(
      expect.objectContaining({ action: "limits", scopes: [] }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This connection changed",
    );
  });
});
