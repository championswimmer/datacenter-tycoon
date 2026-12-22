import { describe, expect, it } from "vitest";
import { DATACENTER_CATALOG, RACK_CATALOG, newGame, reduce } from "@datacenter-tycoon/game-logic";
import { createGameStore } from "../../store/gameStore.js";
import { nextDcId } from "../../store/ids.js";
import { FAILURE_MESSAGES, checkRackPlacement, placeRack, rackBuildBlocks } from "./placeRack.js";

const C1 = RACK_CATALOG.C1!;

function setup(cash = 1_000_000) {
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

describe("placeRack", () => {
  it("places the rack, charges capex and returns its placement id", () => {
    const { store, dcId } = setup();
    const result = placeRack(store, { dcId, specId: C1.id, row: 0, position: 1 });
    expect(result.ok).toBe(true);
    const [placement] = store.getState().datacenters[0]!.placements;
    expect(placement).toMatchObject({ specId: "C1", row: 0, position: 1 });
    expect(result.ok && result.placementId).toBe(placement!.id);
    expect(store.getState().player.cash).toBe(1_000_000 - C1.capexCost);
  });

  it("validates against the latest state, so a repeated call neither throws nor double places", () => {
    const { store, dcId } = setup();
    const request = { dcId, specId: C1.id, row: 0, position: 0 };
    expect(placeRack(store, request).ok).toBe(true);
    expect(placeRack(store, request)).toEqual({ ok: false, reason: "slot_taken", message: "Slot is already occupied" });
    expect(store.getState().datacenters[0]!.placements).toHaveLength(1);
  });

  it("refuses without the cash, and for a datacenter that no longer exists", () => {
    const { store, dcId } = setup(C1.capexCost - 1);
    expect(placeRack(store, { dcId, specId: C1.id, row: 0, position: 0 })).toMatchObject({ reason: "insufficient_funds" });
    expect(placeRack(store, { dcId: nextDcId(), specId: C1.id, row: 0, position: 0 })).toMatchObject({ reason: "unavailable" });
    expect(store.getState().datacenters[0]!.placements).toHaveLength(0);
  });

  it("reports slot legality before cash, and every datacenter-wide block for a rack type", () => {
    const { store } = setup();
    const datacenter = store.getState().datacenters[0]!;
    expect(checkRackPlacement(datacenter, C1, { row: 9, position: 0 }, 0)).toMatchObject({ reason: "out_of_bounds" });
    expect(checkRackPlacement(datacenter, C1, { row: 0, position: 0 }, 0)).toEqual({
      ok: false,
      reason: "insufficient_funds",
      message: FAILURE_MESSAGES.insufficient_funds,
    });
    expect(checkRackPlacement(datacenter, C1, { row: 0, position: 0 }, C1.capexCost)).toEqual({ ok: true });
    expect(rackBuildBlocks(datacenter, C1, C1.capexCost)).toEqual([]);
    expect(rackBuildBlocks(datacenter, RACK_CATALOG.C3!, 0)).toEqual(["cooling_type_mismatch", "insufficient_funds"]);
  });
});
