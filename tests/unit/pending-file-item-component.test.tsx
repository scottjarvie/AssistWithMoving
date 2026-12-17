import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PendingFileItem } from "@/components/pending-file-list";
import { TASTE_PRESS_HOLD_MS } from "@/components/tasteKit/contract";

function renderFile() {
  const remove = vi.fn();
  const view = render(
    <>
      <button type="button">Outside</button>
      <ul>
        <PendingFileItem name="draft.jpg" index={0} disabled={false} onRemove={remove}>
          <span>draft.jpg</span>
        </PendingFileItem>
      </ul>
    </>,
  );
  const row = screen.getByRole("listitem");
  const pointer = { pointerType: "touch", clientX: 20, clientY: 20, button: 0 };
  const press = () => fireEvent.pointerDown(row, pointer);
  const hold = () => act(async () => { vi.advanceTimersByTime(TASTE_PRESS_HOLD_MS + 1); });
  return { ...view, row, remove, pointer, press, hold };
}

describe("Pending file actions", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("keeps actions open after a 730 ms hold, release and delayed synthetic click", async () => {
    const { row, remove, pointer, press } = renderFile();
    press();
    fireEvent.pointerMove(row, { ...pointer, clientX: 30 });
    await act(async () => { vi.advanceTimersByTime(730); });
    const menu = screen.getByRole("dialog", { name: "File actions for draft.jpg" });
    fireEvent.pointerUp(row, pointer);
    const outside = screen.getByRole("button", { name: "Outside" });
    fireEvent.focusIn(outside);
    expect(fireEvent.click(outside, { detail: 1 })).toBe(false);
    expect(fireEvent.click(screen.getByRole("button", { name: "Actions for draft.jpg" }), { detail: 1 })).toBe(false);
    await act(async () => { vi.advanceTimersByTime(500); });

    expect(menu).toBeVisible();
    expect(remove).not.toHaveBeenCalled();
    expect(fireEvent.contextMenu(row)).toBe(false);
    const removeButton = within(menu).getByRole("button", { name: "Remove" });
    fireEvent.pointerDown(removeButton, pointer);
    fireEvent.pointerUp(removeButton, pointer);
    fireEvent.click(removeButton, { detail: 1 });
    expect(remove).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cancels a hold on drift, scroll, pointer cancel, or unmount", async () => {
    const { row, pointer, press, hold, unmount } = renderFile();
    press();
    fireEvent.pointerMove(row, { ...pointer, clientX: 31 });
    await hold();
    expect(screen.queryByRole("dialog")).toBeNull();

    press();
    fireEvent.scroll(row.parentElement!);
    await hold();
    expect(screen.queryByRole("dialog")).toBeNull();

    press();
    fireEvent.pointerCancel(row, pointer);
    await hold();
    expect(screen.queryByRole("dialog")).toBeNull();

    const timersBeforePress = vi.getTimerCount();
    press();
    expect(vi.getTimerCount()).toBe(timersBeforePress + 1);
    unmount();
    expect(vi.getTimerCount()).toBe(timersBeforePress);
  });
});
