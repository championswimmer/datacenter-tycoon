import { Color, Matrix4 } from "three";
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

describe("hall floor grating (liquid cooling)", () => {
  const strip = { x0: -3, x1: 3, z0: 0.3, z1: 0.3 };

  it("swaps the tiles of a strip for open grating in one extra draw call, and puts them back", () => {
    const floor = new HallFloor(dc);
    expect(floor.grates).toBeNull();
    const tilesInStrip = floor.tiles.filter((tile) => tile.x >= -3.01 && tile.x <= 3.01 && Math.abs(tile.z - 0.3) < 0.01);
    expect(tilesInStrip.length).toBeGreaterThan(0);
    expect(floor.setGrates([strip])).toBe(tilesInStrip.length);
    expect(floor.grates!.count).toBe(tilesInStrip.length);
    expect(countDrawCallsByMaterial(floor.object).total).toBe(4);
    const visible = (tile: (typeof tilesInStrip)[number]) =>
      (tile.mesh === "plain" ? floor.plain : floor.perforated).getMatrixAt(tile.index, new Matrix4()).elements[0] !== 0;
    expect(tilesInStrip.some(visible)).toBe(false);
    expect(floor.tiles.filter((tile) => !tilesInStrip.includes(tile)).every(visible)).toBe(true);

    expect(floor.setGrates([])).toBe(0);
    expect(floor.grates).toBeNull();
    expect(countDrawCallsByMaterial(floor.object).total).toBe(3);
    expect(floor.tiles.every(visible)).toBe(true);
    floor.dispose();
  });

  it("carries the tile colour over and repaints through paintTiles", () => {
    const floor = new HallFloor(dc);
    floor.paintTiles((_tile, target) => target.set("#336699"));
    floor.setGrates([strip]);
    const first = floor.grates!.getColorAt(0, new Color());
    expect(first.getHex()).toBe(new Color("#336699").getHex());
    floor.paintTiles((_tile, target) => target.set("#ff0000"));
    expect(floor.grates!.getColorAt(0, new Color()).getHex()).toBe(new Color("#ff0000").getHex());
    floor.setGrates([]);
    const tile = floor.tiles.find((candidate) => Math.abs(candidate.z - 0.3) < 0.01 && Math.abs(candidate.x) < 3)!;
    expect((tile.mesh === "plain" ? floor.plain : floor.perforated).getColorAt(tile.index, new Color()).getHex()).toBe(new Color("#ff0000").getHex());
    floor.dispose();
  });
});
