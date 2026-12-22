import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { DATACENTER_CATALOG, newGame, reduce } from "@datacenter-tycoon/game-logic";
import type { Datacenter } from "@datacenter-tycoon/game-logic";
import { nextDcId } from "../../store/ids.js";
import { Grid } from "./Grid.js";

const ROW_HEIGHT = 100;
const ROW_PITCH = ROW_HEIGHT + 4;
const COL_PITCH = 68;
const PHONE_CARD = 140;
const PHONE_GAP = 12;

/** jsdom has no layout: fake the boxes the windowing code measures, driven by a mutable scroll offset. */
const scroll = { x: 0, y: 0 };
const restorers: Array<() => void> = [];

function fakeLayout(viewport: { width: number; height: number }) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: viewport.width });
  Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: viewport.height });

  const rectSpy = vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: Element) {
      const el = this as HTMLElement;
      const make = (left: number, top: number, width: number, height: number) =>
        ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
      if (el.hasAttribute("data-floor-rows")) {
        return make(16 - scroll.x, 120 - scroll.y, 900, 8 * ROW_PITCH);
      }
      if (el.hasAttribute("data-floor-list")) {
        const row = Number(el.dataset.floorList);
        const listHeight = 25 * (PHONE_CARD + PHONE_GAP);
        return make(16, 200 + row * (listHeight + 80) - scroll.y, 360, listHeight);
      }
      return make(0, 0, 0, 0);
    });

  const defineGetter = (proto: object, name: string, get: (this: HTMLElement) => number) => {
    const original = Object.getOwnPropertyDescriptor(proto, name);
    Object.defineProperty(proto, name, { configurable: true, get });
    restorers.push(() => {
      if (original) Object.defineProperty(proto, name, original);
      else delete (proto as Record<string, unknown>)[name];
    });
  };
  defineGetter(HTMLElement.prototype, "offsetHeight", function () {
    if (this.hasAttribute("data-floor-row")) return ROW_HEIGHT;
    if (this.dataset.slotPosition !== undefined && this.parentElement?.hasAttribute("data-floor-list")) {
      return PHONE_CARD;
    }
    return 0;
  });
  defineGetter(HTMLElement.prototype, "offsetWidth", function () {
    return this.parentElement?.hasAttribute("data-floor-row") && !this.dataset.slotRow ? 36 : 0;
  });
  defineGetter(Element.prototype, "scrollWidth", function () {
    return this.hasAttribute("data-floor-row") ? 36 + 25 * COL_PITCH : 0;
  });
  restorers.push(() => rectSpy.mockRestore());
}

function hyperscale(): Datacenter {
  let state = newGame(42, { startingCash: 50_000_000, playerName: "Windowing" });
  const dcId = nextDcId();
  state = reduce(state, {
    type: "BuildDatacenter",
    specId: DATACENTER_CATALOG.hyperscale!.id,
    dcId,
    regionId: state.map.regions[0]!.id,
  });
  return state.datacenters.find((dc) => dc.id === dcId)!;
}

function warehouse(): Datacenter {
  let state = newGame(42, { startingCash: 50_000_000, playerName: "Windowing" });
  const dcId = nextDcId();
  state = reduce(state, {
    type: "BuildDatacenter",
    specId: DATACENTER_CATALOG.warehouse!.id,
    dcId,
    regionId: state.map.regions[0]!.id,
  });
  return state.datacenters.find((dc) => dc.id === dcId)!;
}

function renderGrid(datacenter: Datacenter, liquidCooled = false) {
  return render(
    <Grid
      datacenter={datacenter}
      rackMaintenanceByPlacementId={new Map()}
      rackActivityByPlacementId={new Map()}
      hasActiveContract={false}
      hasFault={false}
      liquidCooled={liquidCooled}
      onSlotClick={() => {}}
      onDecommission={() => {}}
      onMove={() => {}}
    />,
  );
}

function slotAt(row: number, position: number): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-slot-row="${row}"][data-slot-position="${position}"]`);
}

function focusEl(el: HTMLElement) {
  act(() => el.focus());
}

function slotCount(): number {
  return document.querySelectorAll("[data-slot-row]").length;
}

async function scrollTo(x: number, y: number) {
  scroll.x = x;
  scroll.y = y;
  await act(async () => {
    fireEvent.scroll(window);
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
}

beforeEach(() => {
  scroll.x = 0;
  scroll.y = 0;
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  while (restorers.length) restorers.pop()!();
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1024 });
  Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 768 });
});

describe("Grid windowing: desktop", () => {
  it("mounts only the slots near the viewport of a hyperscale floor and keeps the full floor described", () => {
    fakeLayout({ width: 900, height: 500 });
    renderGrid(hyperscale());

    expect(slotCount()).toBeGreaterThan(0);
    expect(slotCount()).toBeLessThan(200);
    expect(slotAt(0, 0)).not.toBeNull();
    expect(slotAt(0, 24)).toBeNull();

    const floor = document.querySelector("[role='group'][aria-label^='Datacenter floor']");
    expect(floor?.getAttribute("aria-label")).toMatch(/8 rows by 25 slots/);
    // Every mounted slot still says where it is.
    expect(slotAt(0, 0)?.getAttribute("aria-label")).toBe("Empty slot row A position 1 — pick a rack from the build bar");
    // Mounted slots sit on their own grid column so skipped ones leave their tracks.
    expect(slotAt(0, 3)?.style.gridColumn).toMatch(/^5/);
  });

  it("mounts the slots that scroll into view and unmounts those that left", async () => {
    fakeLayout({ width: 900, height: 500 });
    renderGrid(hyperscale());
    expect(slotAt(0, 0)).not.toBeNull();
    expect(slotAt(7, 24)).toBeNull();

    await scrollTo(800, 700);

    await waitFor(() => expect(slotAt(7, 24)).not.toBeNull());
    expect(slotAt(0, 0)).toBeNull();
    expect(slotCount()).toBeLessThan(200);
    // The skipped rows keep a same-height placeholder: nothing for assistive tech, no tab stops.
    const placeholders = document.querySelectorAll("[data-placeholder]");
    expect(placeholders.length).toBeGreaterThan(0);
    placeholders.forEach((placeholder) => {
      expect(placeholder.getAttribute("aria-hidden")).toBe("true");
      expect(placeholder.querySelector("button")).toBeNull();
      expect((placeholder as HTMLElement).style.height).toBe(`${ROW_HEIGHT}px`);
    });
  });

  it("keeps the liquid pipe layer: placeholders share the plumbed row class and mounted slots keep their branch", () => {
    fakeLayout({ width: 900, height: 500 });
    renderGrid(hyperscale(), true);
    const rows = document.querySelectorAll("[data-floor-row]");
    expect(rows).toHaveLength(8);
    const classes = new Set(Array.from(rows).map((row) => row.className));
    expect(classes.size).toBe(1);
    expect(document.querySelector("[data-liquid-loop-legend]")).not.toBeNull();
    const branches = document.querySelectorAll("[data-pipe-branch]");
    expect(branches).toHaveLength(slotCount());
    expect(branches.length).toBeLessThan(200);
  });

  it("moves keyboard focus to an off-screen slot, mounting it and scrolling it into view", () => {
    fakeLayout({ width: 900, height: 500 });
    renderGrid(hyperscale());
    expect(slotAt(7, 24)).toBeNull();

    focusEl(slotAt(0, 0)!);
    // End jumps to the last position of the row: far outside the column window.
    fireEvent.keyDown(slotAt(0, 0)!, { key: "End" });
    const last = slotAt(0, 24);
    expect(last).not.toBeNull();
    expect(document.activeElement).toBe(last);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });

    // The focused slot stays mounted when the window is elsewhere.
    expect(slotAt(0, 0)).not.toBeNull();
  });

  it("arrow keys cross into rows below the window and back", () => {
    fakeLayout({ width: 900, height: 200 });
    renderGrid(hyperscale());
    // Walk down every row with ArrowDown: each target must be mounted and focused, including unmounted ones.
    let current = slotAt(0, 2)!;
    focusEl(current);
    for (let row = 1; row < 8; row += 1) {
      fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
      current = slotAt(row, 2)!;
      expect(current).not.toBeNull();
      expect(document.activeElement).toBe(current);
    }
    // Past the last row is a no-op.
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(slotAt(7, 2));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(slotAt(6, 2));
  });

  it("Tab follows row-major order into slots that are not mounted", () => {
    fakeLayout({ width: 900, height: 500 });
    renderGrid(hyperscale());
    // Find the last mounted position of row A, then Tab off it.
    const mounted = Array.from(document.querySelectorAll<HTMLElement>('[data-slot-row="0"]'));
    const lastMounted = mounted[mounted.length - 1]!;
    const lastPosition = Number(lastMounted.dataset.slotPosition);
    expect(lastPosition).toBeLessThan(24);
    expect(slotAt(0, lastPosition + 1)).toBeNull();

    focusEl(lastMounted);
    const proceed = fireEvent.keyDown(lastMounted, { key: "Tab" });
    expect(proceed).toBe(false); // default prevented: we move focus ourselves
    expect(document.activeElement).toBe(slotAt(0, lastPosition + 1));

    // Shift+Tab from the first slot of row B goes back to the end of row A, which is not mounted either.
    expect(slotAt(0, 24)).toBeNull();
    focusEl(slotAt(1, 0)!);
    expect(fireEvent.keyDown(slotAt(1, 0)!, { key: "Tab", shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(slotAt(0, 24));
  });

  it("leaves Tab to the browser when the next slot is already mounted", () => {
    fakeLayout({ width: 900, height: 500 });
    renderGrid(hyperscale());
    focusEl(slotAt(0, 0)!);
    expect(fireEvent.keyDown(slotAt(0, 0)!, { key: "Tab" })).toBe(true);
  });

  it("does not window a floor under the threshold even when laid out", () => {
    fakeLayout({ width: 400, height: 200 });
    renderGrid(warehouse());
    expect(slotCount()).toBe(40);
    expect(document.querySelector("[data-floor-rows]")).toBeNull();
    expect(document.querySelector("[aria-label^='Datacenter floor']")).toBeNull();
    expect(document.querySelector("[data-placeholder]")).toBeNull();
    expect(slotAt(0, 0)?.style.gridColumn).toBe("");
  });

  it("renders every slot when the grid has no layout box (not yet laid out / hidden)", () => {
    renderGrid(hyperscale());
    expect(slotCount()).toBe(200);
  });
});

describe("Grid windowing: phone", () => {
  it("windows the stacked slot cards, replacing skipped runs with spacers that preserve the height", async () => {
    fakeLayout({ width: 390, height: 844 });
    renderGrid(hyperscale(), true);

    expect(slotCount()).toBeGreaterThan(0);
    expect(slotCount()).toBeLessThan(200);
    // Row headers always stay; the list of a fully hidden row is one spacer.
    expect(document.querySelectorAll("section[role='group']")).toHaveLength(8);
    expect(document.querySelectorAll("[data-floor-list]")).toHaveLength(8);
    const spacers = Array.from(document.querySelectorAll<HTMLElement>("[data-virtual-spacer]"));
    expect(spacers.length).toBeGreaterThan(0);
    spacers.forEach((spacer) => expect(spacer.getAttribute("aria-hidden")).toBe("true"));

    // A row scrolled far below is a single spacer for all 25 slots.
    const lastList = document.querySelector("[data-floor-list='7']")!;
    expect(lastList.children).toHaveLength(1);
    expect((lastList.children[0] as HTMLElement).style.height).toBe(`${25 * PHONE_CARD + 24 * PHONE_GAP}px`);

    // Scroll down to the last row's cards: they mount.
    await scrollTo(0, 200 + 7 * (25 * (PHONE_CARD + PHONE_GAP) + 80));
    await waitFor(() => expect(slotAt(7, 0)).not.toBeNull());
    expect(slotAt(0, 0)).toBeNull();
    // Still the full pipe branch on each mounted card.
    expect(document.querySelectorAll("[data-pipe-branch]")).toHaveLength(slotCount());
  });

  it("arrow keys reach cards that are not mounted", () => {
    fakeLayout({ width: 390, height: 844 });
    renderGrid(hyperscale());
    focusEl(slotAt(0, 0)!);
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(slotAt(0, 24));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(slotAt(1, 24));
  });
});
