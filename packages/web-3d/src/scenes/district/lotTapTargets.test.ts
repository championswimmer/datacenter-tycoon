import { describe, expect, it } from "vitest";
import { chooseLotOnScreen, lotScreenSizePerMetre, tapFriendlyFit, MIN_LOT_TAP_PX, type PixelBox, type ScreenLotTarget } from "./lotTapTargets";

const LOT = { minX: 0, maxX: 128, minZ: 0, maxZ: 80 };

describe("lot tap targets", () => {
  it("a lot's screen box at the fixed diagonal view is (w + d) / √2 wide and sin(45°) of that tall", () => {
    const size = lotScreenSizePerMetre(LOT);
    expect(size.width).toBeCloseTo(208 / Math.SQRT2, 6);
    expect(size.height).toBeCloseTo(size.width * Math.SQRT1_2, 6);
  });

  it("frames so a lot is exactly 44 px on a screen where the whole grid is smaller, and does nothing where it is big enough", () => {
    // Whole grid (≈ 1.1 km of screen width) on a 390 px phone is ≈ 0.33 px/m: a lot is ≈ 35 px tall.
    const gridFit = { halfWidth: 590, halfHeight: 640 };
    const viewport = { width: 390, height: 844 };
    const fit = tapFriendlyFit({ viewport, gridFit, lot: LOT })!;
    expect(fit).not.toBeNull();
    const scale = viewport.height / (2 * fit.halfHeight);
    expect(scale * lotScreenSizePerMetre(LOT).height).toBeCloseTo(MIN_LOT_TAP_PX, 6);
    // The fit has the viewport's aspect, so the width agrees with the height.
    expect(viewport.width / (2 * fit.halfWidth)).toBeCloseTo(scale, 9);
    expect(fit.halfWidth).toBeLessThan(gridFit.halfWidth);
    // A desktop: 1280x800 shows 0.86 px/m, a lot is ~90 px.
    expect(tapFriendlyFit({ viewport: { width: 1280, height: 800 }, gridFit: { halfWidth: 740, halfHeight: 460 }, lot: LOT })).toBeNull();
    // No viewport yet: leave the framing alone.
    expect(tapFriendlyFit({ viewport: { width: 0, height: 0 }, gridFit, lot: LOT })).toBeNull();
  });

  describe("chooseLotOnScreen", () => {
    const pick = (id: string): ScreenLotTarget["pick"] => ({ kind: "freeLot", lotId: id, distance: 0 });
    const rect = (x: number): ScreenLotTarget["rect"] => ({ minX: x, maxX: x + 10, minZ: 0, maxZ: 10 });
    const targets: ScreenLotTarget[] = [{ pick: pick("a"), rect: rect(0) }, { pick: pick("b"), rect: rect(20) }];
    // Two 50 × 35 px lots whose centres are 40 px apart on screen.
    const boxes: PixelBox[] = [
      { left: 100, right: 150, top: 100, bottom: 135 },
      { left: 140, right: 190, top: 120, bottom: 155 },
    ];

    it("prefers the lot the finger's ground point is in", () => {
      expect(chooseLotOnScreen({ x: 145, y: 128 }, { x: 25, z: 5 }, targets, boxes)).toEqual(pick("b"));
      expect(chooseLotOnScreen({ x: 145, y: 128 }, { x: 5, z: 5 }, targets, boxes)).toEqual(pick("a"));
    });

    it("else takes the nearest lot whose box, grown to 44 px, holds the tap", () => {
      // 4 px above lot a's box: inside its grown box (44 tall) but not b's.
      expect(chooseLotOnScreen({ x: 125, y: 96 }, { x: -30, z: 5 }, targets, boxes)).toEqual(pick("a"));
      // Where both grown boxes hold it, the nearer centre wins.
      expect(chooseLotOnScreen({ x: 150, y: 140 }, null, targets, boxes)).toEqual(pick("b"));
      // Far from everything.
      expect(chooseLotOnScreen({ x: 400, y: 400 }, null, targets, boxes)).toBeNull();
    });

    it("does nothing when lots are big enough already (a laptop), but still helps at exactly 44 px (the phone framing)", () => {
      const big: PixelBox[] = boxes.map((b) => ({ left: b.left, right: b.left + 120, top: b.top, bottom: b.top + 90 }));
      const exact: PixelBox[] = boxes.map((b) => ({ left: b.left, right: b.left + 60, top: b.top, bottom: b.top + 44 }));
      expect(chooseLotOnScreen({ x: 125, y: 96 }, { x: 5, z: 5 }, targets, exact)).toEqual(pick("a"));
      expect(chooseLotOnScreen({ x: 125, y: 96 }, { x: 5, z: 5 }, targets, big)).toBeNull();
    });
  });
});
