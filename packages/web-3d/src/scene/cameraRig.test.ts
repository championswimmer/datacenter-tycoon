import { describe, expect, it } from "vitest";
import { computeIsoCameraPose, distanceToFit, ISO_FOV_DEG } from "./cameraRig.js";

describe("computeIsoCameraPose", () => {
  it("places the camera at the requested distance and pitch above the target", () => {
    const pose = computeIsoCameraPose({ target: [0, 0, 0], yawDeg: 45, pitchDeg: 45, distance: 100 });
    const [x, y, z] = pose.position;
    expect(Math.hypot(x, y, z)).toBeCloseTo(100, 6);
    expect(y).toBeCloseTo(100 * Math.sin(Math.PI / 4), 6);
    // Yaw 45° => equal offsets on x and z.
    expect(x).toBeCloseTo(z, 6);
  });

  it("offsets from a non-origin target", () => {
    const pose = computeIsoCameraPose({ target: [10, 2, -5], yawDeg: 0, pitchDeg: 30, distance: 20 });
    expect(pose.target).toEqual([10, 2, -5]);
    expect(pose.position[0]).toBeCloseTo(10, 6);
    expect(pose.position[1]).toBeCloseTo(2 + 10, 6);
    expect(pose.position[2]).toBeCloseTo(-5 + Math.cos(Math.PI / 6) * 20, 6);
  });
});

describe("distanceToFit", () => {
  it("is consistent with the vertical FOV", () => {
    const d = distanceToFit(50);
    expect(2 * d * Math.tan((ISO_FOV_DEG * Math.PI) / 360)).toBeCloseTo(50, 6);
  });
});
