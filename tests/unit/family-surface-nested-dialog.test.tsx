import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { SignedInAccountSurface } from "@/components/account-menu";

// `guard.on = false` swaps the nested-dialog guard for no-ops, proving the
// tests below fail without it rather than passing by accident.
const guard = vi.hoisted(() => ({ on: true, phone: false }));
vi.mock("@/lib/nested-dialog-guard", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/nested-dialog-guard")>();
  return {
    hasOpenNestedDialog: (...args: Parameters<typeof real.hasOpenNestedDialog>) => guard.on && real.hasOpenNestedDialog(...args),
    installNestedDialogGuard: (...args: Parameters<typeof real.installNestedDialogGuard>) =>
      guard.on ? real.installNestedDialogGuard(...args) : real.installNestedDialogGuard(() => null, args[1]),
  };
});
vi.mock("next/navigation", () => ({ usePathname: () => "/app/moves" }));
vi.stubGlobal("matchMedia", () => ({ matches: guard.phone, addEventListener() {}, removeEventListener() {} }));

beforeAll(() => {
  // jsdom has no top layer; model showModal/close by the `open` attribute.
  HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

afterEach(() => {
  cleanup();
  guard.on = true;
  guard.phone = false;
});

const identity = { initial: "?", displayName: "A synthetic person", email: "person@example.invalid" };
const menuOpen = () => screen.queryByRole("link", { name: "Settings" }) !== null;

async function openFeedbackFromMenu() {
  render(<SignedInAccountSurface {...identity} isAdmin={false} signOut={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Account menu, AP" }));
  await screen.findByRole("link", { name: "Settings" });
  const trigger = screen.getByRole("button", { name: "Give us feedback" });
  expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
  fireEvent.click(trigger);
  const dialog = document.querySelector<HTMLDialogElement>("dialog.feedback-dialog")!;
  expect(dialog).toHaveAttribute("open");
  const message = screen.getByLabelText("Message") as HTMLTextAreaElement;
  fireEvent.change(message, { target: { value: "A draft that must survive" } });
  message.focus();
  // Let the MutationObserver report the open dialog.
  await act(async () => {});
  return { dialog, message };
}

function dismissalAttempts(message: HTMLTextAreaElement) {
  fireEvent.keyDown(message, { key: "Escape" });
  fireEvent.keyDown(message, { key: "Tab" });
  fireEvent.keyDown(message, { key: "Tab", shiftKey: true });
  fireEvent.scroll(window);
  fireEvent.scroll(document);
  fireEvent.pointerDown(document.body);
  fireEvent.focusIn(document.body);
}

describe.each([
  ["desktop menu", false],
  ["phone menu", true],
])("account %s with the Feedback dialog open", (_surface, phone) => {
  it("stays open and keeps the draft through Escape, Tab, Shift+Tab, scroll, outside pointer and outside focus", async () => {
    guard.phone = phone;
    const { dialog, message } = await openFeedbackFromMenu();
    dismissalAttempts(message);
    // Law 15: a top-right menu opens as a dropdown on phones too, never a sheet.
    expect(document.querySelector(".family-sheet")).toBeNull();
    await act(async () => {});
    expect(menuOpen()).toBe(true);
    expect(dialog).toHaveAttribute("open");
    expect(dialog.isConnected).toBe(true);
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("A draft that must survive");
  });

  it("gives the first Escape to Feedback and the second to the menu", async () => {
    guard.phone = phone;
    const { dialog, message } = await openFeedbackFromMenu();
    // jsdom has no native cancel action. Emulate the browser default only
    // when the key was not consumed by the parent.
    expect(fireEvent.keyDown(message, { key: "Escape" })).toBe(true);
    dialog.close();
    const feedback = screen.getByRole("button", { name: "Give us feedback" });
    feedback.focus();
    expect(menuOpen()).toBe(true);
    fireEvent.keyDown(feedback, { key: "Escape" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Account menu, AP" })).toHaveFocus());
    expect(menuOpen()).toBe(false);
  });

  it("leaves arrow, Home and End keys inside the dialog alone", async () => {
    guard.phone = phone;
    const { message } = await openFeedbackFromMenu();
    for (const key of ["ArrowDown", "ArrowUp", "Home", "End"]) fireEvent.keyDown(message, { key });
    expect(message).toHaveFocus();
  });

  it("dismisses normally again once the dialog has closed", async () => {
    guard.phone = phone;
    const { dialog } = await openFeedbackFromMenu();
    fireEvent.click(dialog.querySelector(".feedback-dialog-heading button")!);
    await act(async () => {});
    expect(dialog).not.toHaveAttribute("open");
    expect(menuOpen()).toBe(true);
    fireEvent.keyDown(screen.getByRole("link", { name: "Settings" }), { key: "Escape" });
    await waitFor(() => expect(menuOpen()).toBe(false));
  });
});

describe("without the nested-dialog guard", () => {
  it("lets Escape dismiss the menu and destroy the open Feedback draft", async () => {
    guard.on = false;
    const { message } = await openFeedbackFromMenu();
    fireEvent.keyDown(message, { key: "Escape" });
    await waitFor(() => expect(menuOpen()).toBe(false));
    expect(document.querySelector("dialog.feedback-dialog")).toBeNull();
  });

  it("lets a page scroll dismiss the desktop menu under the open dialog", async () => {
    guard.on = false;
    await openFeedbackFromMenu();
    fireEvent.scroll(document);
    await waitFor(() => expect(menuOpen()).toBe(false));
  });

  it("lets an outside pointer dismiss the desktop menu under the open dialog", async () => {
    guard.on = false;
    await openFeedbackFromMenu();
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(menuOpen()).toBe(false));
  });
});

describe("without an open nested dialog", () => {
  it("still dismisses the desktop menu on a document scroll, but not on scrolling inside it", async () => {
    render(<SignedInAccountSurface {...identity} isAdmin={false} signOut={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Account menu, AP" }));
    const settings = await screen.findByRole("link", { name: "Settings" });
    fireEvent.scroll(settings.closest(".family-popover")!);
    expect(menuOpen()).toBe(true);
    fireEvent.scroll(document);
    await waitFor(() => expect(menuOpen()).toBe(false));
  });
});
