import { describe, expect, it } from "vitest";
import { hallDimensions } from "./hallLayout";
import { MAX_WALKING_STAFF, aisleZ, planWalkingStaff, seedOf } from "./hallStaff";

const dc = { grid: { rows: 4, positionsPerRow: 10 } };

describe("walking staff plan (#138)", () => {
  it("returns exactly the requested count (capped) and is deterministic", () => {
    expect(planWalkingStaff(dc, "dc-a", 0)).toHaveLength(0);
    expect(planWalkingStaff(dc, "dc-a", 5)).toHaveLength(5);
    expect(planWalkingStaff(dc, "dc-a", 500)).toHaveLength(MAX_WALKING_STAFF);
    expect(planWalkingStaff(dc, "dc-a", 6)).toEqual(planWalkingStaff(dc, "dc-a", 6));
    expect(planWalkingStaff(dc, "dc-a", 6)).not.toEqual(planWalkingStaff(dc, "dc-b", 6));
    expect(seedOf("a")).not.toBe(seedOf("b"));
  });

  it("keeps every walker on an aisle and inside the walls for their whole patrol", () => {
    const { width } = hallDimensions(dc);
    const aisles = Array.from({ length: dc.grid.rows + 1 }, (_, k) => aisleZ(dc.grid.rows, k));
    for (const worker of planWalkingStaff(dc, "dc-a", 40)) {
      expect(aisles.some((z) => Math.abs(z - worker.z) < 1e-9)).toBe(true);
      const half = (worker.patrolX ?? 0) / 2;
      expect(Math.abs(worker.x) + half).toBeLessThan(width / 2);
      expect(worker.speed).toBeGreaterThan(0);
    }
  });
});
