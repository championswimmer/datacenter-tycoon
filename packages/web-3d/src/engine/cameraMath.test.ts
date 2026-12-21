import { describe, expect, it } from "vitest";
import {
  CAMERA_BASE_YAW_DEG,
  CAMERA_FOV_DEG,
  CAMERA_PITCH_DEG,
  NORTH_UP_YAW_DEG,
  baseYawOf,
  clampDistance,
  clampTargetForView,
  clampTargetForFit,
  diagonalViewFit,
  distanceToFitView,
  orthographicHalfExtents,
  resolveBounds,
  yawStepsForDeg,
  clampTarget,
  computeCameraPose,
  damp,
  distanceForZoom,
  distanceToFit,
  groundBasis,
  panDeltaFromDirection,
  panDeltaFromPixels,
  rayGroundHit,
  snapYawDeg,
  visibleHeightAt,
  wrapYawIndex,
  yawDegForSteps,
  zoomForDistance,
  zoomTowardCursor,
} from "./cameraMath.js";
import type { SceneBounds } from "./types.js";

const bounds: SceneBounds = {
  minX: -50,
  maxX: 50,
  minZ: -30,
  maxZ: 30,
  minDistance: 20,
  maxDistance: 200,
  defaultDistance: 100,
};

describe("yaw snapping", () => {
  it("snaps any free yaw onto the 90° grid anchored at the diagonal base", () => {
    for (let deg = -720; deg <= 720; deg += 7.3) {
      const snapped = snapYawDeg(deg);
      expect((snapped - CAMERA_BASE_YAW_DEG) % 90).toBeCloseTo(0, 9);
      expect(Math.abs(snapped - deg)).toBeLessThanOrEqual(45 + 1e-9);
    }
  });

  it("maps step counts to 90° multiples and wraps indices into 0..3", () => {
    for (let steps = -9; steps <= 9; steps += 1) {
      expect((yawDegForSteps(steps) - CAMERA_BASE_YAW_DEG) % 90).toBeCloseTo(0, 9);
      const wrapped = wrapYawIndex(steps);
      expect(wrapped).toBeGreaterThanOrEqual(0);
      expect(wrapped).toBeLessThan(4);
    }
    expect(wrapYawIndex(-1)).toBe(3);
    expect(wrapYawIndex(5)).toBe(1);
  });
});

describe("bounds", () => {
  it("clamps the target into the scene rectangle and distance into its range", () => {
    expect(clampTarget([500, -500], bounds)).toEqual([50, -30]);
    expect(clampTarget([-500, 500], bounds)).toEqual([-50, 30]);
    expect(clampTarget([3, 4], bounds)).toEqual([3, 4]);
    expect(clampDistance(1, bounds)).toBe(20);
    expect(clampDistance(1e6, bounds)).toBe(200);
  });

  it("converts between zoom and distance consistently, clamped by bounds", () => {
    expect(zoomForDistance(50, bounds)).toBe(2);
    expect(distanceForZoom(2, bounds)).toBe(50);
    expect(distanceForZoom(1000, bounds)).toBe(20);
    expect(distanceForZoom(0, bounds)).toBe(200);
  });
});

describe("damp", () => {
  it("approaches the goal frame-rate independently and snaps exactly when close", () => {
    const stepOnce = damp(0, 100, 10, 0.1);
    const stepTwice = damp(damp(0, 100, 10, 0.05), 100, 10, 0.05);
    expect(stepOnce).toBeCloseTo(stepTwice, 9);
    let value = 0;
    for (let i = 0; i < 300; i += 1) value = damp(value, 90, 9, 1 / 60, 0.05);
    expect(value).toBe(90);
  });
});

describe("camera pose", () => {
  it("sits at the requested distance and pitch above the target", () => {
    const pose = computeCameraPose({ target: [0, 0], yawDeg: 45, distance: 100 });
    const [x, y, z] = pose.position;
    expect(Math.hypot(x, y, z)).toBeCloseTo(100, 6);
    expect(y).toBeCloseTo(100 * Math.sin((CAMERA_PITCH_DEG * Math.PI) / 180), 6);
    expect(x).toBeCloseTo(z, 6);
    expect(pose.target).toEqual([0, 0, 0]);
  });

  it("distanceToFit is the inverse of visibleHeightAt", () => {
    expect(visibleHeightAt(distanceToFit(50), CAMERA_FOV_DEG)).toBeCloseTo(50, 6);
  });
});

describe("panning", () => {
  it("dragging right moves the target left in screen space, for every yaw step", () => {
    for (let steps = 0; steps < 4; steps += 1) {
      const yaw = yawDegForSteps(steps);
      const [dx, dz] = panDeltaFromPixels(100, 0, yaw, 100, 800);
      const [kx, kz] = panDeltaFromDirection(-1, 0, yaw, Math.hypot(dx, dz));
      expect(dx).toBeCloseTo(kx, 6);
      expect(dz).toBeCloseTo(kz, 6);
      expect(Math.hypot(dx, dz)).toBeGreaterThan(0);
    }
  });

  it("dragging down moves the target forward (screen-up) and ground-foreshortens by 1/sin(pitch)", () => {
    const yaw = 0; // camera at +z looking toward -z
    const [dx, dz] = panDeltaFromPixels(0, 100, yaw, 100, 800);
    expect(dx).toBeCloseTo(0, 9);
    expect(dz).toBeLessThan(0);
    const [, sideZ] = panDeltaFromPixels(100, 0, 90, 100, 800);
    expect(Math.abs(dz)).toBeCloseTo(Math.abs(sideZ) / Math.sin((CAMERA_PITCH_DEG * Math.PI) / 180), 6);
  });

  it("ignores pans before the viewport has a size", () => {
    expect(panDeltaFromPixels(10, 10, 45, 100, 0)).toEqual([0, 0]);
  });
});

describe("rayGroundHit / zoom toward cursor", () => {
  it("the centre ray hits the target", () => {
    const hit = rayGroundHit({ target: [10, -4], yawDeg: 135, distance: 80, ndc: [0, 0], aspect: 1.6, orthographic: false });
    expect(hit![0]).toBeCloseTo(10, 6);
    expect(hit![1]).toBeCloseTo(-4, 6);
    const ortho = rayGroundHit({ target: [10, -4], yawDeg: 135, distance: 80, ndc: [0, 0], aspect: 1.6, orthographic: true });
    expect(ortho![0]).toBeCloseTo(10, 6);
  });

  it("returns null when the ray points above the horizon", () => {
    expect(rayGroundHit({ target: [0, 0], yawDeg: 45, distance: 50, ndc: [0, 5], aspect: 1, orthographic: false })).toBeNull();
  });

  for (const orthographic of [false, true]) {
    it(`keeps the ground point under the cursor fixed while zooming (${orthographic ? "ortho" : "perspective"})`, () => {
      const goal = { target: [5, 3] as [number, number], yawSteps: 1, distance: 100 };
      const ndc = [0.4, -0.2] as const;
      const aspect = 1.5;
      const before = rayGroundHit({ target: goal.target, yawDeg: yawDegForSteps(1), distance: 100, ndc, aspect, orthographic })!;
      const zoomed = zoomTowardCursor(goal, 2, ndc, aspect, orthographic, bounds);
      expect(zoomed.distance).toBe(50);
      const after = rayGroundHit({ target: zoomed.target, yawDeg: yawDegForSteps(1), distance: zoomed.distance, ndc, aspect, orthographic })!;
      expect(after[0]).toBeCloseTo(before[0], 5);
      expect(after[1]).toBeCloseTo(before[1], 5);
    });
  }

  it("clamps zoom to the bounds and keeps the target inside", () => {
    const goal = { target: [49, 29] as [number, number], yawSteps: 0, distance: 100 };
    const zoomedIn = zoomTowardCursor(goal, 100, [0.9, 0.9], 1, false, bounds);
    expect(zoomedIn.distance).toBe(20);
    expect(zoomedIn.target[0]).toBeLessThanOrEqual(50);
    expect(zoomedIn.target[1]).toBeLessThanOrEqual(30);
    const noCursor = zoomTowardCursor(goal, 0.001, null, 1, false, bounds);
    expect(noCursor.distance).toBe(200);
    expect(noCursor.target).toEqual([49, 29]);
  });
});

describe("per-scene base yaw", () => {
  it("defaults to the 45° diagonal and honours `baseYawDeg` (north-up = 0)", () => {
    expect(baseYawOf(bounds)).toBe(CAMERA_BASE_YAW_DEG);
    expect(baseYawOf({ baseYawDeg: NORTH_UP_YAW_DEG })).toBe(0);
    expect(yawDegForSteps(0)).toBe(45);
    expect(yawDegForSteps(1, 0)).toBe(90);
    expect(yawDegForSteps(-1, 0)).toBe(-90);
    expect(snapYawDeg(40, 0)).toBe(0);
    expect(snapYawDeg(50, 0)).toBe(90);
    expect(yawStepsForDeg(180, 0)).toBe(2);
  });

  it("north-up: the camera is south of the target, screen-up is north (−z) and screen-right is east (+x)", () => {
    const pose = computeCameraPose({ target: [10, 20], yawDeg: NORTH_UP_YAW_DEG, distance: 100 });
    expect(pose.position[0]).toBeCloseTo(10, 9);
    expect(pose.position[2]).toBeGreaterThan(20);
    const basis = groundBasis(NORTH_UP_YAW_DEG);
    expect(basis.right[0]).toBeCloseTo(1, 9);
    expect(basis.right[1]).toBeCloseTo(0, 9);
    expect(basis.forward[0]).toBeCloseTo(0, 9);
    expect(basis.forward[1]).toBeCloseTo(-1, 9);
  });
});

describe("viewport framing", () => {
  const framed: SceneBounds = {
    minX: -120,
    maxX: 120,
    minZ: -60,
    maxZ: 60,
    minDistance: 45,
    maxDistance: 480,
    defaultDistance: 260,
    baseYawDeg: 0,
    yawLocked: true,
    framing: { defaultHalfWidth: 100, maxHalfWidth: 120 },
  };
  const halfWidthAtTarget = (b: SceneBounds, aspect: number) => {
    const hit = rayGroundHit({ target: [0, 0], yawDeg: 0, distance: b.defaultDistance, ndc: [1, 0], aspect, orthographic: false })!;
    return hit[0];
  };

  it("portraitFit: on portrait screens the default shows ~70 % of the half-width and the furthest zoom-out all of it; landscape is untouched", () => {
    const fitted: SceneBounds = { ...bounds, minDistance: 7, maxDistance: 47, defaultDistance: 28, portraitFit: { halfWidth: 9 } };
    expect(resolveBounds(fitted, 1.6)).toBe(fitted);
    const phone = resolveBounds(fitted, 0.46);
    const halfWidthAt = (distance: number, aspect: number) =>
      rayGroundHit({ target: [0, 0], yawDeg: 0, distance, ndc: [1, 0], aspect, orthographic: false })![0];
    expect(halfWidthAt(phone.defaultDistance, 0.46)).toBeCloseTo(9 * 0.7, 1);
    expect(halfWidthAt(phone.maxDistance, 0.46)).toBeGreaterThanOrEqual(9 * 1.09);
    // A desktop-sized default is never shrunk.
    expect(resolveBounds({ ...fitted, defaultDistance: 400, maxDistance: 600 }, 0.46).defaultDistance).toBe(400);
  });

  it("leaves bounds without `framing` untouched", () => {
    expect(resolveBounds(bounds, 0.5)).toBe(bounds);
    expect(resolveBounds(framed, 0)).toBe(framed);
  });

  it("derives the distances from the aspect so the screen's centre line spans the framing width", () => {
    for (const aspect of [390 / 844, 1280 / 800, 2.4]) {
      const resolved = resolveBounds({ ...framed, minDistance: 1 }, aspect);
      expect(halfWidthAtTarget(resolved, aspect)).toBeCloseTo(100, 6);
      expect(resolved.maxDistance).toBeGreaterThanOrEqual(resolved.defaultDistance);
    }
    const narrow = resolveBounds(framed, 390 / 844);
    const wide = resolveBounds(framed, 1280 / 800);
    expect(narrow.defaultDistance).toBeGreaterThan(wide.defaultDistance);
    expect(wide.maxDistance).toBeGreaterThan(wide.defaultDistance);
  });

  it("uses the wider landscape framing on wide screens and blends in from a square viewport", () => {
    const withWide: SceneBounds = { ...framed, minDistance: 1, framing: { defaultHalfWidth: 100, wideDefaultHalfWidth: 130, maxHalfWidth: 140 } };
    expect(halfWidthAtTarget(resolveBounds(withWide, 0.5), 0.5)).toBeCloseTo(100, 6);
    expect(halfWidthAtTarget(resolveBounds(withWide, 1.6), 1.6)).toBeCloseTo(130, 6);
    const mid = halfWidthAtTarget(resolveBounds(withWide, 1.2), 1.2);
    expect(mid).toBeGreaterThan(100);
    expect(mid).toBeLessThan(130);
  });

  it("clamps the target so the view's centre-line footprint stays inside the rectangle", () => {
    const aspect = 1280 / 800;
    const resolved = resolveBounds(framed, aspect);
    const zoomedIn = resolved.defaultDistance / 2;
    const view = { yawDeg: 0, distance: zoomedIn, aspect, orthographic: false };
    const [x] = clampTargetForView([500, 0], resolved, view);
    const edge = rayGroundHit({ target: [x, 0], yawDeg: 0, distance: zoomedIn, ndc: [1, 0], aspect, orthographic: false })![0];
    expect(edge).toBeCloseTo(120, 6);
    const [xl] = clampTargetForView([-500, 0], resolved, view);
    const left = rayGroundHit({ target: [xl, 0], yawDeg: 0, distance: zoomedIn, ndc: [-1, 0], aspect, orthographic: false })![0];
    expect(left).toBeCloseTo(-120, 6);
    // A target already inside is left alone.
    expect(clampTargetForView([3, 4], resolved, view)[0]).toBe(3);
  });

  it("centres the target on an axis where the view is larger than the rectangle", () => {
    const aspect = 390 / 844;
    const resolved = resolveBounds(framed, aspect);
    const view = { yawDeg: 0, distance: resolved.defaultDistance, aspect, orthographic: false };
    // The phone sees far more than 120 units of depth: z is pinned to the rectangle's centre whatever was asked.
    expect(clampTargetForView([0, 50], resolved, view)[1]).toBe(0);
    expect(clampTargetForView([0, -50], resolved, view)[1]).toBe(0);
  });
});

describe("content fit (the district's lot grid)", () => {
  const fitted: SceneBounds = {
    minX: -600,
    maxX: 600,
    minZ: -300,
    maxZ: 300,
    minDistance: 30,
    maxDistance: 380,
    defaultDistance: 135,
    fit: { halfWidth: 500, halfHeight: 380 },
  };

  it("a ground rectangle's diagonal-yaw screen extents: (w+d)/√2 wide, (w+d)/2 tall at 45° pitch, plus the height", () => {
    const fit = diagonalViewFit(1000, 400);
    expect(fit.halfWidth).toBeCloseTo(1400 / Math.SQRT2 / 2, 9);
    expect(fit.halfHeight).toBeCloseTo(1400 / 4, 9);
    expect(diagonalViewFit(1000, 400, 40).halfHeight).toBeCloseTo(1400 / 4 + (40 * Math.cos(Math.PI / 4)) / 2, 9);
  });

  it("the distance that fits the content is the tighter of the height and the width, for any aspect", () => {
    const tall = Math.tan((CAMERA_FOV_DEG * Math.PI) / 360);
    expect(distanceToFitView(fitted.fit!, 1.6)).toBeCloseTo(Math.max(380 / tall, 500 / (tall * 1.6)), 6);
    expect(distanceToFitView(fitted.fit!, 0.46)).toBeCloseTo(500 / (tall * 0.46), 6);
    // At that distance the orthographic frustum holds the content exactly in the tight dimension.
    const { halfWidth, halfHeight } = orthographicHalfExtents(distanceToFitView(fitted.fit!, 0.46), 0.46);
    expect(halfWidth).toBeCloseTo(500, 6);
    expect(halfHeight).toBeGreaterThan(380);
  });

  it("resolves the default AND the furthest zoom-out to the fitting distance; close-up stays the scene's", () => {
    for (const aspect of [1.6, 1, 0.46]) {
      const resolved = resolveBounds(fitted, aspect);
      expect(resolved.defaultDistance).toBeCloseTo(distanceToFitView(fitted.fit!, aspect), 6);
      expect(resolved.maxDistance).toBe(resolved.defaultDistance);
      expect(resolved.minDistance).toBe(30);
    }
    // A tiny scene on a big screen never zooms in past the close-up limit.
    expect(resolveBounds({ ...fitted, fit: { halfWidth: 1, halfHeight: 1 } }, 1.6).maxDistance).toBe(30);
  });

  it("pan room: none at the furthest zoom-out, the whole rectangle from 80 % of the way in", () => {
    const resolved = resolveBounds(fitted, 1.6);
    const far = resolved.maxDistance;
    expect(clampTargetForFit([400, -200], resolved, far)).toEqual([0, 0]);
    const half = clampTargetForFit([400, -200], resolved, far * 0.9);
    expect(half[0]).toBeCloseTo(600 * 0.125, 6);
    expect(half[1]).toBeCloseTo(-300 * 0.125, 6);
    expect(clampTargetForFit([900, -900], resolved, far * 0.2)).toEqual([600, -300]);
    expect(clampTargetForFit([5, 5], resolved, far * 0.2)).toEqual([5, 5]);
    // The view clamp uses it for fit scenes, in both projections, whatever the viewport shape.
    for (const aspect of [1.6, 0.46]) {
      const r = resolveBounds(fitted, aspect);
      const view = { yawDeg: 45, distance: r.maxDistance * 0.1, aspect, orthographic: true };
      expect(clampTargetForView([9999, 9999], r, view)).toEqual([600, 300]);
    }
  });

  it("scenes without `fit` are untouched", () => {
    expect(resolveBounds(bounds, 0.46)).toBe(bounds);
  });
});
