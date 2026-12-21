import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { DATACENTER_CATALOG, newGame, reduce } from "@datacenter-tycoon/game-logic";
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
