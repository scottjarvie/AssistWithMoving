import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState, type ReactNode } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { stopQueueWatchThenSignOut } from "@/components/account-menu";
import { moveDayCacheKey } from "@/lib/move-day";

const auth = vi.hoisted(() => ({ userId: undefined as string | null | undefined }));
const clients = vi.hoisted(() => ({ close: vi.fn(), render: vi.fn() }));

vi.mock("@clerk/nextjs", () => ({
  useAuth: () => auth,
}));

vi.mock("@/components/identity-bootstrapper", () => ({
  IdentityBootstrapper: () => null,
}));

vi.mock("convex/react", () => ({
  ConvexReactClient: class {
    close = vi.fn(async () => clients.close(this));
  },
}));

vi.mock("convex/react-clerk", () => ({
  ConvexProviderWithClerk: ({ client, children }: { client: unknown; children: ReactNode }) => {
    clients.render(client);
    return children;
  },
}));

let ConvexClientProvider: typeof import("@/components/convex-client-provider").ConvexClientProvider;
const userACacheKey = moveDayCacheKey("user_a", "move_a");
const userBCacheKey = moveDayCacheKey("user_b", "move_b");
const legacyCacheKey = "assistwithmoving:move-day:move_a:v1";
const scrollKey = "scroll-restore:/app/moves/move_a/move-day:";
const anotherScrollKey = "scroll-restore:/app/movable-units:move_a";

function seedBrowserStorage() {
  window.localStorage.setItem(userACacheKey, "synthetic checklist A");
  window.localStorage.setItem(userBCacheKey, "synthetic checklist B");
  window.localStorage.setItem(legacyCacheKey, "synthetic legacy checklist");
  window.localStorage.setItem("moving-theme", "dark");
  window.sessionStorage.setItem(scrollKey, "240");
  window.sessionStorage.setItem(anotherScrollKey, "360");
  window.sessionStorage.setItem("unrelated-setting", "on");
}

function expectClearedBrowserStorage() {
  expect(Object.keys(window.localStorage)).toEqual(["moving-theme"]);
  expect(Object.keys(window.sessionStorage)).toEqual(["unrelated-setting"]);
}

function Child({ onMount }: { onMount: () => void }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    onMount();
  }, [onMount]);
  return <button onClick={() => setCount(count + 1)}>Count {count}</button>;
}

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://synthetic.convex.cloud");
  vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_synthetic");
  ({ ConvexClientProvider } = await import("@/components/convex-client-provider"));
});

afterAll(() => vi.unstubAllEnvs());

beforeEach(() => {
  auth.userId = undefined;
  clients.close.mockClear();
  clients.render.mockClear();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("Moving account client state", () => {
  it("clears Move Day and scroll state before calling Clerk sign-out, even if the watch stop fails", async () => {
    seedBrowserStorage();
    const signOut = vi.fn(async () => expectClearedBrowserStorage());
    let cachedAtStop: string | null = null;
    const stopWatch = vi.fn(async () => {
      cachedAtStop = window.localStorage.getItem(userACacheKey);
      throw new Error("offline");
    });

    await stopQueueWatchThenSignOut(stopWatch, signOut);

    expect(stopWatch).toHaveBeenCalledOnce();
    expect(cachedAtStop).toBe("synthetic checklist A");
    expect(signOut).toHaveBeenCalledOnce();
  });

  it("preserves the returning account cache on Clerk load and resets children and the client on account switch", async () => {
    seedBrowserStorage();
    const onMount = vi.fn(() => window.sessionStorage.getItem(scrollKey));
    const tree = () => (
      <ConvexClientProvider>
        <Child onMount={onMount} />
      </ConvexClientProvider>
    );
    const { rerender } = render(tree());
    auth.userId = "user_a";
    rerender(tree());
    const userAClient = clients.render.mock.lastCall?.[0];
    expect(userAClient).toBeDefined();
    expect(window.localStorage.getItem(userACacheKey)).toBe("synthetic checklist A");
    expect(onMount).toHaveLastReturnedWith("240");

    fireEvent.click(screen.getByRole("button", { name: "Count 0" }));
    rerender(tree());
    expect(screen.getByRole("button", { name: "Count 1" })).toBeInTheDocument();
    expect(clients.render).toHaveBeenLastCalledWith(userAClient);

    auth.userId = "user_b";
    rerender(tree());

    expect(screen.getByRole("button", { name: "Count 0" })).toBeInTheDocument();
    expect(clients.render.mock.lastCall?.[0]).not.toBe(userAClient);
    expect(onMount).toHaveLastReturnedWith(null);
    expectClearedBrowserStorage();
    await waitFor(() => expect(clients.close).toHaveBeenCalledWith(userAClient));
  });

  it("clears the outgoing account state when Clerk resolves sign-out after loading", () => {
    auth.userId = "user_a";
    seedBrowserStorage();
    const tree = () => <ConvexClientProvider><span>Workspace</span></ConvexClientProvider>;
    const { rerender } = render(tree());

    auth.userId = undefined;
    rerender(tree());
    expect(window.localStorage.getItem(userACacheKey)).toBe("synthetic checklist A");

    auth.userId = null;
    rerender(tree());
    expectClearedBrowserStorage();
  });
});
