import { readFileSync } from "node:fs";
import path from "node:path";
import { useRef } from "react";
import { createPortal } from "react-dom";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

import { ChipStrip } from "@/components/chip-strip";
import {
  revealDelta,
  setInputModalityForTest,
  useKeyboardReveal,
} from "@/components/keyboard-reveal";
import { AddressLine, McpAddress } from "@/components/mcp-address";
import { RecordRow, pressTogglesPeek } from "@/components/record-row";

const root = path.resolve(__dirname, "../..");
const css = (file: string) =>
  readFileSync(path.join(root, "src/components", file), "utf8");
function rule(source: string, selector: string) {
  const start = source.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  return source.slice(start, source.indexOf("}", start));
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function Row(props: Partial<React.ComponentProps<typeof RecordRow>> = {}) {
  return (
    <div role="list">
      <RecordRow
        title="Kitchen box with a very long name that will not fit on one phone line"
        icon={<span>icon</span>}
        primary="12 items"
        secondary={["B-12", "Kitchen", null, "packed"]}
        fields={[{ label: "Room", value: "Kitchen → Garage" }]}
        provenance={<p>Saved by your AI · 2 Dec</p>}
        {...props}
      />
    </div>
  );
}

describe("Recipe 02 · compact two-line record row", () => {
  it("is a 56px two-line row: icon, clamped title, non-shrinking primary, balanced meta", () => {
    const row = rule(css("record-row.css"), ".record-row-head");
    expect(row).toContain("min-height: 3.5rem");
    const title = rule(css("record-row.css"), ".record-row-title");
    expect(title).toContain("white-space: nowrap");
    expect(title).toContain("text-overflow: ellipsis");
    expect(title).toContain("font-weight: 600");
    // Audit R1 #3: the primary figure keeps its whole width — no cap, no ellipsis.
    const primary = rule(css("record-row.css"), ".record-row-primary");
    expect(primary).toContain("flex-shrink: 0");
    expect(primary).toContain("white-space: nowrap");
    expect(primary).not.toMatch(/max-width|text-overflow|overflow:/);
    // Audit R1 #4: the title hugs its words, so the gap is row background.
    expect(title).toContain("flex: 0 1 auto");
    expect(title).toContain("min-width: 24px");
    expect(title).toContain("max-width: 100%");
    expect(title).toContain("display: block");
    expect(rule(css("record-row.css"), ".record-row-title--action")).toContain(
      "min-height: 24px",
    );
    expect(primary).toContain("margin-inline-start: auto");
    const fact = rule(css("record-row.css"), ".record-row-fact");
    expect(fact).toContain("min-width: 0");
    expect(fact).toContain("flex: 0 1 auto");
    // A measured 8px gap, then controls that are at least 24px targets.
    expect(rule(css("record-row.css"), ".record-row-controls")).toContain(
      "margin-inline-start: 0.5rem",
    );
    for (const control of [".record-row-select", ".record-row-chevron"]) {
      const block = rule(css("record-row.css"), control);
      for (const size of block.matchAll(/(?:width|height): ([\d.]+)rem/g)) {
        expect(Number(size[1]) * 16, control).toBeGreaterThanOrEqual(24);
      }
    }

    render(<Row />);
    const item = screen.getByRole("listitem");
    expect(within(item).getByText("12 items")).toHaveClass("record-row-primary");
    // Empty facts are dropped; the rest share line 2.
    expect(item.querySelectorAll(".record-row-fact")).toHaveLength(3);
    expect(within(item).getByRole("button", { name: "Peek" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("opens a read-only Peek from the chevron or the row background, with everything untruncated", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<Row open={{ onOpen }} />);
    const item = screen.getByRole("listitem");
    const chevron = within(item).getByRole("button", { name: "Peek" });

    await user.click(chevron);
    expect(chevron).toHaveAttribute("aria-expanded", "true");
    const peek = screen.getByRole("region", { name: /— peek$/ });
    expect(chevron).toHaveAttribute("aria-controls", peek.id);
    expect(within(peek).getByText(/very long name that will not fit/)).toBeInTheDocument();
    expect(within(peek).getByText("Room")).toBeInTheDocument();
    expect(within(peek).getByText("Kitchen → Garage")).toBeInTheDocument();
    expect(within(peek).getByText("Saved by your AI · 2 Dec")).toBeInTheDocument();
    await user.click(within(peek).getByRole("button", { name: "Open full page" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    // Pressing inside Peek reads it; it does not close it.
    await user.click(within(peek).getByText("Kitchen → Garage"));
    expect(chevron).toHaveAttribute("aria-expanded", "true");

    await user.click(chevron);
    expect(chevron).toHaveAttribute("aria-expanded", "false");

    // The row's background toggles Peek too.
    await user.click(within(item).getByText("Kitchen"));
    expect(chevron).toHaveAttribute("aria-expanded", "true");
    await user.click(within(item).getByText("12 items"));
    expect(chevron).toHaveAttribute("aria-expanded", "false");
  });

  it("links to the full page by href, and the title opens the record without Peek", async () => {
    const user = userEvent.setup();
    render(<Row title="Garage" open={{ href: "/app/items/move_1" }} />);
    const title = screen.getByRole("link", { name: "Open Garage" });
    expect(title).toHaveAttribute("href", "/app/items/move_1");
    title.addEventListener("click", (event) => event.preventDefault());
    await user.click(title);
    expect(screen.getByRole("button", { name: "Peek" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await user.click(screen.getByRole("button", { name: "Peek" }));
    expect(screen.getByRole("link", { name: "Open full page" })).toHaveAttribute(
      "href",
      "/app/items/move_1",
    );
  });

  it("never toggles Peek from links, buttons, tick boxes, labels, menus, [data-no-peek] or portaled panels", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onSelect = vi.fn();
    function Portaled() {
      return createPortal(<div>Popover panel</div>, document.body);
    }
    render(
      <Row
        open={{ onOpen }}
        select={{ checked: false, onChange: onSelect }}
        secondary={[
          <a key="a" href="#source">
            Source link
          </a>,
          <span key="n" data-no-peek="">
            Quiet zone
          </span>,
          <span key="m" role="menu">
            Menu
          </span>,
        ]}
        trailing={
          <>
            <button type="button">Stamp</button>
            <Portaled />
          </>
        }
      />,
    );
    const chevron = screen.getByRole("button", { name: "Peek" });
    const closed = () => expect(chevron).toHaveAttribute("aria-expanded", "false");

    await user.click(screen.getByRole("button", { name: /^Open Kitchen box/ }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    closed();
    await user.click(screen.getByRole("checkbox"));
    expect(onSelect).toHaveBeenCalledWith(true);
    closed();
    await user.click(screen.getByLabelText(/^Select Kitchen box/));
    closed();
    screen.getByText("Source link").addEventListener("click", (e) => e.preventDefault());
    await user.click(screen.getByText("Source link"));
    closed();
    await user.click(screen.getByText("Quiet zone"));
    closed();
    await user.click(screen.getByText("Menu"));
    closed();
    await user.click(screen.getByRole("button", { name: "Stamp" }));
    closed();
    // React bubbles the portaled panel's press through the row; it is ignored.
    await user.click(screen.getByText("Popover panel"));
    closed();

    const item = screen.getByRole("listitem");
    expect(pressTogglesPeek(screen.getByText("Popover panel"), item)).toBe(false);
    expect(pressTogglesPeek(item.querySelector(".record-row-meta"), item)).toBe(true);
  });

  it("closes on Escape, returns focus to the chevron and lets nearer layers go first", async () => {
    const user = userEvent.setup();
    render(
      <Row
        peek={
          <>
            <textarea aria-label="Note" />
            <details open>
              <summary>More</summary>
              <a href="#inner">Inner link</a>
            </details>
          </>
        }
      />,
    );
    const chevron = screen.getByRole("button", { name: "Peek" });
    await user.click(chevron);

    // Typing in a field keeps Peek open.
    await user.click(screen.getByLabelText("Note"));
    await user.keyboard("{Escape}");
    expect(chevron).toHaveAttribute("aria-expanded", "true");

    // An open disclosure inside Peek closes first, focus to its summary.
    const details = screen.getByText("More").closest("details")!;
    screen.getByRole("link", { name: "Inner link" }).focus();
    await user.keyboard("{Escape}");
    expect(details.open).toBe(false);
    expect(screen.getByText("More")).toHaveFocus();
    expect(chevron).toHaveAttribute("aria-expanded", "true");

    // An open dialog elsewhere owns Escape.
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.appendChild(dialog);
    await user.keyboard("{Escape}");
    expect(chevron).toHaveAttribute("aria-expanded", "true");
    dialog.remove();

    // A handler that already consumed Escape wins too.
    const consume = (event: KeyboardEvent) => event.preventDefault();
    document.addEventListener("keydown", consume, true);
    await user.keyboard("{Escape}");
    expect(chevron).toHaveAttribute("aria-expanded", "true");
    document.removeEventListener("keydown", consume, true);

    await user.keyboard("{Escape}");
    expect(chevron).toHaveAttribute("aria-expanded", "false");
    expect(chevron).toHaveFocus();
  });

  it("opens Peek, not the record, from the gap between a short title and the primary figure", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<Row title="Li" open={{ onOpen }} />);
    const line = screen.getByRole("button", { name: "Open Li" }).parentElement!;
    expect(line).toHaveClass("record-row-line");
    await user.click(line);
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Peek" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("closes the Peek you last touched on Escape, then the next one (audit R1 #6)", async () => {
    const user = userEvent.setup();
    render(
      <div role="list">
        <RecordRow title="First" peek={<p>First body</p>} />
        <RecordRow title="Second" peek={<p>Second body</p>} />
      </div>,
    );
    const [first, second] = screen.getAllByRole("button", { name: "Peek" });
    await user.click(first);
    await user.click(second);
    // Read the first Peek: a press on its static text.
    await user.click(screen.getByText("First body"));
    await user.keyboard("{Escape}");
    expect(first).toHaveAttribute("aria-expanded", "false");
    expect(first).toHaveFocus();
    expect(second).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Escape}");
    expect(second).toHaveAttribute("aria-expanded", "false");
    expect(second).toHaveFocus();
    // Nothing left open: Escape is a no-op.
    await user.keyboard("{Escape}");
    expect(second).toHaveFocus();
  });

  it("leaves other rows alone on Escape", async () => {
    const user = userEvent.setup();
    render(
      <div role="list">
        <RecordRow title="First" />
        <RecordRow title="Second" />
      </div>,
    );
    const [first, second] = screen.getAllByRole("button", { name: "Peek" });
    await user.click(first);
    await user.click(second);
    second.focus();
    await user.keyboard("{Escape}");
    expect(second).toHaveAttribute("aria-expanded", "false");
    expect(first).toHaveAttribute("aria-expanded", "true");
  });
});

function Strip({ onScroll }: { onScroll?: (left: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useKeyboardReveal(ref);
  return (
    <div ref={ref} data-testid="strip" onScroll={() => onScroll?.(ref.current!.scrollLeft)}>
      <button type="button">First</button>
      <button type="button">Far chip</button>
    </div>
  );
}

function layOut(strip: HTMLElement, chip: HTMLElement) {
  // A 200px strip; the chip sits at 260–340px of its content.
  strip.getBoundingClientRect = () =>
    ({ left: 0, right: 200, width: 200 }) as DOMRect;
  chip.getBoundingClientRect = () =>
    ({
      left: 260 - strip.scrollLeft,
      right: 340 - strip.scrollLeft,
      width: 80,
    }) as DOMRect;
}

describe("filter and saved-view strips", () => {
  it("measures the shortest scroll that shows a chip whole with ring clearance", () => {
    expect(revealDelta({ left: 0, right: 200 }, { left: 30, right: 110 })).toBe(0);
    expect(revealDelta({ left: 0, right: 200 }, { left: 20, right: 100 })).toBe(-4);
    // 120px of room → 24px clearance on the far side.
    expect(revealDelta({ left: 0, right: 200 }, { left: 260, right: 340 })).toBe(164);
    expect(revealDelta({ left: 0, right: 200 }, { left: -50, right: 30 })).toBe(-74);
    // Clearance shrinks to an even share of the room (10px each side here).
    expect(revealDelta({ left: 0, right: 200 }, { left: 150, right: 330 })).toBe(140);
    // A chip as wide as the strip keeps its start 4px in.
    expect(revealDelta({ left: 0, right: 200 }, { left: 90, right: 290 })).toBe(86);
  });

  it("reveals a chip for keyboard focus only; a pointer press scrolls 0px", () => {
    render(<Strip />);
    const strip = screen.getByTestId("strip");
    const chip = screen.getByRole("button", { name: "Far chip" });
    layOut(strip, chip);

    setInputModalityForTest("pointer");
    fireEvent.pointerDown(chip);
    act(() => chip.focus());
    expect(strip.scrollLeft).toBe(0);

    chip.blur();
    setInputModalityForTest("keyboard");
    act(() => chip.focus());
    expect(strip.scrollLeft).toBe(164);
    // The chip and its ring now sit inside the strip.
    const box = chip.getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(4);
    expect(box.right).toBeLessThanOrEqual(200 - 4);
  });

  it("undoes a browser focus scroll after a pointer press", () => {
    render(<Strip />);
    const strip = screen.getByTestId("strip");
    const chip = screen.getByRole("button", { name: "Far chip" });
    setInputModalityForTest("pointer");
    fireEvent.pointerDown(chip);
    strip.scrollLeft = 90; // what a browser might do to show the pressed chip
    act(() => chip.focus());
    expect(strip.scrollLeft).toBe(0);
  });

  it("stays inside the page and wraps Clear all, with its active count, beneath the chips", async () => {
    const strip = rule(css("record-row.css"), ".chip-strip");
    expect(strip).toContain("flex-wrap: wrap");
    expect(strip).toContain("min-width: 0");
    expect(strip).toContain("max-width: 100%");
    const rail = rule(css("record-row.css"), ".chip-strip-rail");
    expect(rail).toContain("min-width: 0");
    expect(rail).toContain("max-width: 100%");
    expect(rail).toContain("overflow-x: auto");
    expect(rule(css("record-row.css"), ".chip-strip-clear")).toContain("flex: 0 0 auto");

    const user = userEvent.setup();
    const onClear = vi.fn();
    const { rerender } = render(
      <ChipStrip label="Unit filters" clear={{ count: 2, onClear }}>
        <button type="button">Boxes</button>
      </ChipStrip>,
    );
    expect(screen.getByRole("group", { name: "Unit filters" })).toBeInTheDocument();
    const clear = screen.getByRole("button", { name: "Clear all 2 active" });
    await user.click(clear);
    expect(onClear).toHaveBeenCalledTimes(1);
    rerender(
      <ChipStrip label="Unit filters" clear={{ count: 0, onClear }}>
        <button type="button">Boxes</button>
      </ChipStrip>,
    );
    expect(screen.queryByRole("button", { name: /Clear all/ })).toBeNull();
  });
});

describe("one-line /mcp address", () => {
  // Audit R1 #1: every listed door fits one line at 320px and 390px.
  it("fits every listed address to its own box by its character count", () => {
    const sheet = css("mcp-address.css");
    const text = rule(sheet, ".mcp-address-text");
    expect(text).toContain("white-space: nowrap");
    expect(text).toMatch(/calc\(94cqi \/ \(var\(--address-chars, 30\) \* 0\.6\)\)/);
    const line = rule(sheet, ".mcp-address-line");
    expect(line).toContain("container-type: inline-size");
    expect(line).toContain("flex: 1 1 100%");
    expect(line).toContain("min-width: 0");

    const doors = [
      "https://movingmanifest.com/mcp",
      "https://movingmanifest.com/mcp/connect",
      "https://movingmanifest.com/api/mcp",
      "assistwithmoving-mcp",
    ];
    for (const door of doors) {
      const { unmount } = render(<AddressLine address={door} />);
      const code = screen.getByText(door);
      expect(code.style.getPropertyValue("--address-chars")).toBe(String(door.length));
      unmount();
      // The /ai FAQ leaves 320 - 2×16 page - 2×20 answer = 248px; /mcp/guide more.
      for (const viewport of [320, 390]) {
        const box = viewport - 72;
        const px = Math.min(12, Math.max(8, (0.94 * box) / (door.length * 0.6)));
        expect(door.length * 0.6 * px, `${door} at ${viewport}px`).toBeLessThanOrEqual(box);
      }
    }

    for (const page of ["src/app/(marketing)/ai/page.tsx", "src/app/(marketing)/mcp/guide/page.tsx"]) {
      const source = readFileSync(path.join(root, page), "utf8");
      expect(source, page).toContain("<AddressLine address={door.name} />");
      expect(source, page).not.toMatch(/break-all[^>]*>\s*\{door\.name\}/);
    }
  });

  const address = "https://movingmanifest.com/mcp";

  it("sizes the address from its own box so it stays one line from 320px", () => {
    const sheet = css("mcp-address.css");
    const field = rule(sheet, ".mcp-address-field");
    expect(field).toContain("container-type: inline-size");
    expect(field).toContain("min-width: 0");
    const text = rule(sheet, ".mcp-address-text");
    expect(text).toContain("white-space: nowrap");
    // clamp(0.5rem, 94cqi / (chars × 0.6), --address-max: 1rem)
    expect(text).toContain("--address-max: 1rem");
    expect(text).toMatch(/clamp\(\s*0\.5rem,\s*calc\(94cqi \/ \(var\(--address-chars, 30\) \* 0\.6\)\),\s*var\(--address-max\)\s*\)/);
    const [min, max] = [0.5, 1];
    const cqi = 94 / (address.length * 0.6);
    // Copy wraps beneath on a narrow box, so the field spans the row.
    expect(rule(sheet, ".mcp-address")).toContain("flex-wrap: wrap");

    // Geist Mono advances 0.6em a character. On a 320px phone the /ai card
    // leaves 320 - 2×16 page - 2×16 card = 256px; the field's content box is
    // 256 - 2×12 padding - 2×1 border = 230px.
    for (const viewport of [320, 360, 390, 768, 1280]) {
      const box = Math.min(viewport, 1280) - 64 - 26;
      const px = Math.min(max * 16, Math.max(min * 16, (cqi / 100) * box));
      const width = address.length * 0.6 * px;
      expect(width, `${viewport}px`).toBeLessThanOrEqual(box);
      expect(px, `${viewport}px readable`).toBeGreaterThanOrEqual(11);
    }
  });

  it("names Copy by its visible words and describes it with the address", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    render(<McpAddress address={address} />);
    const text = screen.getByText(address);
    expect(text.tagName).toBe("CODE");
    const copy = screen.getByRole("button", { name: "Copy" });
    expect(copy).toHaveTextContent("Copy");
    expect(copy).toHaveAccessibleDescription(address);
    await user.click(copy);
    expect(writeText).toHaveBeenCalledWith(address);
    // Audit R1 #2: the name is set explicitly (never left to a live region
    // inside the button, which Chromium skips) and follows the visible word.
    const copied = await screen.findByRole("button", { name: "Copied" });
    expect(copied).toHaveTextContent("Copied");
    expect(copied).toHaveAttribute("aria-label", "Copied");
    expect(within(copied).queryByRole("status")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Copied");
  });
});
