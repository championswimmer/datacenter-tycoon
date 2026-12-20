import { describe, expect, it } from "vitest";
import {
  CAMERA_BASE_YAW_DEG,
  CAMERA_FOV_DEG,
  CAMERA_PITCH_DEG,
  clampDistance,
  clampTarget,
  computeCameraPose,
  damp,
  distanceForZoom,
  distanceToFit,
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
