import { describe, expect, it } from "vitest";
import { projectRenderModel } from "../../model/renderModel";
import type { RenderDatacenter } from "../../model/types";
import { COOLANT_Y } from "../../render/coolantPipes";
import { FLOOR_TILE } from "../../render/dimensions";
import { countDrawCallsByMaterial } from "../../render/materials";
import { buildDatacenter, createTestGame, dcId } from "../../testing/gameStates";
import { HallCoolantLayer } from "./hallCoolantLayer";
import { MIN_RISER_CLEARANCE, coolantKey, planCoolantPipes } from "./hallCoolantPipes";
import { HallFloor } from "./hallFloor";
import { hallDimensions, hallFloorZone, hallRackFacing } from "./hallLayout";

function dcModel(spec: string): RenderDatacenter {
  return projectRenderModel(buildDatacenter(createTestGame(), "dc-a", spec)).datacenters.get(dcId("dc-a"))!;
}

function withCooling(dc: RenderDatacenter, coolingType: "air" | "hybrid" | "liquid", grid?: { rows: number; positionsPerRow: number }): RenderDatacenter {
  return {
    ...dc,
    grid: grid ? { ...grid, totalSlots: grid.rows * grid.positionsPerRow } : dc.grid,
    infrastructure: { ...dc.infrastructure, coolingType },
  };
}

const warehouse = dcModel("warehouse");

describe("coolant pipe plan", () => {
  it.each(["air", "hybrid"] as const)("shows no pipes in a %s hall", (cooling) => {
    const plan = planCoolantPipes(withCooling(warehouse, cooling));
    expect(plan.active).toBe(false);
    expect(plan.slots).toHaveLength(0);
    expect(plan.network.segments).toHaveLength(0);
    expect(plan.openings).toHaveLength(0);
    expect(coolantKey(withCooling(warehouse, cooling))).toBe("none");
  });

  it("follows the effective cooling type, not the blueprint: a hyperscale hall is liquid from the start", () => {
    expect(planCoolantPipes(dcModel("hyperscale")).active).toBe(true);
    expect(planCoolantPipes(warehouse).active).toBe(false);
    expect(coolantKey(withCooling(warehouse, "liquid"))).not.toBe(coolantKey(withCooling(warehouse, "hybrid")));
  });

  it.each([
    [1, 1],
    [1, 6],
    [2, 4],
    [3, 7],
    [4, 10],
    [5, 5],
    [8, 25],
  ])("connects every slot of a %i x %i grid with one branch pair", (rows, positionsPerRow) => {
    const plan = planCoolantPipes(withCooling(warehouse, "liquid", { rows, positionsPerRow }));
    expect(plan.active).toBe(true);
    expect(plan.slots).toHaveLength(rows * positionsPerRow);
    const { segments } = plan.network;
    const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
    for (const slot of plan.slots) {
      const trunk = plan.trunks[slot.trunk]!;
      for (const [line, x, trunkZ] of [
        ["supply", slot.supplyX, trunk.supplyZ],
        ["return", slot.returnX, trunk.returnZ],
      ] as const) {
        const branches = segments.filter(
          (s) => s.kind === "branch" && s.line === line && s.axis === "z" && near(s.x, x) && near(s.z, (trunkZ + slot.riserZ) / 2) && near(s.length, Math.abs(slot.riserZ - trunkZ)),
        );
        const risers = segments.filter((s) => s.kind === "riser" && s.line === line && near(s.x, x) && near(s.z, slot.riserZ));
        expect(branches, `branch ${line} of slot ${slot.index}`).toHaveLength(1);
        expect(risers, `riser ${line} of slot ${slot.index}`).toHaveLength(1);
      }
    }
  });

  it("runs one supply and one return trunk under every cold aisle, in the open grating strip", () => {
    for (const rows of [1, 2, 3, 4, 7, 8]) {
      const dc = withCooling(warehouse, "liquid", { rows, positionsPerRow: 8 });
      const plan = planCoolantPipes(dc);
      const gaps = new Set(Array.from({ length: rows }, (_, row) => (hallRackFacing(row) === 1 ? row : row - 1)));
      expect(plan.trunks.map((t) => t.gap).sort((a, b) => a - b)).toEqual([...gaps].sort((a, b) => a - b));
      for (const trunk of plan.trunks) {
        // the grated tile row is a cold-aisle floor tile: not under a rack, and the trunk pair sits inside it
        expect(hallFloorZone(dc, 0, trunk.z)).toBe("cold");
        // both pipes (radius 0.045) stay inside the grated tile row
        expect(trunk.supplyZ).toBeLessThan(trunk.returnZ);
        expect(trunk.supplyZ - 0.045).toBeGreaterThanOrEqual(trunk.z - FLOOR_TILE / 2 - 1e-9);
        expect(trunk.returnZ + 0.045).toBeLessThanOrEqual(trunk.z + FLOOR_TILE / 2 + 1e-9);
      }
      for (const slot of plan.slots) {
        // the risers stand in front of the rack, on the aisle side
        expect(Math.sign(slot.riserZ - slot.z)).toBe(hallRackFacing(slot.row));
        expect(Math.abs(slot.ry)).toBe(hallRackFacing(slot.row) === 1 ? 0 : Math.PI);
      }
    }
  });

  it("keeps every pipe under the floor and inside the walls, and layers branches under the trunks", () => {
    for (const spec of ["garage", "warehouse", "hyperscale"]) {
      const dc = withCooling(dcModel(spec), "liquid");
      const { width, depth } = hallDimensions(dc);
      const plan = planCoolantPipes(dc);
      for (const s of plan.network.segments) {
        const half = s.length / 2;
        // extent of the pipe including its radius (a round pipe is `radius` wide across its axis)
        const ext = (axis: "x" | "y" | "z", centre: number) => (s.axis === axis ? half : s.radius);
        const lo = { x: s.x - ext("x", s.x), y: s.y - ext("y", s.y), z: s.z - ext("z", s.z) };
        const hi = { x: s.x + ext("x", s.x), y: s.y + ext("y", s.y), z: s.z + ext("z", s.z) };
        expect(lo.x).toBeGreaterThan(-width / 2);
        expect(hi.x).toBeLessThan(width / 2);
        expect(lo.z).toBeGreaterThan(-depth / 2);
        expect(hi.z).toBeLessThan(depth / 2);
        expect(lo.y).toBeGreaterThanOrEqual(-0.24 - 1e-6); // never below the ground at the bottom of the cut
        expect(hi.y).toBeLessThanOrEqual(0.3 + 0.05); // risers stop at the fittings / CDU stubs
        if (s.kind === "trunk" && s.axis === "x") expect(s.y).toBe(COOLANT_Y.trunk);
        if (s.kind === "branch" && s.axis === "z" && s.y < 0) expect(s.y).toBe(COOLANT_Y.branch);
      }
      expect(COOLANT_Y.branch).toBeLessThan(COOLANT_Y.trunk); // branches pass under the other line's trunk
    }
  });

  it("opens only aisle tiles of the floor (never under a rack) and each opening lines up with the tile grid", () => {
    const dc = withCooling(warehouse, "liquid");
    const floor = new HallFloor(dc);
    const plan = planCoolantPipes(dc);
    const count = floor.setGrates(plan.openings);
    expect(count).toBeGreaterThan(plan.trunks.length * 4);
    expect(floor.grates!.count).toBe(count);
    // every trunk row has grating its whole length: the tile row exists in the floor
    for (const trunk of plan.trunks) {
      const row = floor.tiles.filter((tile) => Math.abs(tile.z - trunk.z) < 1e-6 && tile.x >= trunk.x0 && tile.x <= trunk.x1);
      expect(row.length).toBeGreaterThan(3);
    }
    floor.dispose();
  });

  it("is deterministic", () => {
    const a = planCoolantPipes(withCooling(warehouse, "liquid"));
    const b = planCoolantPipes(withCooling(warehouse, "liquid"));
    expect(a).toEqual(b);
  });
});

describe("riser clearance", () => {
  const clearanceOf = (plan: ReturnType<typeof planCoolantPipes>): { clearance: number; where: string } => {
    const trunkLines = plan.network.segments.filter((seg) => seg.kind === "trunk");
    // every pipe that stands up through the floor: the slot risers and the CDU drops
    const risers = plan.network.segments.filter((seg) => seg.kind === "riser" && seg.y + seg.length / 2 > 0.05);
    let min = Number.POSITIVE_INFINITY;
    let where = "";
    for (const riser of risers) {
      for (const trunk of trunkLines) {
        // distance in plan between the riser's axis and the trunk's axis (a segment in the xz-plane)
        const hx = trunk.axis === "x" ? trunk.length / 2 : 0;
        const hz = trunk.axis === "z" ? trunk.length / 2 : 0;
        const dx = Math.max(Math.abs(riser.x - trunk.x) - hx, 0);
        const dz = Math.max(Math.abs(riser.z - trunk.z) - hz, 0);
        const d = Math.hypot(dx, dz);
        if (d < min) {
          min = d;
          where = `riser (${riser.x.toFixed(2)}, ${riser.z.toFixed(2)}) vs ${trunk.line} ${trunk.axis}-trunk at (${trunk.x.toFixed(2)}, ${trunk.z.toFixed(2)})`;
        }
      }
    }
    return { clearance: min, where };
  };

  it.each([
    [2, 4],
    [4, 10],
    [8, 25],
  ])("keeps every riser clear of the trunks in a %i x %i hall", (rows, positionsPerRow) => {
    const { clearance, where } = clearanceOf(planCoolantPipes(withCooling(warehouse, "liquid", { rows, positionsPerRow })));
    expect(clearance, where).toBeGreaterThanOrEqual(MIN_RISER_CLEARANCE);
  });

  it("keeps the clearance for every grid from 1 x 1 to 12 x 25, and the grating starts on a tile edge before the pipes", () => {
    for (let rows = 1; rows <= 12; rows += 1) {
      for (let positionsPerRow = 1; positionsPerRow <= 25; positionsPerRow += 1) {
        const dc = withCooling(warehouse, "liquid", { rows, positionsPerRow });
        const plan = planCoolantPipes(dc);
        const { clearance, where } = clearanceOf(plan);
        expect(clearance, `${rows}x${positionsPerRow}: ${where}`).toBeGreaterThanOrEqual(MIN_RISER_CLEARANCE);
        const { width } = hallDimensions(dc);
        const cols = Math.ceil(width / FLOOR_TILE);
        for (const trunk of plan.trunks) {
          // openX0 is a tile centre, so its left edge is on the grid, and it is not right of the first pipe
          const index = trunk.openX0 / FLOOR_TILE + (cols - 1) / 2;
          expect(Math.abs(index - Math.round(index)), `${rows}x${positionsPerRow} tile column`).toBeLessThan(1e-6);
          expect(trunk.openX0 - FLOOR_TILE / 2).toBeLessThanOrEqual(trunk.x0 + 1e-6);
          expect(trunk.openX0 - FLOOR_TILE / 2).toBeGreaterThan(trunk.x0 - FLOOR_TILE - 1e-6);
        }
      }
    }
  });
});

describe("coolant layer draw calls", () => {
  it.each([
    ["warehouse", 40],
    ["hyperscale", 200],
  ])("stays at two or three pipe-layer draw calls for a %s hall (%i slots), whatever the rack count", (spec, slots) => {
    const dc = withCooling(dcModel(spec), "liquid");
    const layer = new HallCoolantLayer(planCoolantPipes(dc));
    expect(layer.plan.slots).toHaveLength(slots);
    layer.setOccupancy((i) => i % 3 !== 0);
    expect(countDrawCallsByMaterial(layer.object).total).toBe(3);
    expect(layer.connected.count + layer.capped.count).toBe(slots);
    layer.setOccupancy(() => false);
    expect(countDrawCallsByMaterial(layer.object).total).toBe(2); // pipes + capped valves
    expect(layer.connected.count).toBe(0);
    layer.setOccupancy(() => true);
    expect(countDrawCallsByMaterial(layer.object).total).toBe(2);
    expect(layer.capped.count).toBe(0);
    layer.dispose();
  });
});
