/**
 * GPU-driven traffic (#133). Vehicles circulate around road blocks; every vehicle's position and heading is computed in
 * the vertex shader from a shared time uniform and per-instance loop attributes, so the CPU does nothing per frame and each
 * vehicle kind is one draw call. Loops are rounded rectangles along the road centrelines (a closed road spline per block).
 */
import {
  BufferGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  Box3,
  Vector3,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { VEHICLE_KINDS, getMaterials, getVehicleGeometry } from "../../render";
import { hash01 } from "../../render/random";
import { isRoad, tileCenterX, tileCenterZ, type District } from "./districtGenerator";

export interface TrafficLoop {
  /** Loop centre (world). */
  cx: number;
  cz: number;
  /** Half extents of the lane centreline rectangle. */
  hx: number;
  hz: number;
}

/** Closed road loops: rectangles of road whose whole perimeter is road (around one block or several). Nearest first. */
export function findRoadLoops(d: District): TrafficLoop[] {
  const rowIsRoad = (r: number): boolean => d.roads[r]!.filter(Boolean).length >= d.cols * 0.6;
  const colIsRoad = (c: number): boolean => {
    let n = 0;
    for (let r = 0; r < d.rows; r += 1) if (d.roads[r]![c]) n += 1;
    return n >= d.rows * 0.6;
  };
  const rows = Array.from({ length: d.rows }, (_, r) => r).filter(rowIsRoad);
  const cols = Array.from({ length: d.cols }, (_, c) => c).filter(colIsRoad);
  const loops: (TrafficLoop & { dist: number })[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    for (let j = i + 1; j < Math.min(rows.length, i + 3); j += 1) {
      for (let k = 0; k < cols.length; k += 1) {
        for (let m = k + 1; m < Math.min(cols.length, k + 3); m += 1) {
          const t = rows[i]!;
          const bt = rows[j]!;
          const l = cols[k]!;
          const r = cols[m]!;
          let complete = true;
          for (let c = l; c <= r && complete; c += 1) complete = isRoad(d, c, t) && isRoad(d, c, bt);
          for (let rr = t; rr <= bt && complete; rr += 1) complete = isRoad(d, l, rr) && isRoad(d, r, rr);
          if (!complete) continue;
          const x0 = tileCenterX(d, l);
          const x1 = tileCenterX(d, r);
          const z0 = tileCenterZ(d, t);
          const z1 = tileCenterZ(d, bt);
          const cx = (x0 + x1) / 2;
          const cz = (z0 + z1) / 2;
          loops.push({ cx, cz, hx: (x1 - x0) / 2, hz: (z1 - z0) / 2, dist: Math.hypot(cx, cz) });
        }
      }
    }
  }
  return loops.sort((a, b) => a.dist - b.dist || a.cx - b.cx || a.cz - b.cz || a.hx - b.hx || a.hz - b.hz).map(({ dist: _dist, ...loop }) => loop);
}

export interface TrafficVehicle {
  kind: number;
  loop: TrafficLoop & { hx: number; hz: number };
  radius: number;
  s0: number;
  speed: number;
  dir: 1 | -1;
}

const LANE = 1.15;
const CORNER_RADIUS = 3.6;

/** Deterministic vehicle plan from a seed. */
export function planTraffic(seed: number, loops: readonly TrafficLoop[], maxLoops = 14, targetVehicles = 60): TrafficVehicle[] {
  const out: TrafficVehicle[] = [];
  // Pick `maxLoops` of the 40 nearest loops (deterministically) so traffic is spread around the campus.
  const pool = loops.slice(0, 40).map((loop, i) => ({ loop, order: hash01(seed, i, 99) }));
  const chosen = pool.sort((a, b) => a.order - b.order).slice(0, maxLoops).map((p) => p.loop);
  const perLoop = Math.min(12, Math.max(5, Math.ceil(targetVehicles / Math.max(1, chosen.length))));
  chosen.forEach((loop, li) => {
    for (let i = 0; i < perLoop; i += 1) {
      const dir: 1 | -1 = hash01(seed, li, i, 1) < 0.5 ? 1 : -1;
      // Right-hand traffic: clockwise (dir +1) drives on the inside lane, counter-clockwise on the outside lane.
      const lane = dir === 1 ? -LANE : LANE;
      const r = hash01(seed, li, i, 2);
      const lx = loop.hx + lane;
      const lz = loop.hz + lane;
      const perimeter = 2 * (2 * (lx - CORNER_RADIUS) + 2 * (lz - CORNER_RADIUS)) + 2 * Math.PI * CORNER_RADIUS;
      out.push({
        kind: r < 0.14 ? 4 + ((li + i) % 2) : (li + i) % 4,
        loop: { ...loop, hx: lx, hz: lz },
        radius: CORNER_RADIUS,
        s0: hash01(seed, li, i, 3) * perimeter,
        speed: 5 + hash01(seed, li, i, 4) * 4,
        dir,
      });
    }
  });
  return out;
}

const VERTEX_DECLS = /* glsl */ `
attribute vec4 aLoop;   // cx, cz, hx, hz
attribute vec4 aMotion; // corner radius, start distance, speed (m/s), direction (+1 / -1)
uniform float uTime;
vec2 rotDir( vec2 v, vec2 d ) { return vec2( v.x * d.y + v.y * d.x, - v.x * d.x + v.y * d.y ); }
`;

const NORMAL_CHUNK = /* glsl */ `
float tR = aMotion.x;
float tHx = aLoop.z;
float tHz = aLoop.w;
float tLx = 2.0 * ( tHx - tR );
float tLz = 2.0 * ( tHz - tR );
float tArc = 1.5707963 * tR;
float tPerim = 2.0 * ( tLx + tLz ) + 4.0 * tArc;
float tS = mod( aMotion.y + uTime * aMotion.z, tPerim );
if ( aMotion.w < 0.0 ) tS = tPerim - tS;
float s1 = tLx; float s2 = s1 + tArc; float s3 = s2 + tLz; float s4 = s3 + tArc;
float s5 = s4 + tLx; float s6 = s5 + tArc; float s7 = s6 + tLz;
vec2 tPos; vec2 tDir;
if ( tS < s1 ) { tPos = vec2( - tHx + tR + tS, - tHz ); tDir = vec2( 1.0, 0.0 ); }
else if ( tS < s2 ) { float a = ( tS - s1 ) / tR - 1.5707963; tPos = vec2( tHx - tR, - tHz + tR ) + tR * vec2( cos( a ), sin( a ) ); tDir = vec2( - sin( a ), cos( a ) ); }
else if ( tS < s3 ) { tPos = vec2( tHx, - tHz + tR + ( tS - s2 ) ); tDir = vec2( 0.0, 1.0 ); }
else if ( tS < s4 ) { float a = ( tS - s3 ) / tR; tPos = vec2( tHx - tR, tHz - tR ) + tR * vec2( cos( a ), sin( a ) ); tDir = vec2( - sin( a ), cos( a ) ); }
else if ( tS < s5 ) { tPos = vec2( tHx - tR - ( tS - s4 ), tHz ); tDir = vec2( - 1.0, 0.0 ); }
else if ( tS < s6 ) { float a = ( tS - s5 ) / tR + 1.5707963; tPos = vec2( - tHx + tR, tHz - tR ) + tR * vec2( cos( a ), sin( a ) ); tDir = vec2( - sin( a ), cos( a ) ); }
else if ( tS < s7 ) { tPos = vec2( - tHx, tHz - tR - ( tS - s6 ) ); tDir = vec2( 0.0, - 1.0 ); }
else { float a = ( tS - s7 ) / tR + 3.1415927; tPos = vec2( - tHx + tR, - tHz + tR ) + tR * vec2( cos( a ), sin( a ) ); tDir = vec2( - sin( a ), cos( a ) ); }
if ( aMotion.w < 0.0 ) tDir = - tDir;
tPos += aLoop.xy;
#include <beginnormal_vertex>
objectNormal.xz = rotDir( objectNormal.xz, tDir );
`;

const POSITION_CHUNK = /* glsl */ `
#include <begin_vertex>
transformed.xz = rotDir( transformed.xz, tDir ) + tPos;
`;

function replaceOnce(source: string, needle: string, replacement: string): string {
  if (!source.includes(needle)) throw new Error(`traffic shader patch: missing chunk ${needle}`);
  return source.replace(needle, replacement);
}

export function patchTrafficShader(shader: { uniforms: Record<string, { value: unknown }>; vertexShader: string }, uTime: { value: number }): void {
  shader.uniforms.uTime = uTime;
  shader.vertexShader = replaceOnce(shader.vertexShader, "#include <common>", `#include <common>\n${VERTEX_DECLS}`);
  shader.vertexShader = replaceOnce(shader.vertexShader, "#include <beginnormal_vertex>", NORMAL_CHUNK);
  shader.vertexShader = replaceOnce(shader.vertexShader, "#include <begin_vertex>", POSITION_CHUNK);
}

export interface Traffic {
  group: Group;
  meshes: InstancedMesh[];
  readonly count: number;
  /** Bounding box of every loop (for off-screen culling of the whole system). */
  readonly bounds: Box3;
  setTime(seconds: number): void;
  dispose(): void;
}

const identity = new Matrix4();

export function createTraffic(vehicles: readonly TrafficVehicle[]): Traffic {
  const group = new Group();
  group.name = "traffic";
  const uTime = { value: 0 };
  const material = new MeshLambertMaterial({ map: getMaterials().paletteTexture });
  material.name = "traffic";
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => patchTrafficShader(shader, uTime);
  material.customProgramCacheKey = () => "dctycoon-traffic-v1";
  const meshes: InstancedMesh[] = [];
  const bounds = new Box3();
  for (const v of vehicles) {
    bounds.expandByPoint(new Vector3(v.loop.cx - v.loop.hx, 0, v.loop.cz - v.loop.hz));
    bounds.expandByPoint(new Vector3(v.loop.cx + v.loop.hx, 4, v.loop.cz + v.loop.hz));
  }
  const kinds = new Map<number, TrafficVehicle[]>();
  for (const v of vehicles) kinds.set(v.kind, [...(kinds.get(v.kind) ?? []), v]);
  for (const [kindIndex, list] of kinds) {
    const base = getVehicleGeometry(VEHICLE_KINDS[kindIndex % VEHICLE_KINDS.length]!);
    const geometry = new BufferGeometry();
    for (const [name, attr] of Object.entries(base.attributes)) geometry.setAttribute(name, attr);
    geometry.setIndex(base.index);
    const loop = new Float32Array(list.length * 4);
    const motion = new Float32Array(list.length * 4);
    list.forEach((v, i) => {
      loop.set([v.loop.cx, v.loop.cz, v.loop.hx, v.loop.hz], i * 4);
      motion.set([v.radius, v.s0, v.speed, v.dir], i * 4);
    });
    geometry.setAttribute("aLoop", new InstancedBufferAttribute(loop, 4));
    geometry.setAttribute("aMotion", new InstancedBufferAttribute(motion, 4));
    const mesh = new InstancedMesh(geometry, material, list.length);
    for (let i = 0; i < list.length; i += 1) mesh.setMatrixAt(i, identity);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false; // the vertex shader moves the instances
    mesh.name = `traffic-${VEHICLE_KINDS[kindIndex % VEHICLE_KINDS.length]!.id}`;
    meshes.push(mesh);
    group.add(mesh);
  }
  return {
    group,
    meshes,
    count: vehicles.length,
    bounds,
    setTime(seconds) {
      uTime.value = seconds;
    },
    dispose() {
      for (const m of meshes) {
        m.geometry.dispose();
        m.dispose();
      }
      material.dispose();
    },
  };
}
