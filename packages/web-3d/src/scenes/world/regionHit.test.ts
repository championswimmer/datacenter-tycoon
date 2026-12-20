import { describe, expect, it } from "vitest";
import { LABEL_HALF_WIDTH_PX, LABEL_HEIGHT_PX, LABEL_PAD_PX, MIN_TAP_RADIUS_PX, pickRegionOnScreen, type RegionScreenTarget } from "./regionHit";

const targets: RegionScreenTarget[] = [
  { id: "a", pin: { x: 100, y: 300 }, label: { x: 100, y: 260 } },
  { id: "b", pin: { x: 160, y: 300 }, label: { x: 160, y: 262 } },
  { id: "far", pin: { x: 600, y: 500 }, label: null },
];

describe("region screen hit testing", () => {
  it("selects a region from a tap within the minimum radius of its pin, not only on it", () => {
    expect(pickRegionOnScreen({ x: 100 - MIN_TAP_RADIUS_PX + 2, y: 300 }, [targets[0]!])).toBe("a");
    expect(pickRegionOnScreen({ x: 100, y: 300 + MIN_TAP_RADIUS_PX - 2 }, [targets[0]!])).toBe("a");
    expect(pickRegionOnScreen({ x: 100 + MIN_TAP_RADIUS_PX + 4, y: 300 }, [{ id: "a", pin: { x: 100, y: 300 }, label: null }])).toBeNull();
  });

  it("selects the region when its label is tapped, anywhere in the pill (above the anchor, left and right of it)", () => {
    const only = [{ id: "label-only", pin: null, label: { x: 300, y: 200 } }];
    expect(pickRegionOnScreen({ x: 300, y: 200 - LABEL_HEIGHT_PX / 2 }, only)).toBe("label-only");
    expect(pickRegionOnScreen({ x: 300 - LABEL_HALF_WIDTH_PX + 1, y: 200 - 3 }, only)).toBe("label-only");
    expect(pickRegionOnScreen({ x: 300 + LABEL_HALF_WIDTH_PX + LABEL_PAD_PX - 1, y: 200 - 10 }, only)).toBe("label-only");
    expect(pickRegionOnScreen({ x: 300, y: 200 - LABEL_HEIGHT_PX - LABEL_PAD_PX - 2 }, only)).toBeNull();
    expect(pickRegionOnScreen({ x: 300 + LABEL_HALF_WIDTH_PX + LABEL_PAD_PX + 3, y: 190 }, only)).toBeNull();
  });

  it("picks the nearest target when two regions are both in reach", () => {
    expect(pickRegionOnScreen({ x: 112, y: 300 }, targets)).toBe("a");
    expect(pickRegionOnScreen({ x: 148, y: 300 }, targets)).toBe("b");
  });

  it("returns nothing for a tap in the open ocean, and ignores targets behind the camera", () => {
    expect(pickRegionOnScreen({ x: 350, y: 120 }, targets)).toBeNull();
    expect(pickRegionOnScreen({ x: 10, y: 10 }, [{ id: "behind", pin: null, label: null }])).toBeNull();
    expect(pickRegionOnScreen({ x: 10, y: 10 }, [])).toBeNull();
  });

  it("honours a custom minimum radius", () => {
    expect(pickRegionOnScreen({ x: 100, y: 345 }, [{ id: "a", pin: { x: 100, y: 300 }, label: null }], 50)).toBe("a");
  });
});
