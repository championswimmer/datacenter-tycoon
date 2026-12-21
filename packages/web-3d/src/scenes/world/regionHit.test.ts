import { describe, expect, it } from "vitest";
import { MIN_TAP_RADIUS_PX, pickRegionOnScreen, type RegionScreenTarget } from "./regionHit";

const targets: RegionScreenTarget[] = [
  { id: "a", pin: { x: 100, y: 300 } },
  { id: "b", pin: { x: 160, y: 300 } },
  { id: "far", pin: { x: 600, y: 500 } },
];

describe("region screen hit testing", () => {
  it("selects a region from a tap within the minimum radius of its pin, not only on it", () => {
    expect(pickRegionOnScreen({ x: 100 - MIN_TAP_RADIUS_PX + 2, y: 300 }, [targets[0]!])).toBe("a");
    expect(pickRegionOnScreen({ x: 100, y: 300 + MIN_TAP_RADIUS_PX - 2 }, [targets[0]!])).toBe("a");
    expect(pickRegionOnScreen({ x: 100 + MIN_TAP_RADIUS_PX + 4, y: 300 }, [targets[0]!])).toBeNull();
  });

  it("picks the nearest pin when two regions are both in reach", () => {
    expect(pickRegionOnScreen({ x: 112, y: 300 }, targets)).toBe("a");
    expect(pickRegionOnScreen({ x: 148, y: 300 }, targets)).toBe("b");
  });

  it("returns nothing for a tap in the open ocean, and ignores pins behind the camera", () => {
    expect(pickRegionOnScreen({ x: 350, y: 120 }, targets)).toBeNull();
    expect(pickRegionOnScreen({ x: 10, y: 10 }, [{ id: "behind", pin: null }])).toBeNull();
    expect(pickRegionOnScreen({ x: 10, y: 10 }, [])).toBeNull();
  });

  it("honours a custom minimum radius", () => {
    expect(pickRegionOnScreen({ x: 100, y: 345 }, [targets[0]!], 50)).toBe("a");
  });
});
