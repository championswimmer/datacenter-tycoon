/**
 * Disposal helpers (#89, #95). three.js never frees GPU memory on its own: geometries, materials and textures must be
 * `dispose()`d when a scene unloads, otherwise `renderer.info.memory` grows with every scene switch.
 *
 * Resources that are shared across scenes (the palette material library, shared geometries) must be tagged with
 * `userData.shared = true` (see `markShared`); disposal skips them so one scene unloading cannot break another.
 */
import { Texture, type BufferGeometry, type Material, type Object3D } from "three";

export interface DisposeStats {
  geometries: number;
  materials: number;
  textures: number;
  /** Instanced/skinned/light objects whose own GPU resources were freed. */
  objects: number;
}

export interface DisposeOptions {
  /** Return true to keep a resource alive. Defaults to `userData.shared === true`. */
  isShared?: (resource: BufferGeometry | Material | Texture) => boolean;
}

/** Tags a resource as shared so `disposeObject3D` leaves it alone. Returns the same resource. */
export function markShared<T extends BufferGeometry | Material | Texture>(resource: T): T {
  resource.userData.shared = true;
  return resource;
}

const defaultIsShared = (resource: { userData?: Record<string, unknown> }): boolean => resource.userData?.shared === true;

function collectTextures(material: Material, into: Set<Texture>): void {
  for (const value of Object.values(material)) {
    if (value instanceof Texture) into.add(value);
  }
  const uniforms = (material as Material & { uniforms?: Record<string, { value: unknown }> }).uniforms;
  if (uniforms) {
    for (const uniform of Object.values(uniforms)) {
      if (uniform.value instanceof Texture) into.add(uniform.value);
    }
  }
}

/**
 * Disposes every geometry, material and texture reachable from `root` (each exactly once) and detaches `root` from
 * its parent. Returns how many resources were freed.
 */
export function disposeObject3D(root: Object3D, options: DisposeOptions = {}): DisposeStats {
  const isShared = options.isShared ?? defaultIsShared;
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  let objects = 0;

  root.traverse((object) => {
    const node = object as Object3D & {
      geometry?: BufferGeometry;
      material?: Material | Material[];
      isInstancedMesh?: boolean;
      isSkinnedMesh?: boolean;
      skeleton?: { dispose(): void };
      isLight?: boolean;
      dispose?: () => void;
    };
    if (node.geometry) geometries.add(node.geometry);
    if (node.material) {
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
    }
    if (node.isInstancedMesh && typeof node.dispose === "function") {
      node.dispose(); // fires the "dispose" event three uses to free instance buffers
      objects += 1;
    }
    if (node.isSkinnedMesh && node.skeleton) {
      node.skeleton.dispose();
      objects += 1;
    }
    if (node.isLight && typeof node.dispose === "function") {
      node.dispose();
      objects += 1;
    }
  });

  for (const material of materials) collectTextures(material, textures);

  const stats: DisposeStats = { geometries: 0, materials: 0, textures: 0, objects };
  for (const geometry of geometries) {
    if (isShared(geometry)) continue;
    geometry.dispose();
    stats.geometries += 1;
  }
  for (const material of materials) {
    if (isShared(material)) continue;
    material.dispose();
    stats.materials += 1;
  }
  for (const texture of textures) {
    if (isShared(texture)) continue;
    texture.dispose();
    stats.textures += 1;
  }
  root.removeFromParent();
  return stats;
}
