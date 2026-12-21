import { describe, expect, it, vi } from "vitest";
import { createInteractionStore } from "./interactionStore";
import { NO_SLOT_NOTICE, routePick, type PickActions } from "./routePick";

function setup() {
  const store = createInteractionStore();
  const actions: PickActions = { navigate: vi.fn(), requestBuild: vi.fn() };
  const route = (pick: Parameters<typeof routePick>[0], scene: Parameters<typeof routePick>[1]) => routePick(pick, scene, store.get(), store, actions);
  return { store, actions, route };
}

describe("routePick (#141): one place for click / tap routing", () => {
  it("hall: a rack selects (and toggles), an empty slot opens the placement flow, empty space deselects", () => {
    const { store, route } = setup();
    const rack = { kind: "rack", datacenterId: "dc-1", rackId: "r1", row: 1, position: 2 } as const;
    route(rack, "hall");
    expect(store.get().selection).toEqual(rack);
    route(rack, "hall");
    expect(store.get().selection).toBeNull();
    route(rack, "hall");
    route({ kind: "slot", datacenterId: "dc-1", row: 0, position: 3 }, "hall");
    expect(store.get().placement).toMatchObject({ datacenterId: "dc-1", row: 0, position: 3, previewSpecId: null });
    expect(store.get().selection).toBeNull();
    store.closePlacement();
    route(rack, "hall");
    route(null, "hall");
    expect(store.get().selection).toBeNull();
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
