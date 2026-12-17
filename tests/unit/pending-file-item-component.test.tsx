import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PendingFileItem } from "@/components/pending-file-list";

const touch = { pointerType: "touch", pointerId: 1, clientX: 10, clientY: 10, button: 0 };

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
  const corner = screen.getByRole("button", { name: "Remove draft.jpg" });
  vi.spyOn(corner, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 44, 44));
  return { ...view, row, corner, remove };
}

function advance(ms: number) {
  return act(async () => { vi.advanceTimersByTime(ms); });
}

describe("Pending file removal", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it.each(["touch", "pen"])("removes once on a valid %s tap with no menu", async (pointerType) => {
    const { corner, remove } = renderFile();
    const pointer = { ...touch, pointerType };
    fireEvent.pointerDown(corner, pointer);
    await advance(100);
    fireEvent.pointerMove(corner, { ...pointer, clientX: 20 });
    fireEvent.pointerUp(corner, { ...pointer, clientX: 20 });
    fireEvent.click(corner, { detail: 1 });
    expect(remove).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([450, 900])("removes on a %i ms mouse click with a 30 px move inside the corner", async (duration) => {
    const { corner, remove } = renderFile();
    const pointer = { ...touch, pointerType: "mouse" };
    fireEvent.pointerDown(corner, pointer);
    await advance(duration);
    fireEvent.pointerMove(corner, { ...pointer, clientX: 40 });
    fireEvent.pointerUp(corner, { ...pointer, clientX: 40 });
    fireEvent.click(corner, { detail: 1 });
    expect(remove).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(["hold", "slop", "scroll", "cancel", "outside"] as const)(
    "keeps the file after touch %s on the corner",
    async (gesture) => {
      const { row, corner, remove } = renderFile();
      const start = gesture === "outside" ? { ...touch, clientX: 40 } : touch;
      fireEvent.pointerDown(corner, start);
      if (gesture === "hold") await advance(730);
      if (gesture === "slop") fireEvent.pointerMove(corner, { ...touch, clientX: 21 });
      if (gesture === "scroll") fireEvent.scroll(row.parentElement!);
      if (gesture === "cancel") fireEvent.pointerCancel(corner, touch);
      const end = gesture === "outside" ? { ...start, clientX: 45 } : start;
      fireEvent.pointerUp(corner, end);
      fireEvent.click(corner, { detail: 1 });
      expect(remove).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );

  it("keeps the file when a mouse press on the corner ends outside", () => {
    const { row, corner, remove } = renderFile();
    const pointer = { ...touch, pointerType: "mouse" };
    fireEvent.pointerDown(corner, pointer);
    fireEvent.pointerUp(row, { ...pointer, clientX: 45 });
    fireEvent.click(row, { detail: 1 });
    expect(remove).not.toHaveBeenCalled();
  });
});
