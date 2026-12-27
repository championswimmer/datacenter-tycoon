import { describe, expect, it } from "vitest";
import { defaultLotForNewDatacenter } from "@datacenter-tycoon/game-logic";
import { buildDatacenter, createTestGame, dcId, placeRack } from "../../testing/gameStates.js";
import { activeKeyFor, buildSelectionList, nextIndex, slotLabel } from "./selectionItems.js";

function source() {
  let state = createTestGame();
  const regionId = state.map.regions[0]!.id;
  state = buildDatacenter(state, "dc-a", "garage", regionId);
  state = placeRack(state, dcId("dc-a"), "C0", "rack-1").state;
  return { state, regionId: String(regionId), source: { regions: state.map.regions, datacenters: state.datacenters } };
}

describe("selection items", () => {
  it("lists every region in the world, with datacenter counts", () => {
    const { state, source: src } = source();
    const list = buildSelectionList({ scene: "world" }, src);
    expect(list.items).toHaveLength(state.map.regions.length);
    expect(list.items[0]!.pick).toMatchObject({ kind: "region" });
    expect(list.items[0]!.detail).toBe("1 datacenter");
  });

  it("lists a district's datacenters, the build lot and one entry per utility building", () => {
    const { regionId, source: src } = source();
    const list = buildSelectionList({ scene: "district", regionId }, src);
    expect(list.items.map((entry) => entry.pick.kind)).toEqual(["datacenter", "buildLot", "infrastructure", "infrastructure", "infrastructure"]);
    expect(list.items.slice(2).map((entry) => entry.label).sort()).toEqual(["Network exchange", "Power station", "Substation"]);
    // The build item targets the lot game logic would pick, so activating it builds exactly there.
    const region = src.regions.find((r) => String(r.id) === regionId)!;
    const free = defaultLotForNewDatacenter({ map: { regions: src.regions }, datacenters: src.datacenters } as Parameters<typeof defaultLotForNewDatacenter>[0], region.id)!;
    expect(list.items[1]!.pick).toEqual({ kind: "buildLot", regionId, lotId: free.id });
    expect(list.items[1]!.key).toBe(`build:${regionId}:${free.id}`);
    expect(list.items[0]!.detail).toMatch(/1\/8 slots used/);
  });

  it("lists every hall slot row-major as a rack or an empty slot, as wide as the grid", () => {
    const { source: src } = source();
    const list = buildSelectionList({ scene: "hall", datacenterId: "dc-a" }, src);
    expect(list.columns).toBe(4);
    expect(list.items).toHaveLength(8);
    expect(list.items[0]!.pick).toMatchObject({ kind: "rack", row: 0, position: 0 });
    expect(list.items[0]!.label).toMatch(/^Row A, slot 1: .*\(compute\)$/);
    expect(list.items[1]!.pick).toMatchObject({ kind: "slot", row: 0, position: 1 });
    expect(list.items[1]!.label).toBe("Row A, slot 2: empty");
    expect(slotLabel(1, 3)).toBe("Row B, slot 4");
    expect(new Set(list.items.map((entry) => entry.key)).size).toBe(8);
  });

  it("returns an empty list for an unknown datacenter", () => {
    expect(buildSelectionList({ scene: "hall", datacenterId: "nope" }, source().source).items).toEqual([]);
  });

  it("maps interaction state to the list cursor", () => {
    expect(activeKeyFor({ selection: { kind: "rack", datacenterId: "d", rackId: "r" }, hover: null })).toBe("rack:d:r");
    expect(activeKeyFor({ selection: { kind: "datacenter", datacenterId: "d" }, hover: null })).toBe("dc:d");
    expect(activeKeyFor({ selection: null, hover: { kind: "slot", datacenterId: "d", row: 1, position: 2 } })).toBe("slot:d:1:2");
    expect(activeKeyFor({ selection: null, hover: { kind: "buildLot", regionId: "us", lotId: "us:1:2" } })).toBe("build:us:us:1:2");
    expect(activeKeyFor({ selection: null, hover: { kind: "infrastructure", regionId: "us", lotId: "us:0:0", infrastructureKind: "substation" } })).toBe("infra:us:us:0:0");
    expect(activeKeyFor({ selection: null, hover: null })).toBeNull();
  });

  it("moves the cursor like a grid", () => {
    expect(nextIndex("ArrowRight", 0, 8, 4)).toBe(1);
    expect(nextIndex("ArrowDown", 1, 8, 4)).toBe(5);
    expect(nextIndex("ArrowDown", 6, 8, 4)).toBe(7);
    expect(nextIndex("ArrowUp", 1, 8, 4)).toBe(0);
    expect(nextIndex("ArrowLeft", 0, 8, 4)).toBe(0);
    expect(nextIndex("Home", 5, 8, 4)).toBe(0);
    expect(nextIndex("End", 5, 8, 4)).toBe(7);
    expect(nextIndex("a", 0, 8, 4)).toBeNull();
    expect(nextIndex("ArrowDown", 0, 0, 1)).toBeNull();
  });
});
