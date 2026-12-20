/**
 * Pure camera math (#91). No three.js objects: everything is plain numbers so it is trivially unit-testable.
 *
 * Conventions: y is up; the camera sits at `target + (sin(yaw)·h, sin(pitch)·d, cos(yaw)·h)` with
 * `h = cos(pitch)·d`, looking at the target. Yaw index 0 is the classic isometric diagonal (45°); every step adds 90°.
 * Increasing yaw moves the camera counter-clockwise as seen from above, i.e. the world appears to turn clockwise.
 */
import type { SceneBounds } from "./types.js";

export const CAMERA_FOV_DEG = 30;
export const CAMERA_PITCH_DEG = 45;
/** Yaw of yaw-index 0: the diagonal view of a square grid. */
export const CAMERA_BASE_YAW_DEG = 45;
export const YAW_STEP_DEG = 90;
export const YAW_STEPS = 4;

const DEG = Math.PI / 180;

export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];

/** Wraps any integer into `0..3`. */
export function wrapYawIndex(index: number): number {
  return ((Math.round(index) % YAW_STEPS) + YAW_STEPS) % YAW_STEPS;
}

/** Yaw in degrees for an (unwrapped) yaw step count. Unwrapped so damping takes the short way round. */
export function yawDegForSteps(steps: number): number {
  return CAMERA_BASE_YAW_DEG + Math.round(steps) * YAW_STEP_DEG;
}

/** Nearest yaw (degrees) that is on the 90° grid. */
export function snapYawDeg(yawDeg: number): number {
  return yawDegForSteps(Math.round((yawDeg - CAMERA_BASE_YAW_DEG) / YAW_STEP_DEG));
}

/** Yaw step count (unwrapped) of a yaw already on the grid, or the nearest one. */
export function yawStepsForDeg(yawDeg: number): number {
  return Math.round((yawDeg - CAMERA_BASE_YAW_DEG) / YAW_STEP_DEG);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Clamps a ground-plane target into the scene rectangle (#91: the camera never leaves the scene). */
export function clampTarget(target: Vec2, bounds: SceneBounds): [number, number] {
  return [clamp(target[0], bounds.minX, bounds.maxX), clamp(target[1], bounds.minZ, bounds.maxZ)];
}

export function clampDistance(distance: number, bounds: SceneBounds): number {
  return clamp(distance, bounds.minDistance, bounds.maxDistance);
}

/** Zoom is expressed relative to the scene's default distance: `zoom = defaultDistance / distance`. */
export function zoomForDistance(distance: number, bounds: SceneBounds): number {
  return bounds.defaultDistance / distance;
}

export function distanceForZoom(zoom: number, bounds: SceneBounds): number {
  return clampDistance(bounds.defaultDistance / Math.max(zoom, 1e-6), bounds);
}

/**
 * Exponential damping: frame-rate independent approach of `current` toward `goal`. Snaps exactly onto the goal once
 * within `epsilon`, so a settled camera sits on a precise 90° step rather than 89.9999°.
 */
export function damp(current: number, goal: number, lambda: number, dt: number, epsilon = 1e-3): number {
  const diff = goal - current;
  if (Math.abs(diff) <= epsilon) return goal;
  return goal - diff * Math.exp(-lambda * Math.max(dt, 0));
}

export interface CameraPoseInput {
  /** Ground target (x, z). */
  target: Vec2;
  yawDeg: number;
  pitchDeg?: number;
  distance: number;
}

export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

export function computeCameraPose(input: CameraPoseInput): CameraPose {
  const yaw = input.yawDeg * DEG;
  const pitch = (input.pitchDeg ?? CAMERA_PITCH_DEG) * DEG;
  const horizontal = Math.cos(pitch) * input.distance;
  const [tx, tz] = input.target;
  return {
    position: [tx + Math.sin(yaw) * horizontal, Math.sin(pitch) * input.distance, tz + Math.cos(yaw) * horizontal],
    target: [tx, 0, tz],
  };
}

/** Ground-plane unit vectors for a yaw: `right` is screen-right, `forward` is screen-up (into the screen). */
export function groundBasis(yawDeg: number): { right: [number, number]; forward: [number, number] } {
  const yaw = yawDeg * DEG;
  return {
    right: [Math.cos(yaw), -Math.sin(yaw)],
    forward: [-Math.sin(yaw), -Math.cos(yaw)],
  };
}

/** Height (world units, perpendicular to the view) visible at `distance` for the vertical FOV. */
export function visibleHeightAt(distance: number, fovDeg = CAMERA_FOV_DEG): number {
  return 2 * distance * Math.tan((fovDeg * DEG) / 2);
}

/** Distance at which a vertical extent of `height` world units fills the viewport. */
export function distanceToFit(height: number, fovDeg = CAMERA_FOV_DEG): number {
  return height / 2 / Math.tan((fovDeg * DEG) / 2);
}

/**
 * Ground-plane displacement of the target for a drag of `(dxPx, dyPx)` screen pixels, so the point under the cursor
 * follows the pointer (dragging right moves the world right, i.e. the target left).
 */
export function panDeltaFromPixels(
  dxPx: number,
  dyPx: number,
  yawDeg: number,
  distance: number,
  viewportHeightPx: number,
  fovDeg = CAMERA_FOV_DEG,
  pitchDeg = CAMERA_PITCH_DEG,
): [number, number] {
  if (viewportHeightPx <= 0) return [0, 0];
  const unitsPerPixel = visibleHeightAt(distance, fovDeg) / viewportHeightPx;
  const { right, forward } = groundBasis(yawDeg);
  // Screen-up is foreshortened by sin(pitch) on the ground plane.
  const upScale = 1 / Math.sin(pitchDeg * DEG);
  const sx = -dxPx * unitsPerPixel;
  const sy = dyPx * unitsPerPixel * upScale; // dragging down moves the world down => target moves "forward"
  return [right[0] * sx + forward[0] * sy, right[1] * sx + forward[1] * sy];
}

/**
 * Ground-plane displacement for a keyboard pan: `(right, up)` in -1..1 screen-relative units, scaled by `amount`
 * world units.
 */
export function panDeltaFromDirection(right: number, up: number, yawDeg: number, amount: number): [number, number] {
  const basis = groundBasis(yawDeg);
  return [
    (basis.right[0] * right + basis.forward[0] * up) * amount,
    (basis.right[1] * right + basis.forward[1] * up) * amount,
  ];
}

export interface RayInput {
  target: Vec2;
  yawDeg: number;
  distance: number;
  /** Normalised device coordinates of the cursor: x right, y up, both −1..1. */
  ndc: Vec2;
  aspect: number;
  orthographic: boolean;
  fovDeg?: number;
  pitchDeg?: number;
}

/** Where the cursor ray meets the ground plane (y = 0), or null if it points at/above the horizon. */
export function rayGroundHit(input: RayInput): [number, number] | null {
  const fov = input.fovDeg ?? CAMERA_FOV_DEG;
  const pitch = input.pitchDeg ?? CAMERA_PITCH_DEG;
  const pose = computeCameraPose({ target: input.target, yawDeg: input.yawDeg, pitchDeg: pitch, distance: input.distance });
  const [px, py, pz] = pose.position;
  // Camera basis.
  let fx = pose.target[0] - px;
  let fy = pose.target[1] - py;
  let fz = pose.target[2] - pz;
  const fl = Math.hypot(fx, fy, fz);
  fx /= fl;
  fy /= fl;
  fz /= fl;
  // right = forward × worldUp(0,1,0)
  let rx = -fz;
  let rz = fx;
  const rl = Math.hypot(rx, rz);
  rx /= rl;
  rz /= rl;
  // up = right × forward
  const ux = -fy * rz;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy;
  const halfH = Math.tan((fov * DEG) / 2);
  const [nx, ny] = input.ndc;

  let ox = px;
  let oy = py;
  let oz = pz;
  let dx = fx;
  let dy = fy;
  let dz = fz;
  if (input.orthographic) {
    const h = halfH * input.distance;
    const w = h * input.aspect;
    ox += rx * nx * w + ux * ny * h;
    oy += uy * ny * h;
    oz += rz * nx * w + uz * ny * h;
  } else {
    const w = halfH * input.aspect;
    dx = fx + rx * nx * w + ux * ny * halfH;
    dy = fy + uy * ny * halfH;
    dz = fz + rz * nx * w + uz * ny * halfH;
  }
  if (dy >= -1e-9) return null;
  const t = -oy / dy;
  return [ox + dx * t, oz + dz * t];
}

export interface CameraGoal {
  target: [number, number];
  /** Unwrapped yaw step count. */
  yawSteps: number;
  distance: number;
}

/**
 * Zoom toward the cursor: change the distance, then shift the target so the ground point under the cursor stays
 * under the cursor. Falls back to a plain centre zoom when the cursor ray misses the ground.
 */
export function zoomTowardCursor(
  goal: CameraGoal,
  factor: number,
  ndc: Vec2 | null,
  aspect: number,
  orthographic: boolean,
  bounds: SceneBounds,
): CameraGoal {
  const yawDeg = yawDegForSteps(goal.yawSteps);
  const nextDistance = clampDistance(goal.distance / Math.max(factor, 1e-6), bounds);
  if (!ndc || nextDistance === goal.distance) {
    return { ...goal, distance: nextDistance };
  }
  const ray = { yawDeg, ndc, aspect, orthographic } as const;
  const before = rayGroundHit({ ...ray, target: goal.target, distance: goal.distance });
  const after = rayGroundHit({ ...ray, target: goal.target, distance: nextDistance });
  if (!before || !after) return { ...goal, distance: nextDistance };
  const target = clampTarget(
    [goal.target[0] + before[0] - after[0], goal.target[1] + before[1] - after[1]],
    bounds,
  );
  return { target, yawSteps: goal.yawSteps, distance: nextDistance };
}

/** Vertical and horizontal half-extents of the orthographic frustum that matches the perspective framing. */
export function orthographicHalfExtents(distance: number, aspect: number, fovDeg = CAMERA_FOV_DEG): { halfWidth: number; halfHeight: number } {
  const halfHeight = Math.tan((fovDeg * DEG) / 2) * distance;
  return { halfWidth: halfHeight * aspect, halfHeight };
}
