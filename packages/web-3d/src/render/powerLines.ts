/** Power poles + catenary lines (#111): instanced poles, wires as TubeGeometry along sagging curves. */
import { BufferGeometry, Group, QuadraticBezierCurve3, TubeGeometry, Vector3 } from "three";
import { box, cylinder, groupOf, instancesFrom, mergeParts, meshOf, part } from "./geo";
import { getMaterials } from "./materials";

export interface PowerLineOptions {
  /** World-space polyline (ground level) the line follows, e.g. along district roads. */
  path: readonly { x: number; z: number }[];
  /** Distance between poles along the path (m). */
  poleSpacing?: number;
  /** Sag at mid-span (m). */
  sag?: number;
  /** Pole height (m). */
  poleHeight?: number;
}

const WIRE_OFFSETS = [-0.7, 0, 0.7]; // across the crossarm

/** Wooden utility pole with crossarm and three insulators. Base at y = 0, crossarm along local X. */
export function buildPoleGeometry(height = 7.5): BufferGeometry {
  const parts: BufferGeometry[] = [
    cylinder(0.1, 0.14, height, "wood", {}, 6),
    box(2, 0.12, 0.12, "woodDark", { y: height - 0.5 }),
  ];
  for (const x of WIRE_OFFSETS) parts.push(cylinder(0.04, 0.05, 0.22, "concreteLight", { x, y: height - 0.4 }, 5));
  return mergeParts(parts);
}

/** Parabolic "catenary": quadratic Bézier whose midpoint hangs `sag` below the chord. */
export function sagCurve(a: Vector3, b: Vector3, sag: number): QuadraticBezierCurve3 {
  const control = a.clone().add(b).multiplyScalar(0.5);
  control.y -= sag * 2;
  return new QuadraticBezierCurve3(a.clone(), control, b.clone());
}

/** Resample the polyline at fixed arc-length spacing. Always includes the first and last point. */
export function samplePath(path: readonly { x: number; z: number }[], spacing: number): { x: number; z: number; dirX: number; dirZ: number }[] {
  const out: { x: number; z: number; dirX: number; dirZ: number }[] = [];
  if (path.length < 2) return out;
  const total = path.slice(1).reduce((acc, p, i) => acc + Math.hypot(p.x - path[i]!.x, p.z - path[i]!.z), 0);
  if (total === 0) return out;
  const n = Math.max(1, Math.round(total / spacing));
  const step = total / n;
  let seg = 0;
  let segStart = 0;
  for (let i = 0; i <= n; i += 1) {
    const d = i * step;
    while (seg < path.length - 2 && segStart + Math.hypot(path[seg + 1]!.x - path[seg]!.x, path[seg + 1]!.z - path[seg]!.z) < d - 1e-9) {
      segStart += Math.hypot(path[seg + 1]!.x - path[seg]!.x, path[seg + 1]!.z - path[seg]!.z);
      seg += 1;
    }
    const p0 = path[seg]!;
    const p1 = path[seg + 1]!;
    const len = Math.hypot(p1.x - p0.x, p1.z - p0.z) || 1;
    const t = Math.min(1, Math.max(0, (d - segStart) / len));
    out.push({ x: p0.x + (p1.x - p0.x) * t, z: p0.z + (p1.z - p0.z) * t, dirX: (p1.x - p0.x) / len, dirZ: (p1.z - p0.z) / len });
  }
  return out;
}

/**
 * Poles (one `InstancedMesh`) and wires (one merged mesh) along `path`. Poles are oriented so the crossarm is
 * perpendicular to the line direction.
 */
export function buildPowerLine({ path, poleSpacing = 18, sag = 0.9, poleHeight = 7.5 }: PowerLineOptions): Group {
  const g = groupOf("power-line");
  const samples = samplePath(path, poleSpacing);
  g.userData = { poles: samples.length, spans: Math.max(0, samples.length - 1) };
  if (samples.length < 2) return g;
  const m = getMaterials().palette;
  g.add(
    instancesFrom(
      buildPoleGeometry(poleHeight),
      m,
      // crossarm runs along local X; rotate so local X ⟂ direction: ry = atan2(dir.x, dir.z)... local X after ry maps to (cos, -sin)
      samples.map((s) => ({ x: s.x, z: s.z, ry: Math.atan2(s.dirX, s.dirZ) })),
      "poles",
    ),
  );
  const wires: BufferGeometry[] = [];
  const attachY = poleHeight - 0.2;
  for (let i = 0; i < samples.length - 1; i += 1) {
    const a = samples[i]!;
    const b = samples[i + 1]!;
    for (const off of WIRE_OFFSETS) {
      // perpendicular to direction on the ground plane: local X after ry=atan2(dx,dz) is (dz, -dx)
      const pa = new Vector3(a.x + a.dirZ * off, attachY, a.z - a.dirX * off);
      const pb = new Vector3(b.x + b.dirZ * off, attachY, b.z - b.dirX * off);
      wires.push(part(new TubeGeometry(sagCurve(pa, pb, sag), 8, 0.035, 3, false), "black"));
    }
  }
  g.add(meshOf(mergeParts(wires), m, "wires"));
  return g;
}
