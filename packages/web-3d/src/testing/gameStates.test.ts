import { reduce } from "@datacenter-tycoon/game-logic";
import { describe, expect, it } from "vitest";
import { buildDatacenter, createPopulatedGame, createTestGame, dcId, findFreeSlot, placeRack, removeRack } from "./gameStates.js";

describe("test game state helpers", () => {
  it("builds datacenters and places racks through public commands", () => {
    const state = createPopulatedGame({ datacenters: 2, racksEach: 5 });
    expect(state.datacenters).toHaveLength(2);
    expect(state.datacenters.every((dc) => dc.placements.length === 5)).toBe(true);
  });

  it("finds free slots, reports full datacenters and removes racks", () => {
    let state = buildDatacenter(createTestGame(), "dc-a", "garage");
    expect(findFreeSlot(state, dcId("dc-a"), "C0")).toEqual({ row: 0, position: 0 });
    const placed = placeRack(state, dcId("dc-a"), "C0", "rack-a");
    state = removeRack(placed.state, dcId("dc-a"), placed.rackId);
    expect(state.datacenters[0]!.placements).toHaveLength(0);
    expect(() => findFreeSlot(state, dcId("missing"), "C0")).toThrow(/unknown datacenter/);
    // Fill the garage until the helper reports it full.
    let count = 0;
    while (findFreeSlot(state, dcId("dc-a"), "C0")) {
      state = placeRack(state, dcId("dc-a"), "C0", `fill-${count}`).state;
      count += 1;
    }
    expect(findFreeSlot(state, dcId("dc-a"), "C0")).toBeNull();
    expect(() => placeRack(state, dcId("dc-a"), "C0", "overflow")).toThrow(/no free slot/);
    expect(reduce(state, { type: "Subtick" }).subtick).toBe(1);
  });
});
