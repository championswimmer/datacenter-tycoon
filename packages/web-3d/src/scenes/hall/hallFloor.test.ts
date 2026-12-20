import { Color } from "three";
import { describe, expect, it } from "vitest";
import { countDrawCallsByMaterial } from "../../render/materials";
import { FLOOR_BASE, HallFloor } from "./hallFloor";

const dc = { grid: { rows: 4, positionsPerRow: 10 } };

describe("hall floor (#135)", () => {
  it("renders one pad per grid slot plus aisle tiles in three instanced draw calls", () => {
    const floor = new HallFloor(dc);
    expect(floor.pads.count).toBe(40);
    expect(floor.tiles.length).toBe(floor.plain.count + floor.perforated.count);
    expect(floor.perforated.count).toBeGreaterThan(0);
    expect(floor.tiles.every((tile) => tile.zone !== ("rack" as never))).toBe(true);
    expect(countDrawCallsByMaterial(floor.object).total).toBe(3);
    floor.dispose();
  });

  it("tints cold and hot aisles differently and restores them on paintBase", () => {
    const floor = new HallFloor(dc);
    floor.paintTiles((_tile, target) => target.set("#ff0000"));
    floor.paintBase((row) => row === 0);
    expect(floor.padColor(0, 0).getHex()).toBe(new Color(FLOOR_BASE.padOccupied).getHex());
    expect(floor.padColor(1, 0).getHex()).toBe(new Color(FLOOR_BASE.padEmpty).getHex());
    const cold = floor.tiles.find((tile) => tile.zone === "cold")!;
    const hot = floor.tiles.find((tile) => tile.zone === "hot")!;
    const read = (tile: typeof cold) => (tile.mesh === "plain" ? floor.plain : floor.perforated).getColorAt(tile.index, new Color()).getHex();
    const coldHex = new Color();
    (cold.mesh === "plain" ? floor.plain : floor.perforated).getColorAt(cold.index, coldHex);
    expect(read(cold)).toBe(new Color(FLOOR_BASE.cold).getHex());
    expect(read(hot)).toBe(new Color(FLOOR_BASE.hot).getHex());
    floor.dispose();
  });
});
