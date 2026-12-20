/**
 * Shadow flags (#149). Scenes are plain imperative three.js, so rather than every builder remembering `castShadow` /
 * `receiveShadow`, one helper sets them sensibly for a whole subtree. The scene host calls it after a scene mounts and
 * whenever its content changes (`withShadowFlags`); scenes may call it themselves too (the world scene should, after it
 * builds its landmarks).
 *
 * Rules:
 * - Opaque lit meshes receive; opaque lit meshes taller than a few centimetres also cast.
 * - Unlit (`MeshBasicMaterial`) and transparent meshes (glass, ghosts, steam, overlays) neither cast nor receive.
 * - Flat things (roads, terrain, floor tiles, markings: bounding box lower than {@link FLAT_HEIGHT}) receive only.
 * - `mesh.userData.look = { cast?: boolean; receive?: boolean }` overrides any of the above.
 * - Objects named in `userData.noShadows` subtrees (`group.userData.look = { cast: false, receive: false }`) apply to all children.
 */
import { Box3, type BufferGeometry, type InstancedMesh, type Material, type Mesh, type Object3D } from "three";
import type { SceneContext, SceneModule, SceneModuleFactories } from "../engine/sceneModule.js";
import type { SceneRoute } from "../engine/types.js";

/** Meshes whose bounding box is lower than this (metres) are decals: they never cast. */
export const FLAT_HEIGHT = 0.15;

export interface ShadowOverride {
  cast?: boolean;
  receive?: boolean;
}

export interface ShadowFlagStats {
  meshes: number;
  casters: number;
  receivers: number;
}

const heightCache = new WeakMap<BufferGeometry, number>();
const scratchBox = new Box3();

function geometryHeight(geometry: BufferGeometry): number {
  let height = heightCache.get(geometry);
  if (height === undefined) {
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    scratchBox.copy(geometry.boundingBox ?? scratchBox.makeEmpty());
    height = scratchBox.isEmpty() ? 0 : scratchBox.max.y - scratchBox.min.y;
    heightCache.set(geometry, height);
  }
  return height;
}

function materialsOf(mesh: Mesh): Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

function overrideOf(object: Object3D): ShadowOverride | undefined {
  return (object.userData as { look?: ShadowOverride }).look;
}

/** Decide the flags for one mesh (pure given the mesh; exported for tests). */
export function shadowFlagsFor(mesh: Mesh, inherited?: ShadowOverride): { cast: boolean; receive: boolean } {
  const materials = materialsOf(mesh);
  const unlit = materials.some((m) => (m as { isMeshBasicMaterial?: boolean }).isMeshBasicMaterial);
  const transparent = materials.some((m) => m.transparent);
  const own = overrideOf(mesh);
  const lit = !unlit && !transparent;
  const flat = geometryHeight(mesh.geometry) < FLAT_HEIGHT;
  const cast = own?.cast ?? inherited?.cast ?? (lit && !flat);
  const receive = own?.receive ?? inherited?.receive ?? lit;
  return { cast, receive };
}

/** Walks `root` and sets `castShadow` / `receiveShadow` on every mesh. Cheap: no allocation per mesh after the first call. */
export function applyShadowFlags(root: Object3D, stats?: ShadowFlagStats): void {
  const walk = (object: Object3D, inherited: ShadowOverride | undefined): void => {
    const own = overrideOf(object);
    const effective = own && !(object as Mesh).isMesh ? { ...inherited, ...own } : inherited;
    const mesh = object as Mesh;
    if (mesh.isMesh) {
      const { cast, receive } = shadowFlagsFor(mesh, effective);
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
      if (stats) {
        stats.meshes += 1;
        if (cast) stats.casters += 1;
        if (receive) stats.receivers += 1;
      }
    }
    for (const child of object.children) walk(child, effective);
  };
  walk(root, undefined);
}

export function isInstanced(object: Object3D): object is InstancedMesh {
  return (object as InstancedMesh).isInstancedMesh === true;
}

/** Minimum gap between re-walks of a scene while it keeps updating (new meshes appear during `update`). */
export const SHADOW_REWALK_MS = 250;

/**
 * Wraps a scene module so its shadow flags are applied after `mount` and (throttled) after `update`/`frame`, which is
 * where the district and hall add meshes as the model changes. Scenes need no changes; the world scene gets the same
 * treatment because it goes through the same factory table. `now` is injectable for tests.
 */
export function withShadowFlags<T extends SceneModule>(module: T, now: () => number = () => performance.now()): T {
  let last = Number.NEGATIVE_INFINITY;
  const apply = (force = false): void => {
    const t = now();
    if (!force && t - last < SHADOW_REWALK_MS) return;
    last = t;
    applyShadowFlags(module.root);
  };
  // A Proxy (not a subclass/copy) keeps the module's own state and any extra members the scene exposes intact: every
  // property forwards to the module, methods run with the module as `this`.
  return new Proxy(module, {
    get(target, prop) {
      if (prop === "mount") {
        return (ctx: SceneContext, route: SceneRoute) => {
          target.mount(ctx, route);
          apply(true);
        };
      }
      if (prop === "update") {
        return (model: unknown, dt: number) => {
          const result = target.update(model, dt);
          apply();
          return result;
        };
      }
      if (prop === "frame" && target.frame) {
        return (dt: number) => {
          const result = target.frame?.(dt);
          apply();
          return result;
        };
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** Wraps a factory table so every scene it creates gets {@link withShadowFlags}. */
export function withShadowFlagsFactories(factories: SceneModuleFactories): SceneModuleFactories {
  const entries = Object.entries(factories).map(([id, make]) => [id, () => withShadowFlags(make())] as const);
  return Object.fromEntries(entries) as unknown as SceneModuleFactories;
}
