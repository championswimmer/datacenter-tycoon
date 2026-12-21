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
import { sceneRouteKey, type Projection, type SceneRoute } from "./types.js";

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
}

const DEFAULT_VIEW = { yawIndex: 0, zoom: 1 } as const;

export class Engine<TModel = unknown> {
  readonly rig: CameraRig;
  readonly controller: SceneController<TModel>;
  readonly input: CameraInput;
  readonly prefs: CameraPrefsStore;
  readonly transition: SceneTransition;
  /** Left click / tap: "select at screen point" (consumed by picking, #141). */
  readonly select: Emitter<ScreenSelectEvent> = createEmitter<ScreenSelectEvent>();
  /** Emitted at the end of every rendered frame (after the camera and scene updated): DOM overlays follow the camera. */
  readonly frameDone: Emitter<void> = createEmitter<void>();

  private pending: SceneRoute | null = null;
  private pendingReady = false;
  private navToken = 0;
  private viewDirty = false;
  /** A freshly shown scene still has to move the camera to its `focus()` (known once its layout exists). */
  private focusPending = false;
  private orbitYaw = 45;
  private disposed = false;
  private lastModel: TModel | undefined;
  private unsubscribeSelect: () => void;

  constructor(private readonly options: EngineOptions<TModel>) {
    this.prefs = options.prefs ?? new CameraPrefsStore();
    this.transition = options.transition ?? new SceneTransition();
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
    this.input = new CameraInput(options.domElement, this.rig, {
      isEnabled: () => !this.transition.isActive && !this.disposed && !options.isInputBlocked?.(),
      onActivity: () => {
        this.viewDirty = true;
        options.invalidate();
      },
    });
    this.unsubscribeSelect = this.input.select.subscribe((event) => this.select.emit(event));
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

  setProjection(projection: Projection): void {
    if (projection === this.rig.currentProjection) return;
    this.rig.setProjection(projection);
    this.prefs.setProjection(projection);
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
    this.select.clear();
    this.frameDone.clear();
    this.input.dispose();
    this.controller.dispose();
    this.prefs.dispose();
    this.options.onFade?.(0);
  }

  // ── internals ────────────────────────────────────────────────────────────────

  private markReady(token: number): void {
    if (token === this.navToken) {
      this.pendingReady = true;
      this.options.invalidate();
    }
  }

  /** Saves the leaving scene's view, mounts the new scene and restores (or defaults) its camera. */
  private swapTo(route: SceneRoute): void {
    this.persistView();
    const module = this.controller.activate(route);
    this.rig.setBounds(module.bounds, { reset: true, snap: true });
    this.rig.applyView(this.prefs.viewFor(route.scene) ?? DEFAULT_VIEW, { snap: true });
    this.rig.normaliseYaw();
    this.viewDirty = false;
    this.focusPending = typeof module.focus === "function";
    this.options.invalidate();
  }

  /** Moves the camera to the scene's focus point once it is known (a district frames its datacenters or the free lot). */
  private applyFocus(): void {
    const module = this.controller.activeModule;
    if (!module?.focus) {
      this.focusPending = false;
      return;
    }
    const point = module.focus();
    if (!point) return;
    this.focusPending = false;
    if (this.viewDirty) return; // the player already moved the camera
    this.rig.setTarget([point.x, point.z], { snap: true });
  }

  private persistView(): void {
    this.viewDirty = false;
    const id = this.controller.activeId;
    if (!id) return;
    this.rig.normaliseYaw();
    this.prefs.setView(id, this.rig.getView());
  }
}
