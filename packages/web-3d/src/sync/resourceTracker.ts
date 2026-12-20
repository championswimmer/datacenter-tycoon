/**
 * GPU-resource accounting for headless tests (#100) and runtime diagnostics.
 *
 * Real `renderer.info.memory` needs a WebGL context, which jsdom/CI do not provide (the Playwright job, #158, asserts
 * the real numbers). This tracker covers what is checkable without GL: every geometry / material / texture / instanced
 * buffer the sync layer creates is registered, its three.js `dispose` event is observed, and a scene walk reports what
 * is still reachable. "Live but unreachable" resources are leaks (created, never disposed, no longer in the scene).
 */
import {
  type BufferAttribute,
  type BufferGeometry,
  type InstancedMesh,
  type Material,
  type Object3D,
  Texture,
} from "three";

export type TrackedKind = "geometry" | "material" | "texture" | "mesh";

type Disposable = { addEventListener(type: "dispose", listener: () => void): void };

export interface ResourceCounts {
  geometries: number;
  materials: number;
  textures: number;
  /** `InstancedMesh` objects (each owns GPU buffers for its instance matrix / colour). Disposing one frees them. */
  meshes: number;
}

export interface ReachableCounts extends ResourceCounts {
  /** Unique buffer attributes (geometry, instance matrix, instance colour and custom per-instance) in the scene. */
  attributes: number;
}

export interface ResourceSnapshot {
  created: ResourceCounts;
  disposed: ResourceCounts;
  /** Created and not yet disposed. */
  live: ResourceCounts;
}

const EMPTY: ResourceCounts = { geometries: 0, materials: 0, textures: 0, meshes: 0 };

function emptyCounts(): ResourceCounts {
  return { ...EMPTY };
}

const KEY_BY_KIND: Record<TrackedKind, keyof ResourceCounts> = {
  geometry: "geometries",
  material: "materials",
  texture: "textures",
  mesh: "meshes",
};

export class ResourceTracker {
  private readonly created = emptyCounts();
  private readonly disposed = emptyCounts();
  private readonly liveSets: Record<TrackedKind, Set<object>> = {
    geometry: new Set(),
    material: new Set(),
    texture: new Set(),
    mesh: new Set(),
  };

  /** Registers `resource` (idempotent) and returns it. */
  track<T extends object>(kind: TrackedKind, resource: T): T {
    const live = this.liveSets[kind];
    if (live.has(resource)) return resource;
    live.add(resource);
    this.created[KEY_BY_KIND[kind]] += 1;
    (resource as unknown as Disposable).addEventListener("dispose", () => {
      if (live.delete(resource)) this.disposed[KEY_BY_KIND[kind]] += 1;
    });
    return resource;
  }

  trackGeometry<T extends BufferGeometry>(geometry: T): T {
    return this.track("geometry", geometry);
  }

  trackMaterial<T extends Material>(material: T): T {
    return this.track("material", material);
  }

  trackMesh<T extends InstancedMesh>(mesh: T): T {
    return this.track("mesh", mesh);
  }

  trackTexture<T extends Texture>(texture: T): T {
    return this.track("texture", texture);
  }

  snapshot(): ResourceSnapshot {
    const live = emptyCounts();
    for (const kind of Object.keys(this.liveSets) as TrackedKind[]) {
      live[KEY_BY_KIND[kind]] = this.liveSets[kind].size;
    }
    return { created: { ...this.created }, disposed: { ...this.disposed }, live };
  }

  /**
   * Tracked resources that are still undisposed but neither reachable from `root` nor in `retained` (resources a live
   * owner such as `RackSceneSync` keeps on purpose, e.g. the source geometry behind a derived instanced geometry).
   * Anything else is a leak.
   */
  orphans(root: Object3D, retained: Iterable<object> = []): ResourceCounts {
    const reachable = collectReachable(root);
    const kept = new Set<object>(retained);
    const result = emptyCounts();
    for (const kind of Object.keys(this.liveSets) as TrackedKind[]) {
      let orphaned = 0;
      for (const resource of this.liveSets[kind]) {
        if (!reachable[kind].has(resource) && !kept.has(resource)) orphaned += 1;
      }
      result[KEY_BY_KIND[kind]] = orphaned;
    }
    return result;
  }
}

interface Reachable {
  geometry: Set<object>;
  material: Set<object>;
  texture: Set<object>;
  mesh: Set<object>;
  attribute: Set<object>;
}

function collectReachable(root: Object3D): Reachable {
  const reachable: Reachable = {
    geometry: new Set(),
    material: new Set(),
    texture: new Set(),
    mesh: new Set(),
    attribute: new Set(),
  };
  root.traverse((object) => {
    const candidate = object as Object3D & {
      geometry?: BufferGeometry;
      material?: Material | Material[];
      isInstancedMesh?: boolean;
      instanceMatrix?: BufferAttribute;
      instanceColor?: BufferAttribute | null;
    };
    if (candidate.geometry) {
      reachable.geometry.add(candidate.geometry);
      for (const attribute of Object.values(candidate.geometry.attributes)) reachable.attribute.add(attribute);
    }
    if (candidate.material) {
      for (const material of Array.isArray(candidate.material) ? candidate.material : [candidate.material]) {
        reachable.material.add(material);
        for (const value of Object.values(material)) {
          if (value instanceof Texture) reachable.texture.add(value);
        }
      }
    }
    if (candidate.isInstancedMesh) {
      reachable.mesh.add(candidate);
      if (candidate.instanceMatrix) reachable.attribute.add(candidate.instanceMatrix);
      if (candidate.instanceColor) reachable.attribute.add(candidate.instanceColor);
    }
  });
  return reachable;
}

/** Counts unique resources reachable from `root` (what the renderer would have to keep resident). */
export function countReachableResources(root: Object3D): ReachableCounts {
  const reachable = collectReachable(root);
  return {
    geometries: reachable.geometry.size,
    materials: reachable.material.size,
    textures: reachable.texture.size,
    meshes: reachable.mesh.size,
    attributes: reachable.attribute.size,
  };
}
