/**
 * Parametric rack generator (#106).
 *
 * One shared geometry per height class (frame, door, unit faces, LED quads), one shared shader-patched material, and
 * an `InstancedMesh` factory whose per-instance attributes drive everything dynamic on the GPU:
 *
 * - `instanceColor`  → LED colour (kind/tier). Only LED vertices are tinted; the body keeps its palette colour.
 * - `rackPhase`      → blink phase offset (0..1) so racks don't blink in sync.
 * - `rackHealth`     → 0 healthy … 1 repairing: amber/red pulsing tint and fast LED blink.
 * - `overlayColor` + `overlayMix` → info-overlay recolour hook (#139): mixes the whole rack toward `overlayColor`.
 *
 * Blinking is a shared time uniform (`setRackTime`) — zero per-frame CPU work per rack.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  InstancedBufferAttribute,
  InstancedMesh,
  MeshLambertMaterial,
  PlaneGeometry,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { box, mergeParts, part } from "./geo";
import { getMaterialRegistry, getMaterials } from "./materials";
import { PALETTE, type SwatchName } from "./palette";
import {
  RACK_DEPTH,
  RACK_FRAME_HEIGHT,
  RACK_HEIGHT_CLASSES,
  RACK_UNIT_HEIGHT,
  RACK_WIDTH_BY_CLASS,
  nearestHeightClass,
  type RackHeightClass,
  type RackWidthClass,
} from "./rackFormFactor";
import type { RackKind } from "@datacenter-tycoon/game-logic";

/** Shared uniforms; one object so every rack material (and every instanced mesh) animates from one clock. */
export const rackUniforms = {
  uTime: { value: 0 },
  uLedIntensity: { value: 2.2 },
  uRepairColor: { value: new Color(PALETTE.repair) },
};

/** Advance the shared blink clock (seconds). Call from the render loop; costs one uniform write. */
export function setRackTime(seconds: number): void {
  rackUniforms.uTime.value = seconds;
}

export const RACK_LED_COLORS: Readonly<Record<RackKind, SwatchName>> = {
  compute: "ledCompute",
  memory: "ledMemory",
  storage: "ledStorage",
  gpu: "ledGpu",
};

/** LED colour for a rack kind; tier 0 racks are dimmer (a visible tier cue without extra geometry). */
export function rackLedColor(kind: RackKind, tier = 1, target: Color = new Color()): Color {
  target.set(PALETTE[RACK_LED_COLORS[kind]]);
  if (tier <= 0) target.multiplyScalar(0.65);
  return target;
}

function quad(w: number, h: number, swatch: SwatchName, x: number, y: number, z: number): BufferGeometry {
  // Front-facing (+Z) plane centred at (x, y, z).
  return part(new PlaneGeometry(w, h), swatch, { x, y, z });
}

function tagged(geometry: BufferGeometry, mask: number, phase: number): BufferGeometry {
  const n = geometry.getAttribute("position").count;
  geometry.setAttribute("ledMask", new BufferAttribute(new Float32Array(n).fill(mask), 1));
  geometry.setAttribute("ledPhase", new BufferAttribute(new Float32Array(n).fill(phase), 1));
  return geometry;
}

/** Deterministic pseudo-random phase for LED `k` (no Math.random: builders stay pure). */
function ledPhaseOf(k: number): number {
  const x = Math.sin(k * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Build one rack geometry. Origin at the base centre, front (door) faces +Z, width along X, depth along Z. */
export function buildRackGeometry(heightU: number, widthClass: RackWidthClass = "standard"): BufferGeometry {
  const W = RACK_WIDTH_BY_CLASS[widthClass];
  const D = RACK_DEPTH;
  const usable = heightU * RACK_UNIT_HEIGHT;
  const plinth = RACK_FRAME_HEIGHT / 2;
  const parts: BufferGeometry[] = [];
  const body = (g: BufferGeometry): void => {
    parts.push(tagged(g, 0, 0));
  };

  // Frame: plinth, cap and the body shell.
  body(box(W, plinth, D, "rackFrame"));
  body(box(W + 0.02, plinth, D + 0.02, "rackFrame", { y: plinth + usable }));
  body(box(W - 0.04, usable, D - 0.04, "rackBody", { y: plinth }));
  // Door slab on the front.
  const doorY = plinth + 0.02;
  body(box(W - 0.06, usable - 0.04, 0.03, "rackDoor", { y: doorY, z: D / 2 - 0.005 }));
  // Door handle.
  body(box(0.025, 0.28, 0.03, "metalLight", { x: W / 2 - 0.07, y: plinth + usable / 2 - 0.14, z: D / 2 + 0.025 }));

  // Unit faces: one front quad per 4U group (alternating shades) + two LED quads per group.
  const groups = Math.max(1, Math.round(heightU / 4));
  const groupH = (usable - 0.08) / groups;
  const faceZ = D / 2 + 0.0115;
  const faceW = W - 0.14;
  for (let k = 0; k < groups; k += 1) {
    const cy = plinth + 0.04 + groupH * (k + 0.5);
    body(quad(faceW, groupH - 0.012, k % 2 === 0 ? "rackPanel" : "rackPanelLight", -0.015, cy, faceZ));
    for (let j = 0; j < 2; j += 1) {
      const lx = -W / 2 + 0.1 + j * 0.05;
      parts.push(tagged(quad(0.034, 0.026, "metalLight", lx, cy + (j === 0 ? 0.02 : -0.02), faceZ + 0.001), 1, ledPhaseOf(k * 2 + j)));
    }
  }
  // Vertical status strip down the hinge side of the door (steady glow, phase 0 → follows rack phase only).
  parts.push(tagged(quad(0.014, usable - 0.16, "metalLight", W / 2 - 0.045, plinth + usable / 2, faceZ + 0.001), 1, 0));

  const merged = mergeParts(parts);
  merged.name = `rack-${heightU}U-${widthClass}`;
  return merged;
}

const geometryCache = new Map<string, BufferGeometry>();

/**
 * Shared rack geometry for a height class (and width class). Every rack of that class uses the SAME geometry object;
 * callers must not mutate or dispose it.
 */
export function getRackGeometry(heightClass: number, widthClass: RackWidthClass = "standard"): BufferGeometry {
  const h: RackHeightClass = (RACK_HEIGHT_CLASSES as readonly number[]).includes(heightClass)
    ? (heightClass as RackHeightClass)
    : nearestHeightClass(heightClass);
  const key = `${h}:${widthClass}`;
  let g = geometryCache.get(key);
  if (!g) {
    g = buildRackGeometry(h, widthClass);
    g.userData.shared = true; // cached and reused by every scene: scene disposal (`engine/disposal.ts`) must skip it
    geometryCache.set(key, g);
  }
  return g;
}

export function disposeRackGeometries(): void {
  for (const g of geometryCache.values()) g.dispose();
  geometryCache.clear();
}

const VERTEX_DECLS = /* glsl */ `
attribute float ledMask;
attribute float ledPhase;
attribute float rackPhase;
attribute float rackHealth;
attribute vec3 overlayColor;
attribute float overlayMix;
varying float vLedMask;
varying float vPhase;
varying float vHealth;
varying vec3 vOverlayColor;
varying float vOverlayMix;
varying vec3 vLedColor;
`;

const VERTEX_BODY = /* glsl */ `
#ifdef USE_INSTANCING_COLOR
  vLedColor = instanceColor.rgb;
#else
  vLedColor = vec3( 1.0 );
#endif
vLedMask = ledMask;
vPhase = fract( rackPhase + ledPhase );
vHealth = rackHealth;
vOverlayColor = overlayColor;
vOverlayMix = overlayMix;
`;

const FRAGMENT_DECLS = /* glsl */ `
uniform float uTime;
uniform float uLedIntensity;
uniform vec3 uRepairColor;
varying float vLedMask;
varying float vPhase;
varying float vHealth;
varying vec3 vOverlayColor;
varying float vOverlayMix;
varying vec3 vLedColor;
`;

// Replaces <color_fragment>: instance colour must NOT tint the body, only LEDs (handled as emissive below).
const FRAGMENT_COLOR = /* glsl */ `
float repairPulse = 0.5 + 0.5 * sin( uTime * 5.0 );
diffuseColor.rgb = mix( diffuseColor.rgb, uRepairColor, vHealth * ( 0.22 + 0.2 * repairPulse ) * ( 1.0 - vLedMask ) );
diffuseColor.rgb = mix( diffuseColor.rgb, vOverlayColor, vOverlayMix );
diffuseColor.rgb *= mix( 1.0, 0.25, vLedMask );
`;

const FRAGMENT_EMISSIVE = /* glsl */ `
#include <emissivemap_fragment>
float ledRate = mix( 1.2, 4.5, vHealth );
float ledOn = step( 0.5, fract( uTime * ledRate + vPhase ) );
float ledLevel = mix( 0.2, 1.0, ledOn );
vec3 ledRgb = mix( vLedColor, uRepairColor, vHealth );
totalEmissiveRadiance += ledRgb * ( ledLevel * vLedMask * uLedIntensity * ( 1.0 - vOverlayMix * 0.85 ) );
`;

function replaceOnce(source: string, needle: string, replacement: string): string {
  if (!source.includes(needle)) throw new Error(`rack shader patch: missing chunk ${needle}`);
  return source.replace(needle, replacement);
}

/** The `onBeforeCompile` patch. Exported for tests; throws if three's lambert shader no longer has the expected chunks. */
export function patchRackShader(shader: { uniforms: Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string }): void {
  shader.uniforms.uTime = rackUniforms.uTime;
  shader.uniforms.uLedIntensity = rackUniforms.uLedIntensity;
  shader.uniforms.uRepairColor = rackUniforms.uRepairColor;
  shader.vertexShader = replaceOnce(shader.vertexShader, "#include <common>", `#include <common>\n${VERTEX_DECLS}`);
  shader.vertexShader = replaceOnce(shader.vertexShader, "#include <color_vertex>", `#include <color_vertex>\n${VERTEX_BODY}`);
  shader.fragmentShader = replaceOnce(shader.fragmentShader, "#include <common>", `#include <common>\n${FRAGMENT_DECLS}`);
  shader.fragmentShader = replaceOnce(shader.fragmentShader, "#include <color_fragment>", FRAGMENT_COLOR);
  shader.fragmentShader = replaceOnce(shader.fragmentShader, "#include <emissivemap_fragment>", FRAGMENT_EMISSIVE);
}

/** Create a rack material (palette-mapped Lambert + shader patch). Prefer {@link getRackMaterial} for the shared one. */
export function createRackInstancedMaterial(): MeshLambertMaterial {
  const mat = new MeshLambertMaterial({ map: getMaterials().paletteTexture });
  mat.name = "rack";
  mat.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => patchRackShader(shader);
  mat.customProgramCacheKey = () => "dctycoon-rack-v1";
  return mat;
}

let sharedRackMaterial: MeshLambertMaterial | null = null;

/** The shared, registered rack material (all rack `InstancedMesh`es use this one). */
export function getRackMaterial(): MeshLambertMaterial {
  const registry = getMaterialRegistry();
  if (!sharedRackMaterial || !registry.has(sharedRackMaterial)) {
    sharedRackMaterial = registry.register("rack", createRackInstancedMaterial());
  }
  return sharedRackMaterial;
}

export interface RackInstanceData {
  /** LED colour (use {@link rackLedColor}). */
  led: Color;
  /** Blink phase 0..1. */
  phase?: number;
  /** True while the rack is `repairing`. */
  repairing?: boolean;
  /** Info-overlay colour; `mix` 0 = off. */
  overlayColor?: Color;
  overlayMix?: number;
}

export interface RackInstancedMesh extends InstancedMesh {
  readonly rackHeightClass: RackHeightClass;
}

/**
 * An `InstancedMesh` for racks of one height class. The returned mesh owns a thin wrapper geometry that SHARES the
 * vertex buffers of {@link getRackGeometry} and adds its own per-instance attributes, so several meshes can coexist.
 */
export function createRackInstancedMesh(heightClass: number, capacity: number, widthClass: RackWidthClass = "standard"): RackInstancedMesh {
  const base = getRackGeometry(heightClass, widthClass);
  const geometry = new BufferGeometry();
  for (const [name, attr] of Object.entries(base.attributes)) geometry.setAttribute(name, attr);
  geometry.setIndex(base.index);
  geometry.boundingBox = base.boundingBox?.clone() ?? null;
  geometry.boundingSphere = base.boundingSphere?.clone() ?? null;
  geometry.setAttribute("rackPhase", new InstancedBufferAttribute(new Float32Array(capacity), 1));
  geometry.setAttribute("rackHealth", new InstancedBufferAttribute(new Float32Array(capacity), 1));
  geometry.setAttribute("overlayColor", new InstancedBufferAttribute(new Float32Array(capacity * 3), 3));
  geometry.setAttribute("overlayMix", new InstancedBufferAttribute(new Float32Array(capacity), 1));
  const mesh = new InstancedMesh(geometry, getRackMaterial(), capacity) as unknown as RackInstancedMesh;
  // Allocate instanceColor so USE_INSTANCING_COLOR is defined from the first compile.
  mesh.setColorAt(0, new Color(1, 1, 1));
  mesh.count = 0; // SceneSync owns `count`; an empty mesh draws nothing
  Object.defineProperty(mesh, "rackHeightClass", { value: nearestHeightClass(heightClass) });
  mesh.name = `racks-${base.name}`;
  return mesh;
}

/** Write the dynamic attributes of one instance (does not touch the matrix). Marks only changed buffers dirty. */
export function setRackInstance(mesh: InstancedMesh, index: number, data: RackInstanceData): void {
  const g = mesh.geometry;
  mesh.setColorAt(index, data.led);
  (mesh.instanceColor as InstancedBufferAttribute).needsUpdate = true;
  const phase = g.getAttribute("rackPhase") as InstancedBufferAttribute;
  phase.setX(index, data.phase ?? 0);
  phase.needsUpdate = true;
  const health = g.getAttribute("rackHealth") as InstancedBufferAttribute;
  health.setX(index, data.repairing ? 1 : 0);
  health.needsUpdate = true;
  const oc = g.getAttribute("overlayColor") as InstancedBufferAttribute;
  const c = data.overlayColor;
  oc.setXYZ(index, c?.r ?? 0, c?.g ?? 0, c?.b ?? 0);
  oc.needsUpdate = true;
  const om = g.getAttribute("overlayMix") as InstancedBufferAttribute;
  om.setX(index, data.overlayMix ?? 0);
  om.needsUpdate = true;
}

/** Overlay-only update (info overlays recolour racks through attributes only: no geometry rebuild, no new draw calls). */
export function setRackOverlay(mesh: InstancedMesh, index: number, color: Color | null, mix: number): void {
  const g = mesh.geometry;
  const oc = g.getAttribute("overlayColor") as InstancedBufferAttribute;
  oc.setXYZ(index, color?.r ?? 0, color?.g ?? 0, color?.b ?? 0);
  oc.needsUpdate = true;
  const om = g.getAttribute("overlayMix") as InstancedBufferAttribute;
  om.setX(index, mix);
  om.needsUpdate = true;
}
