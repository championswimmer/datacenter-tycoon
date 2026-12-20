/**
 * Mini worker characters (#119, #121): hard-hat workers as static low-poly meshes. The walk cycle (limb swing), body bob
 * and a ping-pong patrol along a short line are all computed in the vertex shader from a shared time uniform plus
 * per-instance attributes, so hundreds of workers cost ONE draw call per variant and zero per-frame CPU work.
 */
import {
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { box, groupOf, mergeParts, part } from "./geo";
import { getMaterialRegistry, getMaterials } from "./materials";
import { hash01 } from "./random";
import type { SwatchName } from "./palette";

export type WorkerVariant = "shirt" | "vest";
export const WORKER_VARIANTS: readonly WorkerVariant[] = ["shirt", "vest"];

export const workerUniforms = { uTime: { value: 0 } };
/** Advance the shared worker clock (seconds). */
export function setWorkerTime(seconds: number): void {
  workerUniforms.uTime.value = seconds;
}

const HIP_Y = 0.8;
const SHOULDER_Y = 1.38;

function limb(g: BufferGeometry, swing: number, pivotY: number): BufferGeometry {
  const n = g.getAttribute("position").count;
  g.setAttribute("limbSwing", new BufferAttribute(new Float32Array(n).fill(swing), 1));
  g.setAttribute("limbPivot", new BufferAttribute(new Float32Array(n).fill(pivotY), 1));
  return g;
}

/** Worker model: ~1.75 m tall, facing +Z, base at y = 0. Limbs carry `limbSwing` (±1) / `limbPivot` attributes. */
export function buildWorkerGeometry(variant: WorkerVariant = "shirt"): BufferGeometry {
  const top: SwatchName = variant === "vest" ? "vest" : "shirt";
  return mergeParts([
    // legs (swing in opposition)
    limb(box(0.15, 0.8, 0.17, "overalls", { x: 0.1 }), 1, HIP_Y),
    limb(box(0.15, 0.8, 0.17, "overalls", { x: -0.1 }), -1, HIP_Y),
    // torso
    limb(box(0.46, 0.58, 0.27, top, { y: HIP_Y }), 0, 0),
    // arms (opposite to the legs)
    limb(box(0.12, 0.56, 0.13, top, { x: 0.3, y: SHOULDER_Y - 0.56 }), -1, SHOULDER_Y),
    limb(box(0.12, 0.56, 0.13, top, { x: -0.3, y: SHOULDER_Y - 0.56 }), 1, SHOULDER_Y),
    // head, hat + brim
    limb(part(new CylinderGeometry(0.14, 0.14, 0.26, 8), "skin", { y: 1.51 }), 0, 0),
    limb(part(new CylinderGeometry(0.17, 0.17, 0.14, 8), "hardHat", { y: 1.65 }), 0, 0),
    limb(part(new CylinderGeometry(0.23, 0.23, 0.03, 8), "hardHat", { y: 1.63 }), 0, 0),
  ]);
}

const geoCache = new Map<WorkerVariant, BufferGeometry>();
export function getWorkerGeometry(variant: WorkerVariant = "shirt"): BufferGeometry {
  let g = geoCache.get(variant);
  if (!g) {
    g = buildWorkerGeometry(variant);
    g.name = `worker-${variant}`;
    g.userData.shared = true; // cached and reused by every scene
    geoCache.set(variant, g);
  }
  return g;
}

const VERTEX_DECLS = /* glsl */ `
attribute float limbSwing;
attribute float limbPivot;
attribute float workerPhase;
attribute vec3 patrol; // xy = local x/z patrol vector (metres), z = cycles per second
uniform float uTime;
vec2 rot2( vec2 v, float a ) { float c = cos( a ); float s = sin( a ); return vec2( v.x * c + v.y * s, - v.x * s + v.y * c ); }
`;

// Computed once at the start of main (before beginnormal_vertex) and reused by begin_vertex.
const NORMAL_CHUNK = /* glsl */ `
float wLen = length( patrol.xy );
float wCycle = uTime * patrol.z + workerPhase;
float wF = fract( wCycle );
float wTri = wF < 0.5 ? wF * 2.0 : 2.0 - wF * 2.0;
float wAng = wLen > 1e-4 ? atan( patrol.x, patrol.y ) + ( wF < 0.5 ? 0.0 : 3.14159265 ) : 0.0;
float wWalking = step( 1e-4, wLen * patrol.z );
#include <beginnormal_vertex>
objectNormal.xz = rot2( objectNormal.xz, wAng );
`;

const POSITION_CHUNK = /* glsl */ `
#include <begin_vertex>
float stepPhase = uTime * 6.0 + workerPhase * 6.2831853;
float swingAng = sin( stepPhase ) * 0.7 * limbSwing * ( 0.25 + 0.75 * wWalking );
float rel = transformed.y - limbPivot;
float zrel = transformed.z;
transformed.y = limbPivot + rel * cos( swingAng ) - zrel * sin( swingAng ) * step( 0.001, abs( limbSwing ) );
transformed.z = mix( zrel, rel * sin( swingAng ) + zrel * cos( swingAng ), step( 0.001, abs( limbSwing ) ) );
transformed.y += abs( sin( stepPhase ) ) * 0.05 * wWalking;
transformed.xz = rot2( transformed.xz, wAng );
transformed.xz += patrol.xy * ( wTri - 0.5 ) * step( 1e-4, wLen );
`;

function replaceOnce(source: string, needle: string, replacement: string): string {
  if (!source.includes(needle)) throw new Error(`worker shader patch: missing chunk ${needle}`);
  return source.replace(needle, replacement);
}

/** Shader patch (exported for tests). */
export function patchWorkerShader(shader: { uniforms: Record<string, { value: unknown }>; vertexShader: string }): void {
  shader.uniforms.uTime = workerUniforms.uTime;
  shader.vertexShader = replaceOnce(shader.vertexShader, "#include <common>", `#include <common>\n${VERTEX_DECLS}`);
  shader.vertexShader = replaceOnce(shader.vertexShader, "#include <beginnormal_vertex>", NORMAL_CHUNK);
  shader.vertexShader = replaceOnce(shader.vertexShader, "#include <begin_vertex>", POSITION_CHUNK);
}

let sharedWorkerMaterial: MeshLambertMaterial | null = null;

/** Shared, registered worker material (palette Lambert + animation patch). */
export function getWorkerMaterial(): MeshLambertMaterial {
  const registry = getMaterialRegistry();
  if (!sharedWorkerMaterial || !registry.has(sharedWorkerMaterial)) {
    const mat = new MeshLambertMaterial({ map: getMaterials().paletteTexture });
    mat.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => patchWorkerShader(shader);
    mat.customProgramCacheKey = () => "dctycoon-worker-v1";
    sharedWorkerMaterial = registry.register("worker", mat);
  }
  return sharedWorkerMaterial;
}

export interface WorkerSpec {
  x: number;
  z: number;
  /** Patrol vector in metres (local to the worker; heading follows it). `0,0` = stand and bob arms. */
  patrolX?: number;
  patrolZ?: number;
  /** Patrol cycles per second. */
  speed?: number;
  /** Phase offset 0..1. */
  phase?: number;
  variant?: WorkerVariant;
  y?: number;
  /** Yaw in radians of a standing worker (a patrolling worker turns to its heading in the shader). */
  ry?: number;
}

export interface WorkerCrowd {
  group: Group;
  meshes: InstancedMesh[];
  readonly count: number;
}

const _m = new Matrix4();
const _q = new Quaternion();
const _s = new Vector3(1, 1, 1);
const _up = new Vector3(0, 1, 0);

/** Build instanced workers: one `InstancedMesh` per variant used. Everything animated is GPU-side. */
export function createWorkerCrowd(specs: readonly WorkerSpec[]): WorkerCrowd {
  const group = groupOf("workers");
  const meshes: InstancedMesh[] = [];
  for (const variant of WORKER_VARIANTS) {
    const list = specs.filter((s) => (s.variant ?? "shirt") === variant);
    if (list.length === 0) continue;
    const base = getWorkerGeometry(variant);
    const geometry = new BufferGeometry();
    for (const [name, attr] of Object.entries(base.attributes)) geometry.setAttribute(name, attr);
    geometry.setIndex(base.index);
    const phase = new Float32Array(list.length);
    const patrol = new Float32Array(list.length * 3);
    const mesh = new InstancedMesh(geometry, getWorkerMaterial(), list.length);
    list.forEach((s, i) => {
      _q.setFromAxisAngle(_up, s.ry ?? 0);
      mesh.setMatrixAt(i, _m.compose(new Vector3(s.x, s.y ?? 0, s.z), _q, _s));
      phase[i] = s.phase ?? 0;
      patrol[i * 3] = s.patrolX ?? 0;
      patrol[i * 3 + 1] = s.patrolZ ?? 0;
      patrol[i * 3 + 2] = s.speed ?? 0.15;
    });
    geometry.setAttribute("workerPhase", new InstancedBufferAttribute(phase, 1));
    geometry.setAttribute("patrol", new InstancedBufferAttribute(patrol, 3));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false; // vertex shader moves instances; the static bounding sphere would be wrong
    mesh.name = `workers-${variant}`;
    meshes.push(mesh);
    group.add(mesh);
  }
  return { group, meshes, count: specs.length };
}

/** Deterministic scatter of `count` workers inside a `width × depth` rectangle (centred), patrolling short lines. */
export function planWorkers(seed: number, count: number, width: number, depth: number): WorkerSpec[] {
  return Array.from({ length: count }, (_, i) => {
    const ang = hash01(seed, i, 3) * Math.PI * 2;
    const len = 2 + hash01(seed, i, 4) * 6;
    return {
      x: (hash01(seed, i, 1) - 0.5) * width,
      z: (hash01(seed, i, 2) - 0.5) * depth,
      patrolX: Math.sin(ang) * len,
      patrolZ: Math.cos(ang) * len,
      speed: 0.06 + hash01(seed, i, 5) * 0.08,
      phase: hash01(seed, i, 6),
      variant: hash01(seed, i, 7) < 0.4 ? "vest" : "shirt",
    };
  });
}
