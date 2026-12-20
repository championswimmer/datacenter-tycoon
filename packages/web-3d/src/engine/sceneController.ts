/**
 * SceneController (#89): the imperative scene host. Plain TypeScript, no React.
 *
 * It owns the three scene graphs (world, district, hall) as pluggable `SceneModule`s, mounts exactly one at a time
 * into a container (`THREE.Scene`), forwards model updates, and runs the disposal lifecycle so a mount/unmount cycle
 * returns GPU memory to baseline. React mounts it once (see `SceneHost`); re-renders never recreate three.js objects.
 *
 * Rendering is demand-driven: `update()` reports whether anything is still animating, `setModel()` and `activate()`
 * invalidate, and nothing else triggers a frame.
 */
import type { Camera, Object3D } from "three";
import type { Emitter, ScreenSelectEvent } from "./inputEvents.js";
import type { AssetLoader } from "./assetLoader.js";
import { disposeObject3D } from "./disposal.js";
import type { SceneContext, SceneModule, SceneModuleFactories } from "./sceneModule.js";
import { SCENE_IDS, type SceneBounds, type SceneId, type SceneRoute } from "./types.js";

export interface SceneControllerOptions<TModel> {
  /** Receives the active module's root (the R3F `scene`). */
  container: Object3D;
  factories: SceneModuleFactories<TModel>;
  assets: AssetLoader;
  invalidate: () => void;
  /** Picking / navigation services handed to scene modules through their `SceneContext`. */
  select?: Emitter<ScreenSelectEvent>;
  getCamera?: () => Camera;
  navigate?: (route: SceneRoute) => void;
  /** Scenes that stay loaded (hidden) when inactive; everything else is disposed on leave. Default `["world"]`. */
  keepAlive?: readonly SceneId[];
}

export class SceneController<TModel = unknown> {
  private readonly modules = new Map<SceneId, SceneModule<TModel>>();
  private readonly keepAlive: ReadonlySet<SceneId>;
  private active: SceneModule<TModel> | null = null;
  private activeRoute: SceneRoute | null = null;
  private model: TModel | undefined;
  private modelDirty = false;
  private animating = false;
  private disposed = false;

  constructor(private readonly options: SceneControllerOptions<TModel>) {
    this.keepAlive = new Set(options.keepAlive ?? ["world"]);
  }

  get activeId(): SceneId | null {
    return this.active?.id ?? null;
  }

  get route(): SceneRoute | null {
    return this.activeRoute;
  }

  get activeModule(): SceneModule<TModel> | null {
    return this.active;
  }

  /** Bounds of the active scene (or `null` before the first `activate`). */
  get bounds(): SceneBounds | null {
    return this.active?.bounds ?? null;
  }

  /** Scenes currently instantiated (active + kept alive). */
  get loadedSceneIds(): SceneId[] {
    return SCENE_IDS.filter((id) => this.modules.has(id));
  }

  /** The module for a scene, created on first use. */
  getModule(id: SceneId): SceneModule<TModel> {
    this.assertAlive();
    let module = this.modules.get(id);
    if (!module) {
      module = this.options.factories[id]();
      this.modules.set(id, module);
    }
    return module;
  }

  /** Preloads the scene's assets for `route` while another scene is still showing. */
  async preload(route: SceneRoute): Promise<void> {
    const module = this.getModule(route.scene);
    await module.preload?.(this.contextFor(route.scene), route);
  }

  /**
   * Makes `route`'s scene the active one: unmounts (and, unless kept alive, disposes) the previous scene, then mounts
   * the new one. Re-activating the same scene with another route (e.g. a different region) just re-mounts it.
   */
  activate(route: SceneRoute): SceneModule<TModel> {
    this.assertAlive();
    const next = this.getModule(route.scene);
    const previous = this.active;
    if (previous && previous !== next) this.leave(previous);
    else if (previous === next) next.unmount?.();

    next.mount(this.contextFor(route.scene), route);
    if (next.root.parent !== this.options.container) this.options.container.add(next.root);
    this.active = next;
    this.activeRoute = route;
    this.modelDirty = true;
    this.animating = false;
    this.options.invalidate();
    return next;
  }

  /** Stores the latest model; the active scene receives it on the next `update`. */
  setModel(model: TModel | undefined): void {
    this.model = model;
    this.modelDirty = true;
    this.options.invalidate();
  }

  /**
   * Per-frame update. Forwards the model to the active scene when it changed or the scene is animating.
   * Returns `true` while the scene needs more frames.
   */
  update(dt: number): boolean {
    const module = this.active;
    if (!module) return false;
    if (this.modelDirty || this.animating) {
      this.modelDirty = false;
      this.animating = module.update(this.model, dt) === true;
    }
    if (module.frame?.(dt) === true) return true;
    return this.animating;
  }

  /** Unloads a scene that was preloaded but never became active (navigation retargeted). No-op for active/kept scenes. */
  discard(id: SceneId): void {
    const module = this.modules.get(id);
    if (!module || module === this.active || this.keepAlive.has(id)) return;
    this.unload(id, module);
  }

  /** Unmounts, disposes and releases everything. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.active) this.active.unmount?.();
    this.active = null;
    this.activeRoute = null;
    for (const [id, module] of [...this.modules]) this.unload(id, module);
    this.modules.clear();
  }

  private leave(module: SceneModule<TModel>): void {
    module.unmount?.();
    module.root.removeFromParent();
    if (!this.keepAlive.has(module.id)) this.unload(module.id, module);
  }

  /** Disposes a module's GPU resources and the assets it owned. */
  private unload(id: SceneId, module: SceneModule<TModel>): void {
    module.root.removeFromParent();
    module.dispose();
    disposeObject3D(module.root); // safety net for anything the module forgot
    this.options.assets.releaseScene(id);
    this.modules.delete(id);
  }

  private contextFor(id: SceneId): SceneContext {
    const { select, getCamera, navigate } = this.options;
    return {
      sceneId: id,
      assets: this.options.assets,
      invalidate: this.options.invalidate,
      getModel: () => this.model,
      wake: () => {
        this.modelDirty = true;
        this.options.invalidate();
      },
      select,
      getCamera,
      navigate,
    };
  }

  private assertAlive(): void {
    if (this.disposed) throw new Error("SceneController is disposed");
  }
}
