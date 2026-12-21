/**
 * Pure camera math (#91). No three.js objects: everything is plain numbers so it is trivially unit-testable.
 *
 * Conventions: y is up; the camera sits at `target + (sin(yaw)·h, sin(pitch)·d, cos(yaw)·h)` with
 * `h = cos(pitch)·d`, looking at the target. Yaw index 0 is the classic isometric diagonal (45°); every step adds 90°.
 * Increasing yaw moves the camera counter-clockwise as seen from above, i.e. the world appears to turn clockwise.
 */
import type { SceneBounds, ViewFit } from "./types.js";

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

/** Yaw of the world map: camera south of the target looking north, so north is up and west is left. */
export const NORTH_UP_YAW_DEG = 0;

/** The base yaw (yaw index 0) of a scene: `bounds.baseYawDeg`, else the classic 45° diagonal. */
export function baseYawOf(bounds: Pick<SceneBounds, "baseYawDeg">): number {
  return bounds.baseYawDeg ?? CAMERA_BASE_YAW_DEG;
}

/** Yaw in degrees for an (unwrapped) yaw step count. Unwrapped so damping takes the short way round. */
export function yawDegForSteps(steps: number, baseYawDeg = CAMERA_BASE_YAW_DEG): number {
  return baseYawDeg + Math.round(steps) * YAW_STEP_DEG;
}

/** Nearest yaw (degrees) that is on the 90° grid. */
export function snapYawDeg(yawDeg: number, baseYawDeg = CAMERA_BASE_YAW_DEG): number {
  return yawDegForSteps(Math.round((yawDeg - baseYawDeg) / YAW_STEP_DEG), baseYawDeg);
}

/** Yaw step count (unwrapped) of a yaw already on the grid, or the nearest one. */
export function yawStepsForDeg(yawDeg: number, baseYawDeg = CAMERA_BASE_YAW_DEG): number {
  return Math.round((yawDeg - baseYawDeg) / YAW_STEP_DEG);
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

/**
 * Bounds with the viewport-dependent distances resolved (`bounds.framing`): default / max distance are the distances
 * at which the screen's centre line spans the framing half-widths for this aspect. Without `framing` returns `bounds`.
 */
export function resolveBounds(bounds: SceneBounds, aspect: number): SceneBounds {
  const framing = bounds.framing;
  if (!(aspect > 0)) return bounds;
  if (bounds.fit && !framing) {
    const need = Math.max(distanceToFitView(bounds.fit, aspect), bounds.minDistance);
    return { ...bounds, defaultDistance: need, maxDistance: need };
  }
  if (!framing) {
    const fit = bounds.portraitFit;
    if (!fit || aspect >= 1) return bounds;
    const full = fit.halfWidth / (Math.tan((CAMERA_FOV_DEG * DEG) / 2) * aspect);
    const defaultDistance = Math.max(bounds.defaultDistance, full * 0.7);
    return { ...bounds, defaultDistance, maxDistance: Math.max(bounds.maxDistance, full * 1.1, defaultDistance) };
  }
  const perHalfWidth = Math.tan((CAMERA_FOV_DEG * DEG) / 2) * aspect; // half-width at the target per unit distance
  const wide = framing.wideDefaultHalfWidth ?? framing.defaultHalfWidth;
  const halfWidth = framing.defaultHalfWidth + (wide - framing.defaultHalfWidth) * clamp((aspect - 1) / 0.4, 0, 1);
  const defaultDistance = clamp(halfWidth / perHalfWidth, bounds.minDistance, Number.POSITIVE_INFINITY);
  const maxDistance = Math.max(framing.maxHalfWidth / perHalfWidth, defaultDistance);
  return { ...bounds, defaultDistance, maxDistance };
}

export interface ViewClampInput {
  yawDeg: number;
  distance: number;
  aspect: number;
  orthographic: boolean;
}

/**
 * Clamps the target into the scene rectangle. With `bounds.framing` the whole view's centre-line footprint (left/right
 * at mid-screen, top/bottom at mid-width) is kept inside the rectangle; on an axis where the view is larger than the
 * rectangle the target is centred on the rectangle instead (so a portrait phone sees the full map width, never an arbitrary slice).
 */
export function clampTargetForView(target: Vec2, bounds: SceneBounds, view: ViewClampInput): [number, number] {
  if (!bounds.framing && bounds.fit) return clampTargetForFit(target, bounds, view.distance);
  if (!bounds.framing) return clampTarget(target, bounds);
  const at = (ndc: Vec2): [number, number] =>
    rayGroundHit({ target: [0, 0], yawDeg: view.yawDeg, distance: view.distance, ndc, aspect: view.aspect, orthographic: view.orthographic }) ?? [0, 0];
  const left = at([-1, 0]);
  const right = at([1, 0]);
  const top = at([0, 1]);
  const bottom = at([0, -1]);
  const offX = [left[0], right[0], top[0], bottom[0]];
  const offZ = [left[1], right[1], top[1], bottom[1]];
  const axis = (value: number, min: number, max: number, offsets: number[]): number => {
    const lo = min - Math.min(...offsets);
    const hi = max - Math.max(...offsets);
    return lo > hi ? (min + max) / 2 : clamp(value, lo, hi);
  };
  return [axis(target[0], bounds.minX, bounds.maxX, offX), axis(target[1], bounds.minZ, bounds.maxZ, offZ)];
}

/**
 * `bounds.fit` scenes: the target may roam the whole rectangle when zoomed in, and the further out the view, the less
 * room there is, down to none at the furthest zoom-out (which already shows everything). Unlike the footprint rule of
 * `framing` this never depends on the viewport's shape, so on a portrait phone any spot of the rectangle can still be centred.
 * `bounds` must be the resolved ones (`maxDistance` = the distance at which the content fits).
 */
export function clampTargetForFit(target: Vec2, bounds: SceneBounds, distance: number): [number, number] {
  const roam = clamp((1 - distance / Math.max(bounds.maxDistance, 1e-6)) * FIT_ROAM_GAIN, 0, 1);
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const hx = ((bounds.maxX - bounds.minX) / 2) * roam;
  const hz = ((bounds.maxZ - bounds.minZ) / 2) * roam;
  return [clamp(target[0], cx - hx, cx + hx), clamp(target[1], cz - hz, cz + hz)];
}

/** How quickly the pan room opens up when zooming in from a `fit` scene's furthest zoom-out: full room from 80 % of the way in. */
const FIT_ROAM_GAIN = 1.25;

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
  clampFor: (target: [number, number], distance: number) => [number, number] = (target) => clampTarget(target, bounds),
): CameraGoal {
  const yawDeg = yawDegForSteps(goal.yawSteps, baseYawOf(bounds));
  const nextDistance = clampDistance(goal.distance / Math.max(factor, 1e-6), bounds);
  if (!ndc || nextDistance === goal.distance) {
    return { ...goal, distance: nextDistance };
  }
  const ray = { yawDeg, ndc, aspect, orthographic } as const;
  const before = rayGroundHit({ ...ray, target: goal.target, distance: goal.distance });
  const after = rayGroundHit({ ...ray, target: goal.target, distance: nextDistance });
  if (!before || !after) return { ...goal, distance: nextDistance };
  const target = clampFor([goal.target[0] + before[0] - after[0], goal.target[1] + before[1] - after[1]], nextDistance);
  return { target, yawSteps: goal.yawSteps, distance: nextDistance };
}

/** Distance at which a view of `aspect` (width / height) shows `fit` completely (the FOV is the vertical one). */
export function distanceToFitView(fit: ViewFit, aspect: number, fovDeg = CAMERA_FOV_DEG): number {
  const perUnit = Math.tan((fovDeg * DEG) / 2);
  return Math.max(fit.halfHeight / perUnit, fit.halfWidth / (perUnit * Math.max(aspect, 1e-6)));
}

/**
 * What a ground rectangle of `width` (x) by `depth` (z) metres occupies on screen at a diagonal yaw (45° + k·90°, the
 * district and the hall) and the fixed pitch, plus content standing `height` metres above the ground. At a diagonal yaw
 * the rectangle's screen extents are the same for all four yaw steps, so the framing holds through Q/E rotation.
 */
export function diagonalViewFit(width: number, depth: number, height = 0, pitchDeg = CAMERA_PITCH_DEG): ViewFit {
  const diagonal = (width + depth) / Math.SQRT2; // screen-horizontal extent, and the ground extent along the view direction
  return {
    halfWidth: diagonal / 2,
    halfHeight: (diagonal * Math.sin(pitchDeg * DEG) + height * Math.cos(pitchDeg * DEG)) / 2,
  };
}

/** Vertical and horizontal half-extents of the orthographic frustum that matches the perspective framing. */
export function orthographicHalfExtents(distance: number, aspect: number, fovDeg = CAMERA_FOV_DEG): { halfWidth: number; halfHeight: number } {
  const halfHeight = Math.tan((fovDeg * DEG) / 2) * distance;
  return { halfWidth: halfHeight * aspect, halfHeight };
}
