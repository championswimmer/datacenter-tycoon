import type { RackSpecId } from "@datacenter-tycoon/game-logic";
import { describe, expect, it, vi } from "vitest";
import { createInteractionStore, PICK_FIRST_MESSAGE } from "./interactionStore";
import { NO_SLOT_NOTICE, routePick, type PickActions } from "./routePick";

function setup() {
  const store = createInteractionStore();
  const actions: PickActions = { navigate: vi.fn(), requestBuild: vi.fn(), openUtility: vi.fn() };
  const route = (pick: Parameters<typeof routePick>[0], scene: Parameters<typeof routePick>[1]) => routePick(pick, scene, store.get(), store, actions);
  return { store, actions, route };
}

describe("routePick (#141): one place for click / tap routing", () => {
  const rack = { kind: "rack", datacenterId: "dc-1", rackId: "r1", row: 1, position: 2 } as const;
  const slot = { kind: "slot", datacenterId: "dc-1", row: 0, position: 3 } as const;

  it("hall, not building: a rack selects (and toggles), empty space deselects", () => {
    const { store, route } = setup();
    route(rack, "hall");
    expect(store.get().selection).toEqual(rack);
    route(rack, "hall");
    expect(store.get().selection).toBeNull();
    route(rack, "hall");
    route(null, "hall");
    expect(store.get().selection).toBeNull();
  });

  it("hall, not building: an empty slot places nothing and asks to pick a rack first, pulsing every time", () => {
    const { store, route } = setup();
    const placements = vi.fn();
    store.onPlacementRequest(placements);
    route(rack, "hall");
    route(slot, "hall");
    expect(store.get()).toMatchObject({ selection: null, notice: PICK_FIRST_MESSAGE, attention: 1 });
    route(slot, "hall");
    expect(store.get().attention).toBe(2);
    expect(placements).not.toHaveBeenCalled();
  });

  it("hall, building: each empty slot asks for one placement and the type stays armed", () => {
    const { store, route } = setup();
    const placements = vi.fn();
    store.onPlacementRequest(placements);
    store.arm("dc-1", "C1" as RackSpecId);
    route(slot, "hall");
    route({ ...slot, position: 4 }, "hall");
    expect(placements.mock.calls.map(([request]) => request)).toEqual([
      { datacenterId: "dc-1", specId: "C1", row: 0, position: 3 },
      { datacenterId: "dc-1", specId: "C1", row: 0, position: 4 },
    ]);
    expect(store.get().build).toEqual({ datacenterId: "dc-1", specId: "C1" });
  });

  it("hall, building: a rack says the slot is taken without opening the inspector, empty space keeps the type armed", () => {
    const { store, route } = setup();
    store.arm("dc-1", "C1" as RackSpecId);
    route(rack, "hall");
    expect(store.get()).toMatchObject({ selection: null, notice: "Slot is already occupied" });
    route(null, "hall");
    expect(store.get().build).not.toBeNull();
  });

  it("hall: a rack type armed for another datacenter places nothing here", () => {
    const { store, route } = setup();
    const placements = vi.fn();
    store.onPlacementRequest(placements);
    store.arm("dc-other", "C1" as RackSpecId);
    route(slot, "hall");
    expect(placements).not.toHaveBeenCalled();
    expect(store.get().notice).toBe(PICK_FIRST_MESSAGE);
  });

  it("district: a campus enters its hall and the free lot asks to build", () => {
    const { actions, route } = setup();
    route({ kind: "datacenter", datacenterId: "dc-3" }, "district");
    expect(actions.navigate).toHaveBeenCalledWith({ scene: "hall", datacenterId: "dc-3" });
    route({ kind: "buildLot", regionId: "r-1", lotId: "r-1:4:2" }, "district");
    expect(actions.requestBuild).toHaveBeenCalledWith("r-1", "r-1:4:2");
  });

  it("district: an infrastructure lot neither builds nor navigates", () => {
    const { actions, route, store } = setup();
    route({ kind: "infrastructure", regionId: "r-1", lotId: "r-1:0:0", infrastructureKind: "power_station" }, "district");
    expect(actions.requestBuild).not.toHaveBeenCalled();
    expect(actions.navigate).not.toHaveBeenCalled();
    expect(store.get().selection).toBeNull();
  });

  it("district: a power station, substation or network exchange opens its upgrades; a cooling plant does not", () => {
    const { actions, route } = setup();
    for (const [infrastructureKind, category] of [["power_station", "power"], ["substation", "power"], ["network_switch", "network"]] as const) {
      route({ kind: "infrastructure", regionId: "r-1", lotId: "r-1:0:0", infrastructureKind }, "district");
      expect(actions.openUtility).toHaveBeenLastCalledWith("r-1", category);
    }
    vi.mocked(actions.openUtility).mockClear();
    route({ kind: "infrastructure", regionId: "r-1", lotId: "r-1:0:0", infrastructureKind: "cooling_plant" }, "district");
    expect(actions.openUtility).not.toHaveBeenCalled();
  });

  it("district while moving a rack: only legal destinations can be chosen; others explain why not", () => {
    const { store, actions, route } = setup();
    store.beginMove("dc-1", "r1", "map");
    store.setMoveTargets(["dc-2"]);
    route({ kind: "datacenter", datacenterId: "dc-3" }, "district");
    expect(store.get().notice).toBe(NO_SLOT_NOTICE);
    expect(store.get().move?.stage).toBe("map");
    route({ kind: "datacenter", datacenterId: "dc-2" }, "district");
    expect(store.get().move).toMatchObject({ stage: "modal", targetDcId: "dc-2" });
    expect(actions.navigate).not.toHaveBeenCalled();
    expect(actions.requestBuild).not.toHaveBeenCalled();
  });

  it("world: a region marker opens its district", () => {
    const { actions, route } = setup();
    route({ kind: "region", regionId: "us-west" }, "world");
    expect(actions.navigate).toHaveBeenCalledWith({ scene: "district", regionId: "us-west" });
  });

  it("world with a region selector: a marker selects the region, the open ocean clears it", () => {
    const { actions, route } = setup();
    const selectRegion = vi.fn();
    actions.selectRegion = selectRegion;
    route({ kind: "region", regionId: "us-west" }, "world");
    route(null, "world");
    expect(selectRegion.mock.calls).toEqual([["us-west"], [null]]);
    expect(actions.navigate).not.toHaveBeenCalled();
  });
});

describe("routePick: double-click / double-tap (clickCount 2)", () => {
  it("world: the second click of a double on a region opens its district, even with a region selector", () => {
    const { actions, store } = setup();
    const selectRegion = vi.fn();
    actions.selectRegion = selectRegion;
    routePick({ kind: "region", regionId: "us-west" }, "world", store.get(), store, actions, 2);
    expect(actions.navigate).toHaveBeenCalledWith({ scene: "district", regionId: "us-west" });
    expect(selectRegion).not.toHaveBeenCalled();
  });

  it("world: a double on the open ocean does nothing special (it clears the selection like a single click)", () => {
    const { actions, store } = setup();
    const selectRegion = vi.fn();
    actions.selectRegion = selectRegion;
    routePick(null, "world", store.get(), store, actions, 2);
    expect(actions.navigate).not.toHaveBeenCalled();
    expect(selectRegion).toHaveBeenCalledWith(null);
  });

  it("district and hall treat a double as one more plain click", () => {
    const { store, actions } = setup();
    const rack = { kind: "rack", datacenterId: "dc-1", rackId: "r1", row: 1, position: 2 } as const;
    routePick(rack, "hall", store.get(), store, actions, 2);
    expect(store.get().selection).toEqual(rack);
    routePick({ kind: "buildLot", regionId: "r-1", lotId: "r-1:1:1" }, "district", store.get(), store, actions, 2);
    expect(actions.requestBuild).toHaveBeenCalledWith("r-1", "r-1:1:1");
  });
});
