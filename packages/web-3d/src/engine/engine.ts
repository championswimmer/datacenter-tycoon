/**
 * Engine: the plain-TypeScript composition root of the rendering core. One instance lives for the lifetime of a
 * canvas; React only creates/disposes it (see `SceneHost`) and forwards the route, model and size.
 *
 *   SceneController  – scene modules (world / district / hall), disposal lifecycle   (#89)
 *   CameraRig        – damped near-isometric camera, bounds, 90° yaw, ortho option    (#91)
 *   CameraInput      – mouse / keyboard / touch → rig, "select at screen point"       (#92, #93)
 *   CameraPrefsStore – persisted projection + per-scene yaw/zoom                       (#94)
 *   AssetLoader      – shared glTF loading, preload per scene, disposal                (#95)
 *   SceneTransition  – dolly + fade, swap at the midpoint, preload during it           (#96)
 *
 * `frame(dt)` is called from the render loop and returns whether another frame is needed (`frameloop="demand"`).
 */
import type { Object3D, OrthographicCamera, PerspectiveCamera } from "three";
import type { AssetLoader } from "./assetLoader.js";
import { CameraInput } from "./cameraInput.js";
import { CameraPrefsStore } from "./cameraPrefs.js";
import { CameraRig } from "./cameraRig.js";
import { createEmitter, type Emitter, type ScreenSelectEvent } from "./inputEvents.js";
import { SceneController } from "./sceneController.js";
import type { SceneModuleFactories } from "./sceneModule.js";
import { prefersReducedMotion } from "./motionPrefs.js";
import { navigateToScene } from "./routes.js";
import { SceneTransition } from "./transition.js";
import type { CameraInputTarget } from "./inputEvents.js";
import { ZoomOutExitDetector } from "./zoomOutExit.js";
import { projectionForScene, sceneRouteKey, type Projection, type SceneRoute } from "./types.js";

export interface EngineOptions<TModel> {
  /** The R3F scene the active module's root is added to. */
  scene: Object3D;
  /** The canvas (or its host): receives pointer, wheel and touch input. */
  domElement: HTMLElement;
  invalidate: () => void;
  assets: AssetLoader;
  factories: SceneModuleFactories<TModel>;
  prefs?: CameraPrefsStore;
  /** Called when the active camera object changes (projection switch) so the renderer can use it. */
  onCameraChange?: (camera: PerspectiveCamera | OrthographicCamera) => void;
  /** Fade cover opacity 0..1 for the scene transition. */
  onFade?: (opacity: number) => void;
  transition?: SceneTransition;
  /** Benchmark mode: free-orbit the camera at this many degrees per second and keep rendering. */
  orbitDegPerSec?: number;
  onError?: (error: unknown) => void;
  /** How scenes navigate (default: write the hash route). */
  navigate?: (route: SceneRoute) => void;
  /**
   * While this returns `true` (a modal dialog is open) the canvas ignores camera and selection input, so a click on a
   * dialog never also pans or picks the scene underneath (#144). Default: never blocked.
   */
  isInputBlocked?: () => boolean;
  /** Clock in ms (default `performance.now`); injectable for the zoom-out exit timing. */
  now?: () => number;
  /** 0..1 progress of an overshoot past the furthest zoom towards leaving the scene (a hint); 0 when idle. */
  onZoomOutProgress?: (progress: number) => void;
}

const DEFAULT_VIEW = { yawIndex: 0, zoom: 1 } as const;
/**
 * After a scene change (and while its transition runs) zoom gestures are ignored for this long: a wheel burst or trackpad
 * momentum that carried the player out of a hall must not carry on zooming the region view it arrives in (it would undo the
 * lot framing within a second).
 */
const ZOOM_SETTLE_MS = 700;
/** ...and a gesture that is still arriving during that time keeps being ignored until it pauses this long. */
const ZOOM_QUIET_MS = 250;

export class Engine<TModel = unknown> {
  readonly rig: CameraRig;
  readonly controller: SceneController<TModel>;
  readonly input: CameraInput;
  readonly prefs: CameraPrefsStore;
  readonly transition: SceneTransition;
  /** Left click / tap: "select at screen point" (consumed by picking, #141). */
  readonly select: Emitter<ScreenSelectEvent> = createEmitter<ScreenSelectEvent>();
  /** Right click without a drag: "cancel what you are doing" (build mode). */
  readonly cancel: Emitter<void> = createEmitter<void>();
  /** Emitted at the end of every rendered frame (after the camera and scene updated): DOM overlays follow the camera. */
  readonly frameDone: Emitter<void> = createEmitter<void>();

  private pending: SceneRoute | null = null;
  private pendingReady = false;
  private navToken = 0;
  private viewDirty = false;
  /** A freshly shown scene still has to move the camera to its `focus()` (known once its layout exists). */
  private focusPending = false;
  /** The route the player came from when the focus is resolved (the hall a district was entered from). */
  private focusFrom: SceneRoute | null = null;
  private orbitYaw = 45;
  /** The player's projection choice for the world map. The district and the hall ignore it (always orthographic). */
  private preferredProjection: Projection;
  private disposed = false;
  private lastModel: TModel | undefined;
  private unsubscribeSelect: () => void;
  private unsubscribeCancel: () => void;
  private readonly zoomExit = new ZoomOutExitDetector();
  private readonly now: () => number;
  private lastExitProgress = 0;
  /** Zoom gestures are ignored until this time: the tail of the wheel / pinch that left the previous scene must not zoom the new one. */
  private zoomSettleUntil = Number.NEGATIVE_INFINITY;

  constructor(private readonly options: EngineOptions<TModel>) {
    this.prefs = options.prefs ?? new CameraPrefsStore();
    this.transition = options.transition ?? new SceneTransition();
    this.now = options.now ?? (() => performance.now());
    this.preferredProjection = this.prefs.projection;
    this.rig = new CameraRig(undefined, this.prefs.projection);
    this.controller = new SceneController<TModel>({
      container: options.scene,
      factories: options.factories,
      assets: options.assets,
      invalidate: options.invalidate,
      select: this.select,
      getCamera: () => this.rig.camera,
      navigate: options.navigate ?? ((route) => navigateToScene(route)),
    });
    this.input = new CameraInput(options.domElement, this.zoomTarget(), {
      isEnabled: () => !this.transition.isActive && !this.disposed && !options.isInputBlocked?.(),
      onActivity: () => {
        this.viewDirty = true;
        options.invalidate();
      },
      now: this.now,
    });
    this.unsubscribeSelect = this.input.select.subscribe((event) => this.select.emit(event));
    this.unsubscribeCancel = this.input.cancel.subscribe(() => this.cancel.emit());
    options.onCameraChange?.(this.rig.camera);
    if (options.orbitDegPerSec) this.rig.setYawOverride(this.orbitYaw);
  }

  get route(): SceneRoute | null {
    return this.pending ?? this.controller.route;
  }

  get projection(): Projection {
    return this.rig.currentProjection;
  }

  get isTransitioning(): boolean {
    return this.transition.isActive;
  }

  /** Go to a scene. The first call shows it immediately; later calls run the dolly + fade transition. */
  navigate(route: SceneRoute): void {
    if (this.disposed) return;
    const current = this.pending ?? this.controller.route;
    if (current && sceneRouteKey(current) === sceneRouteKey(route)) return;
    if (!this.controller.route) {
      this.swapTo(route);
      return;
    }

    // A scene preloaded for an abandoned target must not stay loaded.
    if (this.pending && this.pending.scene !== route.scene) this.controller.discard(this.pending.scene);
    this.pending = route;
    this.pendingReady = false;
    const token = ++this.navToken;
    this.applyMotionPrefs();
    if (!this.transition.isBeforeSwap) this.transition.start();
    // Preload the next scene's assets while the dolly/fade of the current one plays.
    this.controller.preload(route).then(
      () => this.markReady(token),
      (error: unknown) => {
        this.options.onError?.(error);
        this.markReady(token); // show the scene anyway; it renders without the failed assets
      },
    );
    this.options.invalidate();
  }

  setModel(model: TModel | undefined): void {
    this.lastModel = model;
    this.controller.setModel(model);
  }

  /** Sets the world map projection. In the district and the hall (always orthographic) the choice is only remembered. */
  setProjection(projection: Projection): void {
    this.preferredProjection = projection;
    this.prefs.setProjection(projection);
    this.syncProjection(this.controller.route?.scene);
  }

  /** Puts the rig on the projection the given scene needs; swaps the renderer's camera when that changes. */
  private syncProjection(scene: SceneRoute["scene"] | undefined): void {
    const next = scene ? projectionForScene(scene, this.preferredProjection) : this.preferredProjection;
    if (next === this.rig.currentProjection) return;
    this.rig.setProjection(next);
    this.options.onCameraChange?.(this.rig.camera);
    this.options.invalidate();
  }

  /** Asks for one more rendered frame (DOM layers that follow `frameDone` use it after a setting changed). */
  requestFrame(): void {
    this.options.invalidate();
  }

  resize(width: number, height: number): void {
    this.rig.setViewport(width, height);
    this.rig.apply();
    this.options.invalidate();
  }

  /** Per-frame update. Returns `true` when more frames are needed. */
  frame(dtSeconds: number): boolean {
    if (this.disposed) return false;
    const dt = Math.min(Math.max(dtSeconds, 0), 0.1);
    let animating = false;
    this.applyMotionPrefs();

    if (this.transition.isActive) {
      this.zoomSettleUntil = Math.max(this.zoomSettleUntil, this.now() + ZOOM_SETTLE_MS); // input is off during the dolly; its tail is not for the next scene
      const step = this.transition.advance(dt, this.pendingReady);
      if (step.swap && this.pending) {
        const route = this.pending;
        this.pending = null;
        this.swapTo(route);
      }
      this.rig.setDolly(step.dolly);
      this.options.onFade?.(step.opacity);
      animating = step.active;
      if (step.done) {
        this.rig.setDolly(1);
        this.options.onFade?.(0);
      }
    }

    if (this.options.orbitDegPerSec) {
      this.orbitYaw += this.options.orbitDegPerSec * dt;
      this.rig.setYawOverride(this.orbitYaw);
      animating = true;
    }

    if (this.input.update(dt)) animating = true;
    if (this.updateZoomExit()) animating = true;
    if (this.rig.update(dt)) animating = true;
    if (this.controller.update(dt)) animating = true;
    if (this.focusPending) this.applyFocus();

    if (!animating && this.viewDirty) this.persistView();
    this.frameDone.emit();
    return animating;
  }

  /** `prefers-reduced-motion`: no camera easing, no dolly on scene changes (#160). */
  private applyMotionPrefs(): void {
    const reduced = prefersReducedMotion();
    this.rig.setReducedMotion(reduced);
    this.transition.setReducedMotion(reduced);
  }

  /** Re-applies GPU-dependent state after a WebGL context restore. */
  handleContextRestored(): void {
    this.rig.apply();
    this.controller.setModel(this.lastModel); // re-deliver the model so the scene refreshes its GPU buffers
  }

  dispose(): void {
    if (this.disposed) return;
    this.persistView();
    this.disposed = true;
    this.navToken += 1;
    this.unsubscribeSelect();
    this.unsubscribeCancel();
    this.select.clear();
    this.cancel.clear();
    this.frameDone.clear();
    this.input.dispose();
    this.controller.dispose();
    this.prefs.dispose();
    this.options.onFade?.(0);
  }

  // ── internals ────────────────────────────────────────────────────────────────

  /**
   * The rig as the input layers see it, with zoom-out gestures watched for the exit: a zoom-out that arrives while the
   * camera is already at the furthest zoom is overshoot, anything else (zoom in, a zoom that still moved the camera)
   * ends the streak. Wheel, trackpad pinch and two-finger pinch all come through `zoomBy`.
   */
  private zoomTarget(): CameraInputTarget {
    const rig = this.rig;
    return {
      panByPixels: (dx, dy) => rig.panByPixels(dx, dy),
      panByDirection: (right, up, amount) => rig.panByDirection(right, up, amount),
      rotateSteps: (steps) => rig.rotateSteps(steps),
      getState: () => rig.getState(),
      zoomBy: (factor, ndc) => {
        const now = this.now();
        if (now < this.zoomSettleUntil) {
          this.zoomSettleUntil = now + ZOOM_QUIET_MS; // still the same gesture: it ends when the events stop for a moment
          return;
        }
        const wasAtFurthest = rig.atFurthestZoom;
        rig.zoomBy(factor, ndc);
        this.trackZoomOut(factor, wasAtFurthest);
      },
    };
  }

  private trackZoomOut(factor: number, wasAtFurthest: boolean): void {
    const module = this.controller.activeModule;
    if (!module?.parentRoute || this.disposed || this.pending || this.transition.isActive) return;
    if (!wasAtFurthest || !(factor < 1)) {
      this.zoomExit.reset();
      return;
    }
    if (this.zoomExit.overshoot(-Math.log(Math.max(factor, 1e-6)), this.now())) this.exitToParent();
    this.reportZoomProgress();
  }

  /** Per frame: lets a streak that crossed the threshold before the hold elapsed fire, and keeps the hint current. */
  private updateZoomExit(): boolean {
    const now = this.now();
    if (!this.zoomExit.isActive(now)) {
      this.reportZoomProgress();
      return false;
    }
    if (this.controller.activeModule?.parentRoute && this.zoomExit.poll(now)) this.exitToParent();
    this.reportZoomProgress();
    return this.zoomExit.isActive(now);
  }

  private exitToParent(): void {
    const route = this.controller.activeModule?.parentRoute?.();
    this.zoomExit.lock(this.now());
    if (!route) return;
    // The same navigation the HUD uses (writes the hash route; the engine then runs the dolly + fade transition).
    (this.options.navigate ?? navigateToScene)(route);
  }

  private reportZoomProgress(): void {
    const progress = this.zoomExit.progress(this.now());
    if (progress === this.lastExitProgress) return;
    this.lastExitProgress = progress;
    this.options.onZoomOutProgress?.(progress);
  }

  private markReady(token: number): void {
    if (token === this.navToken) {
      this.pendingReady = true;
      this.options.invalidate();
    }
  }

  /** Saves the leaving scene's view, mounts the new scene and restores (or defaults) its camera. */
  private swapTo(route: SceneRoute): void {
    this.persistView();
    this.zoomExit.lock(this.now()); // arriving in a scene never counts a leftover zoom-out streak (no navigation loop)
    this.zoomSettleUntil = this.now() + ZOOM_SETTLE_MS;
    this.focusFrom = this.controller.route;
    const module = this.controller.activate(route);
    this.syncProjection(route.scene);
    this.rig.setBounds(module.bounds, { reset: true, snap: true });
    this.rig.applyView(this.prefs.viewFor(route.scene) ?? DEFAULT_VIEW, { snap: true });
    this.rig.normaliseYaw();
    this.viewDirty = false;
    this.focusPending = typeof module.focus === "function";
    this.options.invalidate();
  }

  /**
   * Moves the camera to the scene's focus once it is known: a district frames its whole lot grid, or the lot of the
   * datacenter the player just left (`focusFrom`). The scene sized its bounds from its layout, so they are re-resolved first.
   */
  private applyFocus(): void {
    const module = this.controller.activeModule;
    if (!module?.focus) {
      this.focusPending = false;
      return;
    }
    const point = module.focus({ from: this.focusFrom, viewport: this.rig.viewportSize });
    if (!point) return;
    this.focusPending = false;
    this.rig.refreshBounds();
    if (this.viewDirty) return; // the player already moved the camera
    this.rig.frame([point.x, point.z], point.fit, { snap: true });
  }

  private persistView(): void {
    this.viewDirty = false;
    const id = this.controller.activeId;
    if (!id) return;
    this.rig.normaliseYaw();
    this.prefs.setView(id, this.rig.getView());
  }
}
