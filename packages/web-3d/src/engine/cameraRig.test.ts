import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { CAMERA_BASE_YAW_DEG, NORTH_UP_YAW_DEG, yawDegForSteps } from "./cameraMath.js";
import { CAMERA_FAR_ORTHOGRAPHIC, CameraRig } from "./cameraRig.js";
import type { SceneBounds } from "./types.js";

const bounds: SceneBounds = {
  minX: -40,
  maxX: 40,
  minZ: -20,
  maxZ: 20,
  minDistance: 20,
  maxDistance: 200,
  defaultDistance: 100,
};

function settle(rig: CameraRig, maxFrames = 1200): number {
  let frames = 0;
  while (rig.update(1 / 60) && frames < maxFrames) frames += 1;
  return frames;
}

function makeRig() {
  const rig = new CameraRig(bounds);
  rig.setViewport(1200, 800);
  rig.update(0);
  return rig;
}

describe("CameraRig", () => {
  it("starts perspective at ~30° FOV looking at the scene centre from the default diagonal", () => {
    const rig = makeRig();
    expect(rig.camera).toBeInstanceOf(PerspectiveCamera);
    expect(rig.perspective.fov).toBe(30);
    expect(rig.getState().target).toEqual([0, 0]);
    expect(rig.yawDeg).toBe(CAMERA_BASE_YAW_DEG);
    expect(rig.perspective.position.y).toBeGreaterThan(0);
  });

  it("always lands on a 90° step after rotation, whatever the sequence", () => {
    const rig = makeRig();
    const sequence = [1, 1, -1, 1, 1, 1, -1, -1, -1, -1, 1];
    for (const step of sequence) {
      rig.rotateSteps(step);
      settle(rig);
      expect((rig.yawDeg - CAMERA_BASE_YAW_DEG) % 90).toBeCloseTo(0, 9);
      expect(rig.yawDeg).toBe(yawDegForSteps(rig.goalYawSteps));
    }
    expect(rig.yawIndex).toBeGreaterThanOrEqual(0);
    expect(rig.yawIndex).toBeLessThan(4);
  });

  it("rotates smoothly (damped) rather than jumping, and reports animating until settled", () => {
    const rig = makeRig();
    rig.rotateSteps(1);
    expect(rig.update(1 / 60)).toBe(true);
    expect(rig.yawDeg).toBeGreaterThan(CAMERA_BASE_YAW_DEG);
    expect(rig.yawDeg).toBeLessThan(CAMERA_BASE_YAW_DEG + 90);
    settle(rig);
    expect(rig.isAnimating()).toBe(false);
    expect(rig.update(1 / 60)).toBe(false);
  });

  it("clamps the target to the scene bounds for pans and key pans", () => {
    const rig = makeRig();
    rig.panByPixels(-100000, 100000);
    rig.panByDirection(1, 1, 1e6);
    settle(rig);
    const [x, z] = rig.getState().target;
    expect(x).toBeGreaterThanOrEqual(bounds.minX);
    expect(x).toBeLessThanOrEqual(bounds.maxX);
    expect(z).toBeGreaterThanOrEqual(bounds.minZ);
    expect(z).toBeLessThanOrEqual(bounds.maxZ);
  });

  it("clamps zoom to the scene's distance range", () => {
    const rig = makeRig();
    rig.zoomBy(1e6);
    settle(rig);
    expect(rig.getState().distance).toBe(bounds.minDistance);
    rig.zoomBy(1e-6);
    settle(rig);
    expect(rig.getState().distance).toBe(bounds.maxDistance);
  });

  it("round-trips the per-scene view (yaw index + zoom) and clamps restored zoom", () => {
    const rig = makeRig();
    rig.applyView({ yawIndex: 3, zoom: 2 }, { snap: true });
    expect(rig.getView()).toEqual({ yawIndex: 3, zoom: 2 });
    rig.applyView({ yawIndex: 9, zoom: 1e9 }, { snap: true });
    expect(rig.getView().yawIndex).toBe(1);
    expect(rig.getView().zoom).toBe(bounds.defaultDistance / bounds.minDistance);
    rig.applyView({ yawIndex: 0, zoom: Number.NaN }, { snap: true });
    expect(rig.getView().zoom).toBe(1);
  });

  it("re-clamps when switching to smaller bounds and can reset to the new centre", () => {
    const rig = makeRig();
    rig.setTarget([40, 20], { snap: true });
    const small: SceneBounds = { ...bounds, minX: -5, maxX: 5, minZ: -5, maxZ: 5 };
    rig.setBounds(small, { snap: true });
    expect(rig.getState().target).toEqual([5, 5]);
    rig.setBounds(small, { reset: true, snap: true });
    expect(rig.getState().target).toEqual([0, 0]);
    expect(rig.getState().distance).toBe(100);
  });

  it("switches to an orthographic camera that keeps the perspective framing", () => {
    const rig = makeRig();
    rig.setProjection("orthographic");
    expect(rig.camera).toBe(rig.orthographic);
    const halfHeight = (rig.orthographic.top - rig.orthographic.bottom) / 2;
    expect(halfHeight).toBeCloseTo(100 * Math.tan((15 * Math.PI) / 180), 6);
    expect(rig.orthographic.right / rig.orthographic.top).toBeCloseTo(1.5, 6);
    rig.setProjection("perspective");
    expect(rig.camera).toBe(rig.perspective);
  });

  it("applies a transition dolly without changing the goal", () => {
    const rig = makeRig();
    const base = rig.perspective.position.length();
    rig.setDolly(0.5);
    rig.update(0);
    expect(rig.perspective.position.length()).toBeCloseTo(base * 0.5, 6);
    expect(rig.distanceGoal).toBe(100);
    rig.setDolly(1);
    rig.update(0);
    expect(rig.perspective.position.length()).toBeCloseTo(base, 6);
  });

  it("zooms toward the cursor by moving the target", () => {
    const rig = makeRig();
    rig.zoomBy(2, [0.8, 0.5]);
    expect(rig.targetGoal[0]).not.toBe(0);
    expect(rig.distanceGoal).toBe(50);
  });

  it("setYawIndex takes the shortest way round", () => {
    const rig = makeRig();
    rig.setYawIndex(3);
    expect(rig.goalYawSteps).toBe(-1);
    rig.setYawIndex(0);
    expect(rig.goalYawSteps).toBe(0);
  });

  it("normaliseYaw keeps the unwrapped counter small once settled", () => {
    const rig = makeRig();
    rig.rotateSteps(9);
    settle(rig);
    rig.normaliseYaw();
    expect(rig.goalYawSteps).toBe(1);
    expect(rig.yawDeg).toBe(yawDegForSteps(1));
  });
});

const northUp: SceneBounds = {
  minX: -120,
  maxX: 120,
  minZ: -60,
  maxZ: 60,
  minDistance: 45,
  maxDistance: 480,
  defaultDistance: 260,
  baseYawDeg: NORTH_UP_YAW_DEG,
  yawLocked: true,
  framing: { defaultHalfWidth: 118, wideDefaultHalfWidth: 128, maxHalfWidth: 120 },
};

/** Screen position (NDC) of a ground point. */
function ndcOf(rig: CameraRig, x: number, z: number): Vector3 {
  rig.camera.updateMatrixWorld();
  return new Vector3(x, 0, z).project(rig.camera);
}

describe("CameraRig per-scene base yaw", () => {
  it("scenes without `baseYawDeg` keep the diagonal base and 90° steps (district / hall)", () => {
    const rig = makeRig();
    expect(rig.yawDeg).toBe(45);
    expect(rig.yawLocked).toBe(false);
    rig.rotateSteps(1);
    settle(rig);
    expect(rig.yawDeg).toBe(135);
    rig.rotateSteps(2);
    settle(rig);
    expect(rig.yawDeg).toBe(315);
    expect(rig.yawIndex).toBe(3);
  });

  it("honours a scene's `baseYawDeg`: index 0 sits on it and 90° steps are relative to it", () => {
    const rig = new CameraRig({ ...bounds, baseYawDeg: 0 });
    rig.setViewport(1200, 800);
    expect(rig.yawDeg).toBe(0);
    rig.rotateSteps(1);
    settle(rig);
    expect(rig.yawDeg).toBe(90);
    expect(rig.yawIndex).toBe(1);
    expect(rig.getView().yawIndex).toBe(1);
    rig.rotateSteps(8);
    settle(rig);
    rig.normaliseYaw();
    expect(rig.yawDeg).toBe(90);
  });

  it("world (north-up, locked): Q/E, twist and a stored yaw are all ignored", () => {
    const rig = new CameraRig(northUp);
    rig.setViewport(1280, 800);
    rig.setBounds(northUp, { reset: true, snap: true });
    expect(rig.yawLocked).toBe(true);
    expect(rig.yawDeg).toBe(0);
    rig.rotateSteps(1);
    rig.rotateSteps(-3);
    rig.setYawIndex(2);
    expect(rig.update(1 / 60)).toBe(false);
    expect(rig.yawDeg).toBe(0);
    expect(rig.goalYawSteps).toBe(0);
    rig.applyView({ yawIndex: 3, zoom: 1 }, { snap: true });
    expect(rig.yawDeg).toBe(0);
    expect(rig.getView().yawIndex).toBe(0);
  });

  it("north is at the top of the screen and west on the left in the world", () => {
    const rig = new CameraRig(northUp);
    rig.setViewport(1280, 800);
    rig.update(0);
    const north = ndcOf(rig, 0, -30);
    const south = ndcOf(rig, 0, 30);
    const west = ndcOf(rig, -30, 0);
    const east = ndcOf(rig, 30, 0);
    expect(north.y).toBeGreaterThan(south.y);
    expect(west.x).toBeLessThan(east.x);
    // Straight north-up: a vertical line on the map stays vertical on screen, not skewed like the 45° diagonal.
    expect(north.x).toBeCloseTo(south.x, 9);
    expect(west.y).toBeCloseTo(east.y, 9);
    // And the pitch is still the 45° tilt (the world stays 3D).
    expect(rig.perspective.position.y).toBeCloseTo(rig.getState().distance * Math.sin(Math.PI / 4), 6);
  });

  it("a locked scene that follows an unlocked one lands on its base yaw; the unlocked one is restored afterwards", () => {
    const rig = makeRig();
    rig.rotateSteps(1);
    settle(rig);
    rig.setBounds(northUp, { reset: true, snap: true });
    expect(rig.yawDeg).toBe(0);
    expect(rig.goalYawSteps).toBe(0);
    rig.setBounds(bounds, { reset: true, snap: true });
    rig.applyView({ yawIndex: 2, zoom: 1 }, { snap: true });
    expect(rig.yawDeg).toBe(yawDegForSteps(2));
  });
});

describe("CameraRig world framing", () => {
  it("keeps the relative zoom through a viewport resize and re-derives the default distance", () => {
    const rig = new CameraRig(northUp);
    rig.setViewport(1280, 800);
    rig.setBounds(northUp, { reset: true, snap: true });
    const desktop = rig.distanceGoal;
    rig.zoomBy(2);
    expect(rig.zoom).toBeCloseTo(2, 6);
    rig.setViewport(390, 844);
    expect(rig.zoom).toBeCloseTo(2, 6);
    expect(rig.resolvedBounds.defaultDistance).toBeGreaterThan(desktop);
  });

  it("never pans, zooms or restores outside the map", () => {
    const rig = new CameraRig(northUp);
    rig.setViewport(1280, 800);
    rig.setBounds(northUp, { reset: true, snap: true });
    rig.zoomBy(3);
    rig.panByPixels(-1e6, 1e6);
    rig.panByDirection(1, 1, 1e6);
    settle(rig);
    const edge = (ndcX: number) => {
      rig.camera.updateMatrixWorld();
      const [x, y] = [ndcX, 0];
      const v = new Vector3(x, y, 0.5).unproject(rig.camera);
      const dir = v.sub(rig.camera.position).normalize();
      const t = -rig.camera.position.y / dir.y;
      return rig.camera.position.x + dir.x * t;
    };
    expect(edge(1)).toBeLessThanOrEqual(120.001);
    expect(edge(-1)).toBeGreaterThanOrEqual(-120.001);
    rig.zoomBy(1e-6, [0.9, 0.9]);
    settle(rig);
    expect(rig.getState().distance).toBeCloseTo(rig.resolvedBounds.maxDistance, 6);
    // Zoomed all the way out, the 240-unit-wide map fills the screen width: nothing left to pan.
    rig.panByPixels(500, 0);
    settle(rig);
    expect(Math.abs(rig.getState().target[0])).toBeLessThan(1e-6);
  });
});

describe("CameraRig under prefers-reduced-motion (#160)", () => {
  it("jumps to the goal instead of easing, for pan, zoom and rotation", () => {
    const rig = makeRig();
    rig.setReducedMotion(true);
    rig.rotateSteps(1);
    expect(rig.update(1 / 60)).toBe(false);
    expect(rig.isAnimating()).toBe(false);
    expect(rig.yawDeg).toBe(yawDegForSteps(rig.goalYawSteps));
    rig.zoomBy(1.5);
    rig.update(1 / 60);
    expect(rig.getState().distance).toBeCloseTo(rig.distanceGoal, 9);
  });

  it("eases again once the preference is off", () => {
    const rig = makeRig();
    rig.setReducedMotion(true);
    rig.setReducedMotion(false);
    rig.rotateSteps(1);
    expect(rig.update(1 / 60)).toBe(true);
  });
});

describe("content-fit scenes (the district)", () => {
  const fitBounds: SceneBounds = {
    minX: -600,
    maxX: 600,
    minZ: -300,
    maxZ: 300,
    minDistance: 30,
    maxDistance: 380,
    defaultDistance: 135,
    fit: { halfWidth: 560, halfHeight: 400 },
  };

  it("derives its distances from the viewport, keeps the relative zoom through a resize, and sees the content on a narrow phone", () => {
    const rig = new CameraRig(fitBounds, "orthographic");
    rig.setViewport(1440, 900);
    rig.setBounds(fitBounds, { reset: true, snap: true });
    const desktop = rig.resolvedBounds.maxDistance;
    expect(rig.distanceGoal).toBeCloseTo(desktop, 6);
    rig.zoomBy(4);
    rig.setViewport(390, 844);
    expect(rig.resolvedBounds.maxDistance).toBeGreaterThan(desktop * 2);
    expect(rig.zoom).toBeCloseTo(4, 6);
    // The orthographic far plane reaches a phone's whole-content distance (the perspective world camera keeps the shorter one).
    expect(rig.resolvedBounds.maxDistance * 1.5).toBeLessThan(CAMERA_FAR_ORTHOGRAPHIC);
    expect(rig.orthographic.far).toBe(CAMERA_FAR_ORTHOGRAPHIC);
    expect(rig.perspective.far).toBeLessThan(CAMERA_FAR_ORTHOGRAPHIC);
  });

  it("re-resolves after the scene changed its bounds in place, and frames a point at the distance that fits what the scene asked for", () => {
    const live: SceneBounds = { ...fitBounds };
    delete live.fit; // before the layout exists the scene only has its fallback distances
    const rig = new CameraRig(live, "orthographic");
    rig.setViewport(1440, 900);
    rig.setBounds(live, { reset: true, snap: true });
    expect(rig.resolvedBounds.maxDistance).toBe(380);
    live.fit = fitBounds.fit!;
    rig.refreshBounds();
    expect(rig.resolvedBounds.maxDistance).toBeGreaterThan(1000);
    rig.frame([100, -50], { halfWidth: 80, halfHeight: 60 }, { snap: true });
    expect(rig.getState().target).toEqual([100, -50]);
    const half = rig.getState().distance * Math.tan((30 * Math.PI) / 360);
    expect(half).toBeCloseTo(60, 6); // height-limited on a landscape screen: the screen is exactly 60 tall
    // A request wider than the scene allows is clamped to the furthest zoom-out; a zoom-less focus keeps the zoom.
    rig.frame([0, 0], { halfWidth: 1e6, halfHeight: 1e6 }, { snap: true });
    expect(rig.atFurthestZoom).toBe(true);
    const keep = rig.distanceGoal;
    rig.frame([10, 10], undefined, { snap: true });
    expect(rig.distanceGoal).toBe(keep);
  });
});
