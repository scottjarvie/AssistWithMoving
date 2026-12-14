import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SignedInAccountSurface } from "@/components/account-menu";
import { APPEARANCE_STORAGE_KEY } from "@/lib/appearance";
import { clearMovingAccountClientState } from "@/lib/moving-account-client-state";
const path = vi.hoisted(() => ({ current: "/app/moves" }));
vi.mock("next/navigation", () => ({ usePathname: () => path.current }));
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
afterEach(() => { cleanup(); path.current = "/app/moves"; });
const identity = {initial:"A", displayName:"A synthetic person", email:"person@example.invalid"};
describe("Moving account standard — 2026-11-12", () => {
  it("preserves destinations, first-link focus and backend role visibility", async () => {
    render(<SignedInAccountSurface {...identity} isAdmin={false} signOut={vi.fn()}/>);
    const trigger = screen.getByRole("button", {name:"Account menu, AP"});
    fireEvent.keyDown(trigger, {key:"ArrowDown"});
    expect(await screen.findByRole("link", {name:"Connect your chosen AI"})).toHaveAttribute("href", "/settings/ai");
    expect(trigger.querySelector("[aria-hidden=true]")).toHaveTextContent("AP");
    expect(screen.getByRole("link", {name:"Open workspace"})).toHaveAttribute("href", "/app");
    expect(screen.getByRole("link", {name:"Settings"})).toHaveAttribute("href", "/settings");
    expect(screen.queryByRole("link", {name:"Admin"})).toBeNull();
    expect(screen.getByText("A synthetic person")).toBeInTheDocument();
    expect(screen.queryByText("Signed in as")).toBeNull();
    expect(screen.getByRole("button", {name:"Give us feedback"})).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("link", {name:"Connect your chosen AI"})).toHaveFocus());
    fireEvent.keyDown(document.activeElement!, {key:"End"});
    expect(screen.getByRole("button", {name:"Sign out"})).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, {key:"Home"});
    expect(screen.getByRole("link", {name:"Connect your chosen AI"})).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, {key:"Escape"});
    await waitFor(() => expect(trigger).toHaveFocus());
  });
  it.each([["Z", "Account menu, Z"], ["7", "Account menu, 7"], ["?", "Account menu"]])(
    "names an avatar with a single fallback initial (%s)", (initial, name) => {
      render(<SignedInAccountSurface initial={initial} isAdmin={false} signOut={vi.fn()} />);
      expect(screen.getByRole("button", { name })).toHaveTextContent(initial);
    },
  );

  it.each([["/ai", "page"], ["/ai/ideas", "location"], ["/ai-tools", null]])(
    "opens the site section only for a matching route segment on %s", async (route, current) => {
      path.current = route;
      render(<SignedInAccountSurface {...identity} isAdmin={false} signOut={vi.fn()} />);
      fireEvent.click(screen.getByRole("button", { name: "Account menu, AP" }));
      const group = await screen.findByRole("button", { name: "Site links" });
      expect(group).toHaveAttribute("aria-expanded", String(Boolean(current)));
      if (current) {
        expect(screen.getByRole("link", { name: "AI setup guide" })).toHaveAttribute("aria-current", current);
      } else {
        expect(screen.queryByRole("link", { name: "AI setup guide" })).toBeNull();
      }
    },
  );

  it.each([true, false])("walks every visible row and gates Admin on verification (%s)", async allowed => {
    const verifyAdmin = vi.fn(async () => allowed);
    render(<SignedInAccountSurface {...identity} isAdmin verifyAdmin={verifyAdmin} signOut={vi.fn()} />);
    expect(verifyAdmin).not.toHaveBeenCalled();
    const trigger = screen.getByRole("button", { name: "Account menu, AP" });
    fireEvent.keyDown(trigger, { key: "ArrowUp" });
    const group = await screen.findByRole("button", { name: "Site links" });
    expect(verifyAdmin).toHaveBeenCalledOnce();
    expect(Boolean(screen.queryByRole("link", { name: "Admin" }))).toBe(allowed);
    const key = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    group.focus();
    key("ArrowDown");
    expect(document.activeElement).toHaveTextContent(allowed ? "Admin" : "Sign out");
    fireEvent.click(group);
    expect(screen.getByRole("link", { name: "AI setup guide" })).toHaveAttribute("href", "/ai");
    const expected = [
      "/settings/ai", "/app", "/settings", "/features", "/ai", "/about", "/faq", "/api",
      "/mcp/guide", "/pcs-moving", "/claims-inventory", "/privacy", "/updates",
      ...(allowed ? ["/admin"] : []),
    ];
    expect(screen.getAllByRole("link").map(link => link.getAttribute("href"))).toEqual(expected);
    const links = screen.getAllByRole("link");
    const rows = [
      ...links.slice(0, 3), screen.getByRole("button", { name: "Give us feedback" }),
      screen.getByRole("radio", { name: "Auto (match device)" }), group, ...links.slice(3),
      screen.getByRole("button", { name: "Sign out" }),
    ];
    key("Home");
    for (const row of rows) {
      expect(row).toHaveFocus();
      key("ArrowDown");
    }
    expect(links[0]).toHaveFocus();
    key("ArrowUp");
    expect(rows.at(-1)).toHaveFocus();
    key("Escape");
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("keeps light, dark and auto in one row, remembers the choice and clears it at sign-out", async () => {
    render(<SignedInAccountSurface {...identity} isAdmin={false} signOut={vi.fn()}/>);
    fireEvent.click(screen.getByRole("button", {name:"Account menu, AP"}));
    const row = await screen.findByRole("radiogroup", {name:"Appearance"});
    expect(row.querySelectorAll("[role=radio]")).toHaveLength(3);
    expect(row.querySelector("[aria-checked=true]")).toBe(row.querySelectorAll("[role=radio]")[2]);
    fireEvent.click(screen.getByRole("radio", {name:"Dark"}));
    expect(document.documentElement).toHaveClass("dark");
    expect(screen.getByRole("radio", {name:"Dark"})).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe("dark|");
    act(() => clearMovingAccountClientState());
    expect(document.documentElement).not.toHaveClass("dark");
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBeNull();
  });
  it("locks duplicate sign-out and keeps failures retryable", async () => {
    let reject!: (error: Error) => void;
    const signOut = vi.fn(() => new Promise((_, fail) => {reject = fail;}));
    render(<SignedInAccountSurface {...identity} isAdmin signOut={signOut}/>);
    fireEvent.click(screen.getByRole("button", {name:"Account menu, AP"}));
    expect(await screen.findByRole("link", {name:"Admin"})).toHaveAttribute("href", "/admin");
    const exit = screen.getByRole("button", {name:"Sign out"});
    fireEvent.click(exit); fireEvent.click(exit);
    expect(signOut).toHaveBeenCalledTimes(1);
    reject(new Error("synthetic"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not sign out");
    fireEvent.click(screen.getByRole("button", {name:"Retry"}));
    expect(signOut).toHaveBeenCalledTimes(2);
  });
});
