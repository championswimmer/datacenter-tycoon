import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DATACENTER_CATALOG, RACK_CATALOG, newGame, reduce } from "@datacenter-tycoon/game-logic";
import type { GameState } from "@datacenter-tycoon/game-logic";
import { createGameStore } from "../../store/gameStore.js";
import { StoreProvider } from "../../store/storeContext.js";
import { selectDatacenterInfrastructureSummary } from "../../store/selectors.js";
import { nextDcId } from "../../store/ids.js";
import { FloorView } from "./FloorView.js";

type DcId = ReturnType<typeof nextDcId>;

function build(specKey: "garage" | "warehouse" | "hyperscale"): { state: GameState; dcId: DcId; slots: number } {
  let state = newGame(42, { startingCash: 50_000_000, playerName: "Test Player" });
  const dcId = nextDcId();
  const spec = DATACENTER_CATALOG[specKey]!;
  state = reduce(state, {
    type: "BuildDatacenter",
    specId: spec.id,
    dcId,
    regionId: state.map.regions[0]!.id,
  });
  return { state, dcId, slots: spec.rows * spec.positionsPerRow };
}

function upgradeCooling(state: GameState, dcId: DcId, targetNodeId: string): GameState {
  return reduce(state, { type: "UpgradeDatacenter", dcId, trackId: "cooling", targetNodeId });
}

function renderFloor(state: GameState, dcId: DcId) {
  render(
    <StoreProvider store={createGameStore(state)}>
      <FloorView dcId={dcId} />
    </StoreProvider>,
  );
  return {
    branches: document.querySelectorAll("[data-pipe-branch]"),
    legend: document.querySelector("[data-liquid-loop-legend]"),
  };
}

describe("FloorView liquid cooling pipes", () => {
  afterEach(cleanup);

  it("draws no pipes for an air-cooled datacenter", () => {
    const { state, dcId } = build("garage");
    const { branches, legend } = renderFloor(state, dcId);
    expect(branches).toHaveLength(0);
    expect(legend).toBeNull();
  });

  it("draws no pipes for hybrid cooling", () => {
    const { state, dcId } = build("warehouse");
    const hybrid = upgradeCooling(state, dcId, "hybrid");
    // Guard: the upgrade really landed, otherwise this would be the air case again.
    expect(selectDatacenterInfrastructureSummary(hybrid, dcId)?.effective.coolingType).toBe("hybrid");
    const { branches, legend } = renderFloor(hybrid, dcId);
    expect(branches).toHaveLength(0);
    expect(legend).toBeNull();
  });

  it("draws one aria-hidden branch per slot plus a legend once cooling is upgraded to liquid", () => {
    const { state, dcId, slots } = build("warehouse");
    const liquid = upgradeCooling(upgradeCooling(state, dcId, "hybrid"), dcId, "liquid");
    expect(selectDatacenterInfrastructureSummary(liquid, dcId)?.effective.coolingType).toBe("liquid");
    const { branches, legend } = renderFloor(liquid, dcId);
    expect(branches).toHaveLength(slots);
    branches.forEach((branch) => expect(branch.getAttribute("aria-hidden")).toBe("true"));
    expect(legend?.getAttribute("aria-hidden")).toBe("true");
    expect(legend?.textContent).toMatch(/liquid loop/i);
    expect(legend?.textContent).toMatch(/supply/i);
    expect(legend?.textContent).toMatch(/return/i);
  });

  it("draws pipes for a hyperscale datacenter, which is liquid from the start", () => {
    const { state, dcId, slots } = build("hyperscale");
    const { branches } = renderFloor(state, dcId);
    expect(branches).toHaveLength(slots);
    expect(Array.from(branches).every((b) => b.getAttribute("data-state") === "empty")).toBe(true);
  });
});

describe("FloorView build mode", () => {
  afterEach(cleanup);

  function renderBuild(cash = 5_000_000) {
    const { state, dcId } = build("garage");
    state.player.cash = cash;
    const store = createGameStore(state);
    render(
      <StoreProvider store={store}>
        <FloorView dcId={dcId} />
      </StoreProvider>,
    );
    return { store, dcId, racks: () => store.getState().datacenters[0]!.placements };
  }

  const icon = (specId: string) => document.querySelector<HTMLButtonElement>(`[data-spec-id="${specId}"]`)!;
  const slot = (row: string, position: number) =>
    screen.getByRole("button", { name: new RegExp(`^Empty slot row ${row} position ${position} —`) });
  const status = () => screen.getByRole("status").textContent;
  const armed = () => screen.getByTestId("rack-palette").getAttribute("data-armed");

  it("opens nothing for a click with nothing armed: it points at the build bar", () => {
    const { racks } = renderBuild();
    fireEvent.click(slot("A", 1));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(racks()).toHaveLength(0);
    expect(status()).toBe("Pick a rack from the build bar first");
  });

  it("keeps placing the armed type, slot after slot", () => {
    const { racks } = renderBuild();
    fireEvent.click(icon("C1"));
    fireEvent.click(slot("A", 1));
    fireEvent.click(slot("A", 3));
    fireEvent.click(slot("B", 2));
    expect(racks().map((rack) => [rack.specId, rack.row, rack.position])).toEqual([
      ["C1", 0, 0],
      ["C1", 0, 2],
      ["C1", 1, 1],
    ]);
    expect(armed()).toBe("C1");
    expect(status()).toBe("Placing C1 · $50,000 each · Esc to stop");
  });

  it("stops on right-click, swallowing the browser menu only while armed", () => {
    renderBuild();
    expect(fireEvent.contextMenu(slot("A", 1))).toBe(true);
    fireEvent.click(icon("C1"));
    expect(fireEvent.contextMenu(slot("A", 1))).toBe(false);
    expect(armed()).toBeNull();
    expect(fireEvent.contextMenu(slot("A", 1))).toBe(true);
  });

  it("stops on Esc and on a second click of the icon", () => {
    const { racks } = renderBuild();
    fireEvent.click(icon("C1"));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(armed()).toBeNull();
    fireEvent.click(icon("C1"));
    fireEvent.click(icon("C1"));
    expect(armed()).toBeNull();
    fireEvent.click(slot("A", 1));
    expect(racks()).toHaveLength(0);
  });

  it("disarms by itself once the next rack is unaffordable", () => {
    const { racks } = renderBuild(RACK_CATALOG.C1!.capexCost * 2);
    fireEvent.click(icon("C1"));
    fireEvent.click(slot("A", 1));
    expect(armed()).toBe("C1");
    fireEvent.click(slot("A", 2));
    expect(racks()).toHaveLength(2);
    expect(armed()).toBeNull();
    expect(status()).toContain("Stopped placing C1: Not enough cash");
  });

  it("disarms by itself once the hall is full", () => {
    const { racks } = renderBuild();
    fireEvent.click(icon("C0"));
    for (const row of ["A", "B"]) {
      for (let position = 1; position <= 4; position += 1) fireEvent.click(slot(row, position));
    }
    expect(racks()).toHaveLength(8);
    expect(armed()).toBeNull();
    expect(status()).toBe("Stopped placing C0: No free slots in this datacenter");
  });

  it("reports a slot that filled up under the pointer instead of throwing or placing twice", () => {
    const { store, dcId, racks } = renderBuild();
    fireEvent.click(icon("C1"));
    const first = slot("A", 1);
    act(() => {
      // Two events before React re-renders: the second one meets the store's latest state.
      first.click();
      first.click();
    });
    expect(racks()).toHaveLength(1);
    expect(status()).toBe("Slot is already occupied");
    expect(store.getState().datacenters.find((dc) => dc.id === dcId)!.placements).toHaveLength(1);
  });

  it("builds with the keyboard alone, moving on to the next free slot", async () => {
    const { racks } = renderBuild();
    const user = userEvent.setup();
    act(() => icon("C1").focus());
    await user.keyboard("{Enter}");
    act(() => slot("A", 4).focus());
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(slot("B", 1));
    await user.keyboard(" ");
    expect(document.activeElement).toBe(slot("B", 2));
    expect(racks()).toHaveLength(2);
  });
});
