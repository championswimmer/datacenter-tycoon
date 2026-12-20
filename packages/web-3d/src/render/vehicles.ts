/**
 * Vehicles (#119, #121): low-poly cars / trucks in palette colours, a pure spline-pose helper, and an instanced fleet
 * that drives along road splines. One draw call per vehicle model/colour; 100 vehicles ⇒ ≤ 6 draw calls.
 */
import {
  CatmullRomCurve3,
  Group,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
  type BufferGeometry,
} from "three";
import { box, groupOf, mergeParts, part } from "./geo";
import { getMaterials } from "./materials";
import { hash01 } from "./random";
import type { SwatchName } from "./palette";
import { CylinderGeometry } from "three";

export type VehicleModel = "car" | "truck";
export type CarColor = "carRed" | "carBlue" | "carYellow" | "carWhite" | "carGreen";
export const CAR_COLORS: readonly CarColor[] = ["carRed", "carBlue", "carYellow", "carWhite"];

function wheel(x: number, z: number, r = 0.32): BufferGeometry {
  return part(new CylinderGeometry(r, r, 0.26, 8), "black", { x, y: r, z, rz: Math.PI / 2 });
}

/** Passenger car, 1.9 × 4.2 m, front facing +Z, base at y = 0. */
export function buildCarGeometry(color: SwatchName = "carRed"): BufferGeometry {
  return mergeParts([
    box(1.8, 0.7, 4.0, color, { y: 0.3 }),
    box(1.6, 0.6, 2.0, color, { y: 1.0, z: -0.2 }),
    box(1.5, 0.45, 1.8, "glassDark", { y: 1.05, z: -0.2 }),
    box(1.82, 0.12, 0.1, "warning", { y: 0.65, z: 2.0 }),
    box(1.82, 0.12, 0.1, "repair", { y: 0.65, z: -2.0 }),
    wheel(0.9, 1.25),
    wheel(-0.9, 1.25),
    wheel(0.9, -1.25),
    wheel(-0.9, -1.25),
  ]);
}

/** Box truck, 2.5 × 7 m, cab at the front (+Z). */
export function buildTruckGeometry(cab: SwatchName = "carBlue"): BufferGeometry {
  return mergeParts([
    box(2.4, 0.4, 6.8, "metalDark", { y: 0.4 }),
    box(2.4, 1.5, 1.8, cab, { y: 0.8, z: 2.5 }),
    box(2.0, 0.6, 0.1, "glassDark", { y: 1.5, z: 3.4 }),
    box(2.5, 2.3, 4.6, "carWhite", { y: 0.8, z: -1.0 }),
    box(2.52, 0.18, 4.62, cab, { y: 1.3, z: -1.0 }),
    wheel(1.1, 2.5, 0.4),
    wheel(-1.1, 2.5, 0.4),
    wheel(1.1, -1.8, 0.4),
    wheel(-1.1, -1.8, 0.4),
    wheel(1.1, -2.9, 0.4),
    wheel(-1.1, -2.9, 0.4),
  ]);
}

export interface VehicleKind {
  id: string;
  model: VehicleModel;
  color: SwatchName;
}

/** The fleet's model/colour table. Each entry = one draw call. */
export const VEHICLE_KINDS: readonly VehicleKind[] = [
  ...CAR_COLORS.map((c) => ({ id: `car-${c}`, model: "car" as const, color: c })),
  { id: "truck-blue", model: "truck", color: "carBlue" },
  { id: "truck-red", model: "truck", color: "carRed" },
];

const geoCache = new Map<string, BufferGeometry>();
export function getVehicleGeometry(kind: VehicleKind): BufferGeometry {
  let g = geoCache.get(kind.id);
  if (!g) {
    g = kind.model === "car" ? buildCarGeometry(kind.color) : buildTruckGeometry(kind.color);
    g.name = kind.id;
    geoCache.set(kind.id, g);
  }
  return g;
}

export interface SplinePose {
  x: number;
  z: number;
  /** Rotation about +Y so that a model facing +Z faces along the path. */
  heading: number;
}

/** Smooth closed/open path through ground points (centripetal Catmull-Rom). */
export function createRoadSpline(points: readonly { x: number; z: number }[], closed = true): CatmullRomCurve3 {
  if (points.length < 2) throw new Error("createRoadSpline: need at least two points");
  return new CatmullRomCurve3(points.map((p) => new Vector3(p.x, 0, p.z)), closed, "centripetal");
}

/**
 * Pure pose along a path: position + heading at parameter `t` (arc-length based, wraps for closed paths, clamps for
 * open ones). `laneOffset` shifts the vehicle to the right of travel (driving on the right).
 */
export function splinePose(curve: CatmullRomCurve3, t: number, laneOffset = 0): SplinePose {
  const u = curve.closed ? ((t % 1) + 1) % 1 : Math.min(1, Math.max(0, t));
  const p = curve.getPointAt(u);
  const tan = curve.getTangentAt(u);
  const heading = Math.atan2(tan.x, tan.z);
  // right of travel in XZ: (-tan.z, tan.x) rotated… with +Y up, right = (tan.z, -tan.x) mirrored: use cross(tan, up)
  const rx = -tan.z;
  const rz = tan.x;
  return { x: p.x + rx * laneOffset, z: p.z + rz * laneOffset, heading };
}

export interface VehicleSpec {
  /** Index into {@link VEHICLE_KINDS}. */
  kind: number;
  /** Which path (index into the fleet's `paths`). */
  path: number;
  /** Start offset 0..1 along the path. */
  t0: number;
  /** Speed in metres per second. */
  speed: number;
  laneOffset: number;
}

/** Deterministic fleet spec from a seed. */
export function planFleet(seed: number, count: number, pathCount: number): VehicleSpec[] {
  return Array.from({ length: count }, (_, i) => {
    const r = hash01(seed, i, 7);
    return {
      kind: r < 0.12 ? 4 + (i % 2) : i % CAR_COLORS.length,
      path: Math.floor(hash01(seed, i, 8) * Math.max(1, pathCount)) % Math.max(1, pathCount),
      t0: hash01(seed, i, 9),
      speed: 4 + hash01(seed, i, 10) * 5,
      laneOffset: 1.1,
    };
  });
}

export interface VehicleFleet {
  group: Group;
  meshes: InstancedMesh[];
  /** Write all instance matrices for `timeSeconds` (CPU: ~100 matrix compositions, no allocation per vehicle). */
  update(timeSeconds: number): void;
  readonly count: number;
}

const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3(1, 1, 1);
const _up = new Vector3(0, 1, 0);

/** Instanced fleet driving along `paths`. One `InstancedMesh` per vehicle kind actually used. */
export function createVehicleFleet(paths: readonly CatmullRomCurve3[], specs: readonly VehicleSpec[]): VehicleFleet {
  const group = groupOf("vehicles");
  const palette = getMaterials().palette;
  const byKind = new Map<number, VehicleSpec[]>();
  for (const s of specs) {
    const list = byKind.get(s.kind) ?? [];
    list.push(s);
    byKind.set(s.kind, list);
  }
  const lengths = paths.map((p) => p.getLength());
  const meshes: InstancedMesh[] = [];
  const entries: { mesh: InstancedMesh; list: VehicleSpec[] }[] = [];
  for (const [kindIdx, list] of byKind) {
    const kind = VEHICLE_KINDS[kindIdx % VEHICLE_KINDS.length]!;
    const mesh = new InstancedMesh(getVehicleGeometry(kind), palette, list.length);
    mesh.name = `vehicles-${kind.id}`;
    mesh.frustumCulled = false; // moves over the whole district; bounding sphere would be stale
    meshes.push(mesh);
    entries.push({ mesh, list });
    group.add(mesh);
  }
  const update = (time: number): void => {
    for (const { mesh, list } of entries) {
      list.forEach((s, i) => {
        const curve = paths[s.path % paths.length]!;
        const len = lengths[s.path % paths.length]! || 1;
        const pose = splinePose(curve, s.t0 + (time * s.speed) / len, s.laneOffset);
        _q.setFromAxisAngle(_up, pose.heading);
        _p.set(pose.x, 0, pose.z);
        mesh.setMatrixAt(i, _m.compose(_p, _q, _s));
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  };
  update(0);
  return { group, meshes, update, count: specs.length };
}

