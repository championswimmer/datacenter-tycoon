/**
 * Camera rig (#91): near-isometric perspective (≈30° FOV, 45° pitch) with yaw snapped to 90° steps, damped pan / zoom /
 * rotation, per-scene bounds and an optional orthographic projection. All maths is in `cameraMath.ts`; this class only
 * holds the goal + current state and writes it onto two three.js cameras.
 *
 * The rig is plain TypeScript and never touches React. `update(dt)` returns `true` while it is still animating so the
 * host keeps requesting frames (and stops when settled — `frameloop="demand"`).
 */
import { OrthographicCamera, PerspectiveCamera } from "three";
import {
  CAMERA_FOV_DEG,
  CAMERA_PITCH_DEG,
  baseYawOf,
  clampDistance,
  clampTargetForView,
  computeCameraPose,
  damp,
  distanceForZoom,
  distanceToFitView,
  orthographicHalfExtents,
  panDeltaFromDirection,
  panDeltaFromPixels,
  resolveBounds,
  wrapYawIndex,
  yawDegForSteps,
  yawStepsForDeg,
  zoomForDistance,
  zoomTowardCursor,
  type CameraGoal,
  type Vec2,
} from "./cameraMath.js";
import type { Projection, SceneBounds, ViewFit } from "./types.js";

export const CAMERA_NEAR = 1;
export const CAMERA_FAR = 4000;
/**
 * The orthographic camera is placed `distance` away along its view direction, and the district's whole-grid framing can
 * need > 6 km of it on a narrow phone, so its far plane sits well beyond (orthographic depth is linear: no precision cost).
 */
export const CAMERA_FAR_ORTHOGRAPHIC = 16000;

const PAN_LAMBDA = 14;
const ZOOM_LAMBDA = 12;
const YAW_LAMBDA = 9;

export interface SceneView {
  /** Yaw index 0..3 (0 = the scene's base yaw: the classic 45° diagonal, or north-up for the world). */
  yawIndex: number;
  /** `defaultDistance / distance`: >1 is zoomed in. */
  zoom: number;
}

export const DEFAULT_BOUNDS: SceneBounds = {
  minX: -50,
  maxX: 50,
  minZ: -50,
  maxZ: 50,
  minDistance: 20,
  maxDistance: 160,
  defaultDistance: 100,
};

export class CameraRig {
  readonly perspective: PerspectiveCamera;
  readonly orthographic: OrthographicCamera;

  private projection: Projection;
  /** The scene's bounds as declared. */
  private bounds: SceneBounds;
  /** `bounds` with the viewport-dependent distances resolved (`bounds.framing` / `bounds.fit`); what every clamp uses. */
  private effective: SceneBounds;
  private goal: CameraGoal;
  private current: { target: [number, number]; yawDeg: number; distance: number };
  private aspect = 1;
  private viewportHeight = 1;
  private hasViewport = false;
  /** Multiplier on the effective distance, driven by scene transitions (1 = none). */
  private dolly = 1;
  /** Debug/bench: a free yaw that bypasses snapping. */
  private yawOverride: number | null = null;
  private dirty = true;
  /** `prefers-reduced-motion`: the camera jumps to its goal instead of easing there (#160). */
  private reducedMotion = false;

  constructor(bounds: SceneBounds = DEFAULT_BOUNDS, projection: Projection = "perspective") {
    this.bounds = bounds;
    this.effective = bounds;
    this.projection = projection;
    this.perspective = new PerspectiveCamera(CAMERA_FOV_DEG, 1, CAMERA_NEAR, CAMERA_FAR);
    this.orthographic = new OrthographicCamera(-1, 1, 1, -1, CAMERA_NEAR, CAMERA_FAR_ORTHOGRAPHIC);
    // R3F must not resize/reproject these: the rig owns aspect and frustum.
    (this.perspective as PerspectiveCamera & { manual?: boolean }).manual = true;
    (this.orthographic as OrthographicCamera & { manual?: boolean }).manual = true;
    this.goal = { target: centreOf(bounds), yawSteps: 0, distance: bounds.defaultDistance };
    this.current = { target: [...this.goal.target], yawDeg: this.goalYawDeg, distance: this.goal.distance };
    this.apply();
  }

  /** The camera currently in use (swap R3F's default camera when this changes). */
  get camera(): PerspectiveCamera | OrthographicCamera {
    return this.projection === "perspective" ? this.perspective : this.orthographic;
  }

  get currentProjection(): Projection {
    return this.projection;
  }

  get currentBounds(): SceneBounds {
    return this.bounds;
  }

  /** The bounds the camera is actually clamped to for the current viewport (distances resolved from `framing`). */
  get resolvedBounds(): SceneBounds {
    return this.effective;
  }

  /** True when the scene is always shown at its base yaw (the world map). */
  get yawLocked(): boolean {
    return this.bounds.yawLocked === true;
  }

  /** Yaw (degrees) of the goal orientation. */
  get goalYawDeg(): number {
    return yawDegForSteps(this.goal.yawSteps, baseYawOf(this.bounds));
  }

  /** Goal yaw index 0..3. */
  get yawIndex(): number {
    return wrapYawIndex(this.goal.yawSteps);
  }

  get zoom(): number {
    return zoomForDistance(this.goal.distance, this.effective);
  }

  /** The goal zoom is at the scene's furthest zoom-out (no further wheel / pinch zoom-out is possible). */
  get atFurthestZoom(): boolean {
    return this.goal.distance >= this.effective.maxDistance - 1e-6;
  }

  get targetGoal(): Vec2 {
    return this.goal.target;
  }

  get distanceGoal(): number {
    return this.goal.distance;
  }

  get yawDeg(): number {
    return this.current.yawDeg;
  }

  get aspectRatio(): number {
    return this.aspect;
  }

  /** The canvas size in CSS px, once the host reported it (`setViewport`); `undefined` before. */
  get viewportSize(): { width: number; height: number } | undefined {
    return this.hasViewport ? { width: this.viewportHeight * this.aspect, height: this.viewportHeight } : undefined;
  }

  setViewport(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    const previousAspect = this.aspect;
    this.aspect = width / height;
    this.viewportHeight = height;
    this.hasViewport = true;
    if (this.aspect !== previousAspect && (this.bounds.framing || this.bounds.fit)) {
      // The framing depends on the aspect: keep the player's relative zoom through a resize / rotation.
      const zoom = this.zoom;
      this.effective = resolveBounds(this.bounds, this.aspect);
      this.goal.distance = distanceForZoom(zoom, this.effective);
      this.goal.target = this.clampTo(this.goal.target, this.goal.distance);
    }
    this.dirty = true;
  }

  setProjection(projection: Projection): void {
    if (projection === this.projection) return;
    this.projection = projection;
    this.dirty = true;
    this.apply();
  }

  /**
   * Switches scene limits. Re-clamps the goal; with `reset` the target moves to the new scene's centre and the distance
   * to its default (a scene opening for the first time). `snap` skips damping.
   */
  setBounds(bounds: SceneBounds, options: { reset?: boolean; snap?: boolean } = {}): void {
    this.bounds = bounds;
    this.effective = resolveBounds(bounds, this.aspect);
    if (options.reset) {
      this.goal.target = centreOf(bounds);
      this.goal.distance = this.effective.defaultDistance;
    }
    if (bounds.yawLocked) this.goal.yawSteps = 0;
    this.goal.distance = clampDistance(this.goal.distance, this.effective);
    this.goal.target = this.clampTo(this.goal.target, this.goal.distance);
    if (options.snap) this.snapToGoal();
    this.dirty = true;
  }

  /**
   * Re-resolves the viewport-dependent distances after the scene changed its bounds in place (the district sizes them
   * once its layout exists). Keeps the relative zoom, re-clamps the goal.
   */
  refreshBounds(): void {
    const zoom = this.zoom;
    this.effective = resolveBounds(this.bounds, this.aspect);
    this.goal.distance = distanceForZoom(zoom, this.effective);
    this.goal.target = this.clampTo(this.goal.target, this.goal.distance);
    this.dirty = true;
  }

  /**
   * Looks at ground point `target` (clamped) and, with `fit`, from the distance at which that much of the scene fits the
   * screen (clamped to the scene's distance range). Without `fit` the zoom is kept.
   */
  frame(target: Vec2, fit?: ViewFit, options: { snap?: boolean } = {}): void {
    if (fit) this.goal.distance = clampDistance(distanceToFitView(fit, this.aspect), this.effective);
    this.setTarget(target, options);
  }

  /** Restores a persisted per-scene view (yaw index + zoom). Clamped to the current bounds. */
  applyView(view: SceneView, options: { snap?: boolean } = {}): void {
    this.goal.yawSteps = this.yawLocked ? 0 : wrapYawIndex(view.yawIndex);
    this.goal.distance = distanceForZoom(Number.isFinite(view.zoom) && view.zoom > 0 ? view.zoom : 1, this.effective);
    this.goal.target = this.clampTo(this.goal.target, this.goal.distance);
    if (options.snap) this.snapToGoal();
    this.dirty = true;
  }

  getView(): SceneView {
    return { yawIndex: this.yawIndex, zoom: this.zoom };
  }

  /** Moves the target (clamped) — e.g. to focus a datacenter. */
  setTarget(target: Vec2, options: { snap?: boolean } = {}): void {
    this.goal.target = this.clampTo(target, this.goal.distance);
    if (options.snap) this.snapToGoal();
    this.dirty = true;
  }

  panByPixels(dxPx: number, dyPx: number): void {
    const [dx, dz] = panDeltaFromPixels(
      dxPx,
      dyPx,
      this.goalYawDeg,
      this.goal.distance,
      this.viewportHeight,
    );
    this.goal.target = this.clampTo([this.goal.target[0] + dx, this.goal.target[1] + dz], this.goal.distance);
    this.dirty = true;
  }

  /** Screen-relative pan, `right`/`up` in −1..1, `amount` in world units. */
  panByDirection(right: number, up: number, amount: number): void {
    const [dx, dz] = panDeltaFromDirection(right, up, this.goalYawDeg, amount);
    this.goal.target = this.clampTo([this.goal.target[0] + dx, this.goal.target[1] + dz], this.goal.distance);
    this.dirty = true;
  }

  /** Rotates by whole 90° steps (positive = the world turns clockwise on screen). No-op in a yaw-locked scene. */
  rotateSteps(steps: number): void {
    if (this.yawLocked) return;
    this.goal.yawSteps += Math.round(steps);
    this.dirty = true;
  }

  setYawIndex(index: number): void {
    if (this.yawLocked) return;
    const wrapped = wrapYawIndex(index);
    // Take the shortest way round from the current goal.
    const base = this.goal.yawSteps - wrapYawIndex(this.goal.yawSteps);
    let candidate = base + wrapped;
    if (candidate - this.goal.yawSteps > 2) candidate -= 4;
    if (candidate - this.goal.yawSteps < -2) candidate += 4;
    this.goal.yawSteps = candidate;
    this.dirty = true;
  }

  /** Multiplicative zoom (`factor > 1` zooms in), optionally toward the cursor at `ndc` (−1..1, y up). */
  zoomBy(factor: number, ndc: Vec2 | null = null): void {
    this.goal = zoomTowardCursor(
      this.goal,
      factor,
      ndc,
      this.aspect,
      this.projection === "orthographic",
      this.effective,
      (target, distance) => this.clampTo(target, distance),
    );
    // Zooming out widens the view: keep it inside the scene (a no-op for scenes without `framing`).
    this.goal.target = this.clampTo(this.goal.target, this.goal.distance);
    this.dirty = true;
  }

  /** Transition dolly: scales the effective distance without touching the goal (1 = neutral). */
  setDolly(scale: number): void {
    if (scale === this.dolly) return;
    this.dolly = scale;
    this.dirty = true;
  }

  /** Free yaw in degrees for benchmarks (bypasses snapping); `null` returns to the snapped yaw. */
  setYawOverride(yawDeg: number | null): void {
    this.yawOverride = yawDeg;
    this.dirty = true;
  }

  setReducedMotion(reduced: boolean): void {
    if (reduced === this.reducedMotion) return;
    this.reducedMotion = reduced;
    this.dirty = true;
  }

  /** Advances the damping. Returns `true` while the camera is still moving (the host should render another frame). */
  update(dt: number): boolean {
    if (this.reducedMotion) {
      if (!this.isAnimating() && !this.dirty) return false;
      this.snapToGoal();
      this.dirty = false;
      return false;
    }
    const goalYawDeg = this.goalYawDeg;
    const before = this.dirty;
    const prevX = this.current.target[0];
    const prevZ = this.current.target[1];
    const prevYaw = this.current.yawDeg;
    const prevDist = this.current.distance;

    this.current.target[0] = damp(this.current.target[0], this.goal.target[0], PAN_LAMBDA, dt, 1e-3);
    this.current.target[1] = damp(this.current.target[1], this.goal.target[1], PAN_LAMBDA, dt, 1e-3);
    this.current.yawDeg = damp(this.current.yawDeg, goalYawDeg, YAW_LAMBDA, dt, 0.05);
    this.current.distance = damp(this.current.distance, this.goal.distance, ZOOM_LAMBDA, dt, 1e-3 * Math.max(1, this.goal.distance));

    const moved =
      prevX !== this.current.target[0] ||
      prevZ !== this.current.target[1] ||
      prevYaw !== this.current.yawDeg ||
      prevDist !== this.current.distance;
    if (moved || before) this.apply();
    this.dirty = false;
    return this.isAnimating();
  }

  /** True while the current state has not reached the goal. */
  isAnimating(): boolean {
    return (
      this.current.target[0] !== this.goal.target[0] ||
      this.current.target[1] !== this.goal.target[1] ||
      this.current.yawDeg !== this.goalYawDeg ||
      this.current.distance !== this.goal.distance
    );
  }

  /** Jumps the current state onto the goal (no damping). */
  snapToGoal(): void {
    this.current.target = [...this.goal.target];
    this.current.yawDeg = this.goalYawDeg;
    this.current.distance = this.goal.distance;
    this.dirty = true;
    this.apply();
  }

  /** Normalises the unwrapped yaw counter so it does not grow forever; call when settled. */
  normaliseYaw(): void {
    if (this.isAnimating()) return;
    const steps = wrapYawIndex(this.goal.yawSteps);
    this.goal.yawSteps = steps;
    this.current.yawDeg = yawDegForSteps(steps, baseYawOf(this.bounds));
  }

  /** Writes the current pose onto the active camera. */
  apply(): void {
    const yawDeg = this.yawOverride ?? this.current.yawDeg;
    const distance = this.current.distance * this.dolly;
    const pose = computeCameraPose({
      target: this.current.target,
      yawDeg,
      pitchDeg: CAMERA_PITCH_DEG,
      distance,
    });
    const cam = this.camera;
    cam.position.set(...pose.position);
    cam.lookAt(...pose.target);
    if (cam instanceof PerspectiveCamera) {
      cam.aspect = this.aspect;
      cam.fov = CAMERA_FOV_DEG;
    } else {
      const { halfWidth, halfHeight } = orthographicHalfExtents(distance, this.aspect);
      cam.left = -halfWidth;
      cam.right = halfWidth;
      cam.top = halfHeight;
      cam.bottom = -halfHeight;
    }
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }

  /** Current target and effective distance — consumed by tests and later by the sun-fitting/label code. */
  getState(): { target: [number, number]; yawDeg: number; distance: number } {
    return { target: [...this.current.target], yawDeg: this.current.yawDeg, distance: this.current.distance };
  }

  /** Yaw steps of the goal (unwrapped). Test hook. */
  get goalYawSteps(): number {
    return this.goal.yawSteps;
  }

  /** Re-derives yaw steps from a degrees value that is on the grid (relative to `baseYawDeg`, default 45°). */
  static stepsForDeg(deg: number, baseYawDeg?: number): number {
    return yawStepsForDeg(deg, baseYawDeg);
  }

  /** Clamps a ground target for the given distance: into the scene rectangle, keeping a framed view inside it. */
  private clampTo(target: Vec2, distance: number): [number, number] {
    return clampTargetForView(target, this.effective, {
      yawDeg: this.goalYawDeg,
      distance,
      aspect: this.aspect,
      orthographic: this.projection === "orthographic",
    });
  }
}

function centreOf(bounds: SceneBounds): [number, number] {
  return [(bounds.minX + bounds.maxX) / 2, (bounds.minZ + bounds.maxZ) / 2];
}
