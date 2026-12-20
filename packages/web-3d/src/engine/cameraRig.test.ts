import { PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";
import { CAMERA_BASE_YAW_DEG, yawDegForSteps } from "./cameraMath.js";
import { CameraRig } from "./cameraRig.js";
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
