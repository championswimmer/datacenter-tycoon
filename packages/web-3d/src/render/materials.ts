/**
 * Shared material library + draw-call tracking (#105).
 *
 * Every procedural and kit model uses these few materials (no per-model textures, no per-model clones), so scene
 * content batches into a handful of draw calls. `countDrawCallsByMaterial` is the tracking helper used by tests and
 * (later) the perf budget script (#156).
 */
import {
  DoubleSide,
  InstancedMesh,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type DataTexture,
  type Object3D,
} from "three";
import { createPaletteTexture } from "./palette";

export interface MaterialLibrary {
  readonly paletteTexture: DataTexture;
  /** Opaque, lit, flat palette colours. Used by nearly every mesh. */
  readonly palette: MeshLambertMaterial;
  /** Same as `palette` but double-sided (thin planes: leaves, signs, solar glass, road markings). */
  readonly paletteDoubleSided: MeshLambertMaterial;
  /** Unlit, tone-mapping-exempt colours for LEDs / window glow / warning lights (blooms later, #150). */
  readonly emissive: MeshBasicMaterial;
  /** Placeholder glass: transparent, no depth write. Replaced by the fake-glass shader in #151. */
  readonly glass: MeshLambertMaterial;
}

export class MaterialRegistry {
  private readonly byName = new Map<string, Material>();

  register<T extends Material>(name: string, material: T): T {
    material.name = name;
    // Shared across scenes: scene-unload disposal (engine/disposal.ts) must skip it.
    material.userData.shared = true;
    this.byName.set(name, material);
    return material;
  }

  get(name: string): Material | undefined {
    return this.byName.get(name);
  }

  get size(): number {
    return this.byName.size;
  }

  names(): string[] {
    return [...this.byName.keys()];
  }

  materials(): Material[] {
    return [...this.byName.values()];
  }

  has(material: Material): boolean {
    for (const m of this.byName.values()) if (m === material) return true;
    return false;
  }

  dispose(): void {
    for (const m of this.byName.values()) {
      const map = (m as MeshLambertMaterial).map;
      m.dispose();
      map?.dispose();
    }
    this.byName.clear();
  }
}

/** Build a fresh material library (own palette texture). Tests and the app should normally use {@link getMaterials}. */
export function createMaterialLibrary(registry: MaterialRegistry = new MaterialRegistry()): MaterialLibrary {
  const paletteTexture = createPaletteTexture();
  paletteTexture.userData.shared = true;
  const palette = registry.register("palette", new MeshLambertMaterial({ map: paletteTexture }));
  const paletteDoubleSided = registry.register(
    "palette-double",
    new MeshLambertMaterial({ map: paletteTexture, side: DoubleSide }),
  );
  const emissive = registry.register("emissive", new MeshBasicMaterial({ map: paletteTexture, toneMapped: false }));
  const glass = registry.register(
    "glass",
    new MeshLambertMaterial({ map: paletteTexture, transparent: true, opacity: 0.3, depthWrite: false, side: DoubleSide }),
  );
  return { paletteTexture, palette, paletteDoubleSided, emissive, glass };
}

let sharedRegistry: MaterialRegistry | null = null;
let sharedLibrary: MaterialLibrary | null = null;

/** The process-wide shared material library (lazy singleton). */
export function getMaterials(): MaterialLibrary {
  if (!sharedLibrary) {
    sharedRegistry = new MaterialRegistry();
    sharedLibrary = createMaterialLibrary(sharedRegistry);
  }
  return sharedLibrary;
}

/** The registry behind {@link getMaterials}; other modules (rack shader material) register themselves here. */
export function getMaterialRegistry(): MaterialRegistry {
  getMaterials();
  return sharedRegistry as MaterialRegistry;
}

/** Dispose the shared library (scene unmount / tests). The next `getMaterials()` builds a new one. */
export function disposeSharedMaterials(): void {
  sharedRegistry?.dispose();
  sharedRegistry = null;
  sharedLibrary = null;
}

export interface DrawCallReport {
  /** Total draw calls (one per mesh-material pair; an `InstancedMesh` is one call per material regardless of count). */
  total: number;
  /** Draw calls keyed by material. */
  byMaterial: Map<Material, number>;
  /** Draw calls keyed by material name (unnamed → uuid). */
  byName: Record<string, number>;
  /** Distinct materials used. */
  materialCount: number;
}

/** Walk `root` and count draw calls per material (visible meshes only, as three.js would submit them). */
export function countDrawCallsByMaterial(root: Object3D | readonly Object3D[]): DrawCallReport {
  const byMaterial = new Map<Material, number>();
  let total = 0;
  const visit = (obj: Object3D): void => {
    if (!obj.visible) return;
    const mesh = obj as Mesh;
    if (mesh.isMesh) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const groups = mesh.geometry.groups;
      mats.forEach((mat, i) => {
        // Multi-material meshes only draw materials referenced by a group.
        if (Array.isArray(mesh.material) && groups.length > 0 && !groups.some((g) => g.materialIndex === i)) return;
        if (mesh instanceof InstancedMesh && mesh.count === 0) return;
        byMaterial.set(mat, (byMaterial.get(mat) ?? 0) + 1);
        total += 1;
      });
    }
    for (const child of obj.children) visit(child);
  };
  for (const o of Array.isArray(root) ? root : [root as Object3D]) visit(o);
  const byName: Record<string, number> = {};
  for (const [m, n] of byMaterial) byName[m.name || m.uuid] = (byName[m.name || m.uuid] ?? 0) + n;
  return { total, byMaterial, byName, materialCount: byMaterial.size };
}

/** True when every mesh under `root` uses a material owned by `registry` (i.e. nothing was cloned per model). */
export function usesOnlyRegisteredMaterials(root: Object3D, registry: MaterialRegistry = getMaterialRegistry()): boolean {
  let ok = true;
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) if (!registry.has(m)) ok = false;
  });
  return ok;
}
