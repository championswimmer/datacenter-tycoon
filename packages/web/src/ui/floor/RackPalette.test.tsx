import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DATACENTER_CATALOG, RACK_CATALOG, newGame, reduce } from "@datacenter-tycoon/game-logic";
import type { DatacenterId, RackSpecId } from "@datacenter-tycoon/game-logic";
import { createGameStore, type GameStore } from "../../store/gameStore.js";
import { StoreProvider, useSelector } from "../../store/storeContext.js";
import { selectDatacenter } from "../../store/selectors.js";
import { nextDcId, nextRackPlacementId } from "../../store/ids.js";
import { RackPalette } from "./RackPalette.js";

const C1 = RACK_CATALOG.C1!;

/** A garage (2×4, air cooled: tier 3 is locked). */
function setup({ cash = 2_000_000 } = {}) {
  const base = newGame(42, { startingCash: 10_000_000, playerName: "Test Player" });
  const dcId = nextDcId();
  const state = reduce(base, {
    type: "BuildDatacenter",
    specId: DATACENTER_CATALOG.garage!.id,
    dcId,
    regionId: base.map.regions[0]!.id,
  });
  state.player.cash = cash;
  return { store: createGameStore(state), dcId };
}

interface HarnessProps {
  dcId: DatacenterId;
  onArm: (specId: RackSpecId | null) => void;
  notice?: string | null;
  attention?: number;
}

function Harness({ dcId, onArm, notice, attention }: HarnessProps) {
  const datacenter = useSelector((state) => selectDatacenter(state, dcId))!;
  const [armed, setArmed] = useState<RackSpecId | null>(null);
  const [arm] = useState(() => (specId: RackSpecId | null) => {
    onArm(specId);
    setArmed(specId);
  });
  return <RackPalette datacenter={datacenter} armedSpecId={armed} onArm={arm} notice={notice} attention={attention} />;
}

function renderPalette(options: { cash?: number } = {}, props: Partial<HarnessProps> = {}) {
  const { store, dcId } = setup(options);
  const onArm = vi.fn();
  const ui = (extra: Partial<HarnessProps>) => (
    <StoreProvider store={store}>
      <Harness dcId={dcId} onArm={onArm} {...props} {...extra} />
    </StoreProvider>
  );
  const view = render(ui({}));
  return { store, dcId, onArm, view, rerender: (extra: Partial<HarnessProps>) => view.rerender(ui(extra)) };
}

const item = (specId: string) => document.querySelector<HTMLButtonElement>(`[data-spec-id="${specId}"]`)!;
const status = () => screen.getByRole("status").textContent;
const description = (specId: string) =>
  document.getElementById(item(specId).getAttribute("aria-describedby")!)!.textContent;

/** jsdom has no PointerEvent, so build one by hand. */
function pointer(target: Element, type: "pointerover" | "pointerout" | "pointerdown", pointerType: "mouse" | "touch") {
  const event = new MouseEvent(type, { bubbles: true });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  fireEvent(target, event);
}

function tap(target: HTMLElement) {
  pointer(target, "pointerover", "touch");
  pointer(target, "pointerdown", "touch");
  act(() => target.focus());
  fireEvent.click(target);
}

/** Put a C0 in the garage slot with this row-major index. */
function place(store: GameStore, dcId: DatacenterId, index: number) {
  act(() => {
    store.dispatch({
      type: "PlaceRack",
      dcId,
      specId: RACK_CATALOG.C0!.id,
      row: Math.floor(index / 4),
      position: index % 4,
      placementId: nextRackPlacementId(),
    });
  });
}

afterEach(cleanup);

describe("RackPalette", () => {
  it("is a toolbar of every rack product, grouped by kind and named with its price", () => {
    renderPalette();
    const toolbar = screen.getByRole("toolbar", { name: "Build racks" });
    expect(within(toolbar).getAllByRole("button")).toHaveLength(Object.keys(RACK_CATALOG).length);
    expect(within(toolbar).getAllByRole("group").map((group) => group.getAttribute("aria-label"))).toEqual([
      "Compute racks",
      "Memory racks",
      "Storage racks",
      "GPU racks",
    ]);
    expect(screen.getByRole("button", { name: "C1 Compute Rack, $50,000" })).toBe(item("C1"));
    expect(item("C1").getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("rack-palette")).toBeTruthy();
  });

  it("arms on click, says so, and disarms on a second click or the stop button", () => {
    const { onArm } = renderPalette();
    fireEvent.click(item("C1"));
    expect(onArm).toHaveBeenLastCalledWith("C1");
    expect(item("C1").getAttribute("aria-pressed")).toBe("true");
    expect(status()).toBe("Placing C1 · $50,000 each · Esc to stop");

    fireEvent.click(item("C1"));
    expect(onArm).toHaveBeenLastCalledWith(null);
    expect(item("C1").getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(item("M1"));
    fireEvent.click(screen.getByRole("button", { name: "Stop placing M1" }));
    expect(onArm).toHaveBeenLastCalledWith(null);
    expect(screen.queryByRole("button", { name: /stop placing/i })).toBeNull();
  });

  it("switches the armed type in one click", () => {
    const { onArm } = renderPalette();
    fireEvent.click(item("C1"));
    fireEvent.click(item("S1"));
    expect(onArm).toHaveBeenLastCalledWith("S1");
    expect(item("C1").getAttribute("aria-pressed")).toBe("false");
    expect(item("S1").getAttribute("aria-pressed")).toBe("true");
  });

  describe("keyboard", () => {
    it("has one tab stop and moves with the arrows, Home and End", async () => {
      renderPalette();
      const user = userEvent.setup();
      expect(screen.getByRole("toolbar").querySelectorAll('button[tabindex="0"]')).toHaveLength(1);
      await user.tab();
      expect(document.activeElement).toBe(item("C0"));
      await user.keyboard("{ArrowRight}");
      expect(document.activeElement).toBe(item("C1"));
      await user.keyboard("{ArrowDown}");
      expect(document.activeElement).toBe(item("M1"));
      await user.keyboard("{ArrowUp}{ArrowLeft}{ArrowLeft}");
      expect(document.activeElement).toBe(item("G3"));
      await user.keyboard("{Home}");
      expect(document.activeElement).toBe(item("C0"));
      await user.keyboard("{End}");
      expect(document.activeElement).toBe(item("G3"));
      expect(screen.getByRole("toolbar").querySelectorAll('button[tabindex="0"]')).toHaveLength(1);
      await user.tab();
      expect(screen.getByRole("toolbar").contains(document.activeElement)).toBe(false);
    });

    it("arms with Enter and with Space", async () => {
      const { onArm } = renderPalette();
      const user = userEvent.setup();
      await user.tab();
      await user.keyboard("{Enter}");
      expect(onArm).toHaveBeenLastCalledWith("C0");
      await user.keyboard("{ArrowRight} ");
      expect(onArm).toHaveBeenLastCalledWith("C1");
    });

    it("stops with Esc, but leaves Esc to an open dialog", () => {
      const { onArm } = renderPalette();
      fireEvent.click(item("C1"));
      const dialog = document.body.appendChild(document.createElement("div"));
      dialog.setAttribute("aria-modal", "true");
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(onArm).toHaveBeenLastCalledWith("C1");

      dialog.remove();
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(onArm).toHaveBeenLastCalledWith(null);
    });

    it("jumps to the bar with B (to the armed icon), not while typing or behind a dialog", () => {
      renderPalette();
      const input = document.body.appendChild(document.createElement("input"));
      input.focus();
      fireEvent.keyDown(input, { key: "b" });
      expect(document.activeElement).toBe(input);

      input.blur();
      const dialog = document.body.appendChild(document.createElement("div"));
      dialog.setAttribute("aria-modal", "true");
      fireEvent.keyDown(document.body, { key: "b" });
      expect(document.activeElement).toBe(document.body);
      dialog.remove();
      input.remove();

      fireEvent.click(item("S1"));
      act(() => { fireEvent.keyDown(document.body, { key: "B" }); });
      expect(document.activeElement).toBe(item("S1"));
    });
  });

  describe("tooltip", () => {
    it("shows the specs while a mouse hovers, and links them to the icon", () => {
      renderPalette();
      expect(screen.queryByRole("tooltip")).toBeNull();
      pointer(item("C1"), "pointerover", "mouse");
      const tooltip = screen.getByRole("tooltip");
      for (const text of ["C1 Compute Rack", "128 vCPU", "512 GB RAM · 16 TB", "2.4 kW", "8,189 BTU/h", "10 Gbps", "$400/mo", "$50,000"]) {
        expect(tooltip.textContent).toContain(text);
      }
      expect(item("C1").getAttribute("aria-describedby")).toBe(tooltip.id);
      pointer(item("C1"), "pointerout", "mouse");
      expect(screen.queryByRole("tooltip")).toBeNull();
    });

    it("follows keyboard focus and closes with Esc", async () => {
      renderPalette();
      const user = userEvent.setup();
      await user.tab();
      expect(screen.getByRole("tooltip").textContent).toContain("C0 Compute Rack");
      await user.keyboard("{ArrowRight}");
      expect(screen.getByRole("tooltip").textContent).toContain("C1 Compute Rack");
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("tooltip")).toBeNull();
    });

    it("keeps a full description on every icon even when closed", () => {
      renderPalette();
      expect(description("C1")).toContain("128 vCPU");
      expect(description("C3")).toContain("Tier 3 requires liquid cooling");
    });
  });

  describe("touch", () => {
    it("arms on tap without a tooltip and shows a one-line summary with a stop button", () => {
      const { onArm } = renderPalette();
      tap(item("C1"));
      expect(onArm).toHaveBeenLastCalledWith("C1");
      expect(screen.queryByRole("tooltip")).toBeNull();
      expect(status()).toBe("Placing C1 · 128 vCPU · 2.4 kW · $50,000");
      expect(screen.getByRole("button", { name: "Stop placing C1" })).toBeTruthy();
    });

    it("puts a blocked rack's specs and reason in that line", () => {
      const { onArm } = renderPalette();
      tap(item("C3"));
      expect(onArm).not.toHaveBeenCalled();
      expect(screen.queryByRole("tooltip")).toBeNull();
      expect(status()).toBe("C3 · 512 vCPU · 8.4 kW · $280,000 — Tier 3 requires liquid cooling");
    });
  });

  describe("blocked icons", () => {
    it("stay explorable, say why, and never arm", () => {
      const { onArm } = renderPalette();
      const locked = item("C3");
      expect(locked.getAttribute("aria-disabled")).toBe("true");
      expect(locked.hasAttribute("disabled")).toBe(false);
      expect(locked.getAttribute("data-blocked")).toBe("locked");
      pointer(locked, "pointerover", "mouse");
      expect(screen.getByRole("tooltip").textContent).toContain("Tier 3 requires liquid cooling");
      fireEvent.click(locked);
      expect(onArm).not.toHaveBeenCalled();
      expect(status()).toBe("C3 Compute Rack: Tier 3 requires liquid cooling");
    });

    it("says how much cash is missing", () => {
      const { onArm } = renderPalette({ cash: 30_000 });
      expect(item("C1").getAttribute("data-blocked")).toBe("funds");
      fireEvent.click(item("C1"));
      expect(onArm).not.toHaveBeenCalled();
      expect(status()).toBe("C1 Compute Rack: Not enough cash: need $20.0K more");
    });

    it("keeps the armed type when another, blocked, one is picked", () => {
      const { onArm } = renderPalette();
      fireEvent.click(item("C1"));
      fireEvent.click(item("C3"));
      expect(onArm).toHaveBeenCalledTimes(1);
      expect(item("C1").getAttribute("aria-pressed")).toBe("true");
      expect(status()).toContain("Tier 3 requires liquid cooling");
    });
  });

  describe("auto-stop", () => {
    it("stops and says why when the cash runs out", () => {
      const { store, dcId, onArm } = renderPalette({ cash: C1.capexCost + 1_000 });
      fireEvent.click(item("C1"));
      act(() => {
        store.dispatch({ type: "PlaceRack", dcId, specId: C1.id, row: 0, position: 0, placementId: nextRackPlacementId() });
      });
      expect(onArm).toHaveBeenLastCalledWith(null);
      expect(item("C1").getAttribute("aria-pressed")).toBe("false");
      expect(status()).toBe("Stopped placing C1: Not enough cash: need $49.0K more");
    });

    it("stops and says why when the hall is full", () => {
      const { store, dcId, onArm } = renderPalette();
      fireEvent.click(item("C1"));
      for (let index = 0; index < 7; index += 1) place(store, dcId, index);
      expect(onArm).toHaveBeenLastCalledWith("C1");
      place(store, dcId, 7);
      expect(onArm).toHaveBeenLastCalledWith(null);
      expect(status()).toBe("Stopped placing C1: No free slots in this datacenter");
    });
  });

  describe("a reason that no longer holds", () => {
    /** There is no "earn money" command: set the cash, then dispatch something so subscribers hear of it. */
    const setCash = (store: GameStore, cash: number) =>
      act(() => {
        store.getState().player.cash = cash as ReturnType<GameStore["getState"]>["player"]["cash"];
        store.dispatch({ type: "SetSpeed", speed: 1 });
      });

    it("drops 'not enough cash' for a picked icon once the cash is there", () => {
      const { store } = renderPalette({ cash: 30_000 });
      fireEvent.click(item("C1"));
      expect(status()).toContain("Not enough cash");
      setCash(store, C1.capexCost);
      expect(status()).toContain("Pick a rack, then click slots");
    });

    it("drops 'stopped placing' once that rack can be built again", () => {
      const { store } = renderPalette({ cash: C1.capexCost });
      fireEvent.click(item("C1"));
      setCash(store, 0);
      expect(status()).toContain("Stopped placing C1");
      setCash(store, C1.capexCost);
      expect(status()).toContain("Pick a rack, then click slots");
    });
  });

  it("speaks the host's notice, repeats it when attention is bumped, and pulses only then", () => {
    const { rerender } = renderPalette();
    const pulses = () => screen.getByTestId("rack-palette").querySelectorAll(':scope > span[aria-hidden="true"]').length;
    expect(pulses()).toBe(0);
    rerender({ notice: "Pick a rack from the build bar first", attention: 1 });
    expect(status()).toBe("Pick a rack from the build bar first");
    expect(pulses()).toBe(1);
    fireEvent.click(item("C3"));
    expect(status()).toContain("Tier 3");
    rerender({ notice: "Pick a rack from the build bar first", attention: 2 });
    expect(status()).toBe("Pick a rack from the build bar first");
    rerender({ notice: null, attention: 2 });
    expect(status()).toContain("Pick a rack, then click slots");
  });

  describe("idle hint", () => {
    const keycap = () => screen.getByRole("status").querySelector("kbd");

    it("ends in a B keycap that says what the key does", () => {
      renderPalette();
      expect(keycap()?.getAttribute("title")).toBe("Press B to focus the build bar");
      expect(status()).toBe("Pick a rack, then click slotsB. Press B to focus the build bar");
      fireEvent.click(item("C1"));
      expect(keycap()).toBeNull();
    });

    it("says tap, with no keycap, on touch", () => {
      renderPalette();
      pointer(item("C1"), "pointerdown", "touch");
      expect(status()).toBe("Tap a rack, then tap slots");
      expect(keycap()).toBeNull();
    });
  });
});
