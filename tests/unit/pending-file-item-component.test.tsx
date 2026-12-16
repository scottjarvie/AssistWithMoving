import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PendingFileItem } from "@/components/pending-file-list";
import { TASTE_PRESS_HOLD_MS } from "@/components/tasteKit/contract";

function renderFile() {
  const remove = vi.fn();
  const view = render(
    <ul>
      <PendingFileItem name="draft.jpg" disabled={false} onRemove={remove}>
        <span>draft.jpg</span>
      </PendingFileItem>
    </ul>,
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

  it("opens actions on a stationary hold and waits for explicit Remove", async () => {
    const { row, remove, pointer, press, hold } = renderFile();
    press();
    fireEvent.pointerMove(row, { ...pointer, clientX: 30 });
    await hold();
    const menu = screen.getByRole("dialog", { name: "File actions for draft.jpg" });
    fireEvent.pointerUp(row, pointer);
    expect(remove).not.toHaveBeenCalled();
    expect(fireEvent.contextMenu(row)).toBe(false);
    fireEvent.click(within(menu).getByRole("button", { name: "Remove" }));
    expect(remove).toHaveBeenCalledOnce();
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
