import { describe, expect, it } from "vitest";
import { resolveBounds } from "../../engine/cameraMath";
import { SLOT_PITCH_X, SLOT_PITCH_Z, hallInterior } from "../../render/dimensions";
import {
  HALL_RACK_BASE_Y,
  hallAisleBetween,
  hallBounds,
  hallCellAt,
  hallDimensions,
  hallFloorZone,
  hallRackFacing,
  hallRackYaw,
  hallSlotPosition,
} from "./hallLayout";

const GRIDS = [
  { grid: { rows: 2, positionsPerRow: 4 } },
  { grid: { rows: 4, positionsPerRow: 10 } },
  { grid: { rows: 8, positionsPerRow: 25 } },
  { grid: { rows: 1, positionsPerRow: 1 } },
];

describe("hall slot positions (#135)", () => {
  it("centres the grid on the origin and uses the shared slot pitch", () => {
    const dc = GRIDS[1]!;
    const a = hallSlotPosition(dc, 0, 0);
    const b = hallSlotPosition(dc, 3, 9);
    expect(a.x).toBeCloseTo(-b.x, 9);
    expect(a.z).toBeCloseTo(-b.z, 9);
    expect(hallSlotPosition(dc, 0, 1).x - a.x).toBeCloseTo(SLOT_PITCH_X, 9);
    expect(hallSlotPosition(dc, 1, 0).z - a.z).toBeCloseTo(SLOT_PITCH_Z, 9);
    expect(a.y).toBe(HALL_RACK_BASE_Y);
  });

  it("gives every slot a unique position inside the building interior", () => {
    for (const dc of GRIDS) {
      const { width, depth } = hallInterior(dc.grid.rows, dc.grid.positionsPerRow);
      const seen = new Set<string>();
      for (let r = 0; r < dc.grid.rows; r += 1) {
        for (let p = 0; p < dc.grid.positionsPerRow; p += 1) {
          const pos = hallSlotPosition(dc, r, p);
          expect(Math.abs(pos.x)).toBeLessThan(width / 2);
          expect(Math.abs(pos.z)).toBeLessThan(depth / 2);
          seen.add(`${pos.x.toFixed(3)},${pos.z.toFixed(3)}`);
        }
      }
      expect(seen.size).toBe(dc.grid.rows * dc.grid.positionsPerRow);
    }
  });

  it("hallCellAt inverts hallSlotPosition for every slot and for points inside the cell", () => {
    for (const dc of GRIDS) {
      for (let r = 0; r < dc.grid.rows; r += 1) {
        for (let p = 0; p < dc.grid.positionsPerRow; p += 1) {
          const pos = hallSlotPosition(dc, r, p);
          expect(hallCellAt(dc, pos.x, pos.z)).toEqual({ row: r, position: p });
          expect(hallCellAt(dc, pos.x + SLOT_PITCH_X * 0.49, pos.z - SLOT_PITCH_Z * 0.49)).toEqual({ row: r, position: p });
        }
      }
    }
  });

  it("returns null outside the rack bank", () => {
    const dc = GRIDS[0]!;
    const far = hallSlotPosition(dc, 1, 3);
    expect(hallCellAt(dc, far.x + SLOT_PITCH_X, far.z)).toBeNull();
    expect(hallCellAt(dc, far.x, far.z + SLOT_PITCH_Z)).toBeNull();
    expect(hallCellAt(dc, -50, 0)).toBeNull();
    expect(hallCellAt(dc, Number.NaN, 0)).toBeNull();
  });

  it("alternates rack facing so the aisles alternate cold / hot", () => {
    expect([0, 1, 2, 3].map(hallRackFacing)).toEqual([-1, 1, -1, 1]);
    expect(hallRackYaw(1)).toBe(0);
    expect(hallRackYaw(2)).toBe(Math.PI);
    expect([0, 1, 2].map(hallAisleBetween)).toEqual(["hot", "cold", "hot"]);
  });

  it("classifies the floor between rows by the facing of the nearest row", () => {
    const dc = GRIDS[1]!;
    const row1 = hallSlotPosition(dc, 1, 0);
    const row2 = hallSlotPosition(dc, 2, 0);
    const midCold = (row1.z + row2.z) / 2;
    // rows 1 and 2 face each other → cold aisle between them
    expect(hallFloorZone(dc, 0, midCold)).toBe("cold");
    expect(hallFloorZone(dc, 0, (hallSlotPosition(dc, 0, 0).z + row1.z) / 2)).toBe("hot");
    expect(hallFloorZone(dc, 0, row1.z)).toBe("rack");
    expect(hallFloorZone(dc, hallDimensions(dc).bankWidth / 2 + 0.6, row1.z)).toBe("walkway");
  });

  it("fits the camera bounds around the hall", () => {
    const small = hallBounds(GRIDS[0]!);
    const big = hallBounds(GRIDS[2]!);
    expect(big.defaultDistance).toBeGreaterThan(small.defaultDistance);
    for (const b of [small, big]) {
      expect(b.minDistance).toBeLessThan(b.defaultDistance);
      expect(b.defaultDistance).toBeLessThan(b.maxDistance);
      expect(b.minX).toBeLessThan(b.maxX);
    }
    expect(big.maxX).toBeGreaterThan(hallInterior(8, 25).width / 2);
    expect(hallBounds(null).defaultDistance).toBeGreaterThan(0);
  });

  it("on a phone held upright the whole floor is reachable by zooming out (it used to stop at a 7 m wide slice)", () => {
    const warehouse = { grid: { rows: 4, positionsPerRow: 10 } };
    const bounds = hallBounds(warehouse);
    const phone = resolveBounds(bounds, 390 / 844);
    const halfWidth = (distance: number) => distance * Math.tan((30 * Math.PI) / 360) * (390 / 844);
    const { width, depth } = hallDimensions(warehouse);
    const floorHalfWidthOnScreen = (width + depth) / Math.SQRT2 / 2; // a w×d floor seen at 45° yaw
    expect(halfWidth(phone.maxDistance)).toBeGreaterThanOrEqual(floorHalfWidthOnScreen);
    expect(phone.defaultDistance).toBeGreaterThan(bounds.defaultDistance);
    expect(resolveBounds(bounds, 1.6)).toBe(bounds); // landscape unchanged
  });
});
