/**
 * Small geometry-building toolkit shared by every procedural builder.
 *
 * Conventions: 1 world unit = 1 metre, +Y up, ground at y = 0. Primitives are anchored at their base centre (y from 0
 * up) so stacking is easy. Every part is painted to one palette swatch (UVs), stripped to `position/normal/uv`, indexed,
 * and then merged into one `BufferGeometry` per material.
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Material,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { paintGeometry, type SwatchName } from "./palette";

export interface PartTransform {
  x?: number;
  y?: number;
  z?: number;
  /** Euler rotation in radians (applied before translation). */
  rx?: number;
  ry?: number;
  rz?: number;
}

const CORE_ATTRIBUTES = new Set(["position", "normal", "uv"]);

/** Normalise any three geometry into an indexed `position/normal/uv` geometry painted with one swatch. */
export function part(geometry: BufferGeometry, swatch: SwatchName, t: PartTransform = {}): BufferGeometry {
  for (const name of Object.keys(geometry.attributes)) {
    if (!CORE_ATTRIBUTES.has(name)) geometry.deleteAttribute(name);
  }
  if (!geometry.index) {
    const n = geometry.getAttribute("position").count;
    const idx = new Uint32Array(n);
    for (let i = 0; i < n; i += 1) idx[i] = i;
    geometry.setIndex(new BufferAttribute(idx, 1));
  }
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
  paintGeometry(geometry, swatch);
  if (t.rx || t.ry || t.rz) {
    geometry.applyMatrix4(new Matrix4().makeRotationFromEuler(new Euler(t.rx ?? 0, t.ry ?? 0, t.rz ?? 0)));
  }
  if (t.x || t.y || t.z) geometry.translate(t.x ?? 0, t.y ?? 0, t.z ?? 0);
  return geometry;
}

/** Box with its base centred on (x, y, z); `y` is the bottom face. */
export function box(w: number, h: number, d: number, swatch: SwatchName, t: PartTransform = {}): BufferGeometry {
  const g = new BoxGeometry(w, h, d);
  g.translate(0, h / 2, 0);
  return part(g, swatch, t);
}

/** Cylinder (or truncated cone) standing on its base. */
export function cylinder(
  rTop: number,
  rBottom: number,
  h: number,
  swatch: SwatchName,
  t: PartTransform = {},
  segments = 8,
): BufferGeometry {
  const g = new CylinderGeometry(rTop, rBottom, h, segments);
  g.translate(0, h / 2, 0);
  return part(g, swatch, t);
}

export function cone(r: number, h: number, swatch: SwatchName, t: PartTransform = {}, segments = 8): BufferGeometry {
  const g = new ConeGeometry(r, h, segments);
  g.translate(0, h / 2, 0);
  return part(g, swatch, t);
}

/** Horizontal plane facing up, centred at (x, y, z). */
export function floorPlane(w: number, d: number, swatch: SwatchName, t: PartTransform = {}): BufferGeometry {
  const g = new PlaneGeometry(w, d);
  g.rotateX(-Math.PI / 2);
  return part(g, swatch, t);
}

/** A gable ("house") roof prism: ridge along X, base on y. Width = span in Z. */
export function gableRoof(length: number, span: number, rise: number, swatch: SwatchName, t: PartTransform = {}): BufferGeometry {
  const hl = length / 2;
  const hs = span / 2;
  // 6 vertices: two triangular ends + three rectangular faces (flat normals need duplicated verts → build non-indexed).
  const p = (x: number, y: number, z: number): [number, number, number] => [x, y, z];
  const a = p(-hl, 0, -hs), b = p(-hl, 0, hs), c = p(-hl, rise, 0);
  const d = p(hl, 0, -hs), e = p(hl, 0, hs), f = p(hl, rise, 0);
  const tris = [
    [a, c, b], [d, e, f], // ends
    [a, d, f], [a, f, c], // -z slope
    [b, c, f], [b, f, e], // +z slope
    [a, b, e], [a, e, d], // underside
  ];
  const positions: number[] = [];
  // Triangles above are listed clockwise-from-outside for readability; emit them counter-clockwise (three's front face).
  for (const tri of tris) for (const v of [tri[0]!, tri[2]!, tri[1]!]) positions.push(...v);
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  g.computeVertexNormals();
  return part(g, swatch, t);
}

/** Merge parts into one geometry (disposes the inputs). Throws when merging fails, so builders never silently drop parts. */
export function mergeParts(parts: BufferGeometry[]): BufferGeometry {
  if (parts.length === 0) return new BufferGeometry();
  const merged = mergeGeometries(parts, false);
  if (!merged) throw new Error("mergeParts: incompatible geometry attributes");
  for (const p of parts) p.dispose();
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

export function meshOf(geometry: BufferGeometry, material: Material, name?: string): Mesh {
  const m = new Mesh(geometry, material);
  if (name) m.name = name;
  return m;
}

export function groupOf(name: string, ...children: (Mesh | Group | InstancedMesh | null | undefined)[]): Group {
  const g = new Group();
  g.name = name;
  for (const c of children) if (c) g.add(c);
  return g;
}

const _m = new Matrix4();
const _q = new Quaternion();
const _s = new Vector3(1, 1, 1);

/** Build an `InstancedMesh` from position/rotation(Y)/scale triples. */
export function instancesFrom(
  geometry: BufferGeometry,
  material: Material,
  placements: readonly { x: number; y?: number; z: number; ry?: number; scale?: number }[],
  name?: string,
): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, placements.length);
  placements.forEach((p, i) => {
    _q.setFromAxisAngle(new Vector3(0, 1, 0), p.ry ?? 0);
    const s = p.scale ?? 1;
    _s.set(s, s, s);
    _m.compose(new Vector3(p.x, p.y ?? 0, p.z), _q, _s);
    mesh.setMatrixAt(i, _m);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  if (name) mesh.name = name;
  return mesh;
}

/** Total vertex count across all geometries under `root` (instanced meshes count their geometry once). */
export function countVertices(root: { traverse(cb: (o: import("three").Object3D) => void): void }): number {
  let n = 0;
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (mesh.isMesh) n += mesh.geometry.getAttribute("position").count;
  });
  return n;
}

/**
 * Bake a static group into one mesh per material (instanced meshes are kept, re-parented with their transform).
 * Use for decorative sub-assemblies that never need per-part visibility (campus wings, fences) to save draw calls.
 */
export function bakeGroup(root: Group, name: string = root.name): Group {
  root.updateMatrixWorld(true);
  const inv = new Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map<Material, { geos: BufferGeometry[]; name: string }>();
  const instanced: InstancedMesh[] = [];
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const rel = new Matrix4().multiplyMatrices(inv, mesh.matrixWorld);
    if ((mesh as InstancedMesh).isInstancedMesh) {
      mesh.matrix.copy(rel).decompose(mesh.position, mesh.quaternion, mesh.scale);
      instanced.push(mesh as InstancedMesh);
      return;
    }
    const mat = mesh.material as Material;
    const bucket = buckets.get(mat) ?? { geos: [], name: mesh.name };
    bucket.geos.push(mesh.geometry.clone().applyMatrix4(rel));
    buckets.set(mat, bucket);
  });
  const out = new Group();
  out.name = name;
  for (const [mat, { geos, name: n }] of buckets) out.add(meshOf(mergeParts(geos), mat, n || "baked"));
  for (const im of instanced) {
    im.removeFromParent();
    out.add(im);
  }
  return out;
}
