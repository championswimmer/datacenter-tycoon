/**
 * The contract between the engine and a scene (#89). A scene module is plain TypeScript that owns one three.js
 * `Group` (its scene graph) and knows nothing about React. Later epics replace the placeholder modules with the real
 * world map (#123), district (#129) and hall (#134) behind the same interface.
 */
import type { Camera, Group } from "three";
import type { AssetLoader } from "./assetLoader.js";
import type { Emitter, ScreenSelectEvent } from "./inputEvents.js";
import type { ScenePick } from "./scenePick.js";
import type { SceneBounds, SceneId, SceneRoute } from "./types.js";

export interface SceneContext {
  readonly sceneId: SceneId;
  /** Shared asset loader; load assets under `sceneId` so they are released when the scene unloads. */
  readonly assets: AssetLoader;
  /** Request a rendered frame (state change or animation). */
  invalidate(): void;
  /** The latest model the host holds (before the first `update`), so `mount` can size itself to its datacenter. */
  getModel?(): unknown;
  /** Ask the host to call `update` again on the next frame even though no model changed (e.g. animations resuming). */
  wake?(): void;
  /** Click / tap at a screen point (NDC), for picking. Absent in tests that build a bare controller. */
  readonly select?: Emitter<ScreenSelectEvent>;
  /** The active camera (changes with the projection), for raycasting. */
  getCamera?(): Camera;
  /** Navigate to another scene (writes the hash route; the engine runs the transition). */
  navigate?(route: SceneRoute): void;
}

export interface SceneModule<TModel = unknown> {
  readonly id: SceneId;
  /** The scene graph. Added to the scene while the module is active, removed when it is not. */
  readonly root: Group;
  /** Camera limits for this scene. May be updated in `mount` once the route is known (e.g. district size). */
  readonly bounds: SceneBounds;
  /**
   * Fetch what the scene needs for `route` (called while the previous scene is still showing, i.e. during the
   * transition). Resolves when it is safe to `mount`.
   */
  preload?(ctx: SceneContext, route: SceneRoute): Promise<void>;
  /** Called when the scene becomes active for `route` (or the route within the same scene changes). */
  mount(ctx: SceneContext, route: SceneRoute): void;
  /**
   * Called with the latest model when it changes, and every frame while the scene reports animating. Return `true`
   * while an animation is running so the host keeps rendering; return nothing/false to let rendering go idle.
   */
  update(model: TModel | undefined, dt: number): boolean | void;
  /**
   * Optional cheap per-rendered-frame hook (camera moves included, even when the model did not change): ambient
   * animation visibility checks, etc. Return `true` to keep rendering.
   */
  frame?(dt: number): boolean | void;
  /**
   * Resolves a screen point (NDC) to what is there (#141): ground-plane ray → grid cell → entity, no BVH. Used by the
   * interaction layer for hover, selection and placement. Must be O(1) in the number of racks. `viewport` is the canvas size in
   * CSS px for scenes that forgive taps in screen space (the world map's region pins and labels).
   */
  pick?(ndcX: number, ndcY: number, camera: Camera, viewport?: { width: number; height: number }): ScenePick | null;
  /**
   * Where the camera should look when the scene opens (world x/z), or `null` while that is not known yet (the layout is
   * built from the first model update). The engine polls it each frame after a scene swap until it answers, then moves the
   * camera target there once, unless the player already moved the camera. Scenes centred on the origin omit it.
   */
  focus?(): { x: number; z: number } | null;
  /** Called when the scene stops being active (root is detached by the controller). */
  unmount?(): void;
  /** Free GPU resources. The controller also runs `disposeObject3D(root)` afterwards as a safety net. */
  dispose(): void;
}

export type SceneModuleFactory<TModel = unknown> = () => SceneModule<TModel>;
export type SceneModuleFactories<TModel = unknown> = Record<SceneId, SceneModuleFactory<TModel>>;
