/**
 * Cutaway (#137): makes the interior visible from outside without transparency sorting.
 *
 * - **Roof**: screen-door dithered by the camera's distance to the hall. Hidden while you are "in" the hall (every zoom
 *   level the camera rig allows except the farthest), it fades back in as you zoom out to the exterior view. While the
 *   player is building it stays off at any distance (`liftHallRoof`): a click must never fill a slot nobody can see.
 * - **Walls facing the camera** are cut down to a low sill (waist height). The cut is a discard above a world height with
 *   a dithered band, so the wall edge dissolves instead of popping. Which walls face the camera is decided in the shader
 *   from the view matrix (`viewMatrix` row 2 = world-space direction toward the camera), so it follows the camera rig's
 *   yaw every frame with no CPU work and works for perspective and orthographic cameras alike.
 *
 * Everything is `discard` + a 4×4 Bayer matrix on `gl_FragCoord`: opaque materials only, no sorting artefacts. The
 * matching pure functions below mirror the GLSL and are what the tests exercise.
 */
import {
  MeshLambertMaterial,
  Vector2,
  Vector3,
  type Group,
  type Material,
  type Mesh,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { GLASS_PROGRAM_KEY, patchGlassShader } from "../../render/glass";
import { getMaterialRegistry, getMaterials } from "../../render/materials";
import type { Shell } from "../../render/shells";

export type CutawayMode = "wall" | "post" | "roof";

/** Shared by every cutaway material; the hall scene sets the values for the hall on screen. */
export const hallCutawayUniforms = {
  /** x: world height above which camera-facing walls disappear, y: height of the dithered band below it. */
  uWallCut: { value: new Vector2(0.95, 0.3) },
  /** x: camera distance at/below which the roof is fully hidden, y: distance at/above which it is fully visible. */
  uRoofFade: { value: new Vector2(80, 100) },
  uHallCenter: { value: new Vector3() },
  /** 1 while the roof is lifted for building, else 0. */
  uRoofLift: { value: 0 },
};

/** Takes the roof off (or puts it back to its distance fade). Returns `true` when that changed something. */
export function liftHallRoof(lifted: boolean): boolean {
  const value = lifted ? 1 : 0;
  if (hallCutawayUniforms.uRoofLift.value === value) return false;
  hallCutawayUniforms.uRoofLift.value = value;
  return true;
}

/** Default sill height of a cut wall (metres). */
export const WALL_SILL_HEIGHT = 0.95;
export const WALL_DITHER_BAND = 0.3;

// ── pure mirrors of the shader maths ───────────────────────────────────────────

export function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * 0 for a wall turned away from the camera … 1 for a wall facing it. `outward` is the wall's outward horizontal normal,
 * `toCamera` the horizontal direction from the scene toward the camera (both unit length).
 */
export function wallFacing(outward: readonly [number, number], toCamera: readonly [number, number]): number {
  return smoothstep01(0.05, 0.45, outward[0] * toCamera[0] + outward[1] * toCamera[1]);
}

/** Horizontal direction toward a camera at `yawDeg` (see `engine/cameraMath.computeCameraPose`). */
export function toCameraForYaw(yawDeg: number): [number, number] {
  const yaw = (yawDeg * Math.PI) / 180;
  return [Math.sin(yaw), Math.cos(yaw)];
}

/** Fade (0 = intact … 1 = fully dithered away) of a wall fragment at world height `y`. */
export function wallFade(facing: number, y: number, sill = WALL_SILL_HEIGHT, band = WALL_DITHER_BAND): number {
  const limit = facing * sill + (1 - facing) * 1000; // GLSL `mix(1000.0, sill, facing)`
  return Math.min(1, Math.max(0, (y - (limit - band)) / band));
}

/** Roof visibility 0 (hidden) … 1 (opaque) for a camera `distance` from the hall. */
export function roofVisibility(distance: number, hideBelow: number, showAbove: number): number {
  return smoothstep01(hideBelow, showAbove, distance);
}

/** 4×4 Bayer threshold in [0, 1) for a pixel, identical to the shader's `cutBayer4`. */
export function bayer4(px: number, py: number): number {
  const b2 = (x: number, y: number): number => {
    const fx = Math.floor(x);
    const fy = Math.floor(y);
    const v = fx / 2 + fy * fy * 0.75;
    return v - Math.floor(v);
  };
  return b2(px * 0.5, py * 0.5) * 0.25 + b2(px, py);
}

/** A fragment is discarded when its fade exceeds the Bayer threshold. */
export function isDithered(fade: number, px: number, py: number): boolean {
  return fade > bayer4(px, py);
}

// ── shader patch ───────────────────────────────────────────────────────────────

const VERTEX_DECLS = /* glsl */ `
uniform vec3 uHallCenter;
varying vec3 vCutWorld;
varying vec3 vCutOut;
`;

const VERTEX_BODY = (mode: CutawayMode): string => /* glsl */ `
#include <begin_vertex>
vec4 cutWorld = modelMatrix * vec4( transformed, 1.0 );
vCutWorld = cutWorld.xyz;
${
  mode === "post"
    ? "vCutOut = vec3( cutWorld.x - uHallCenter.x, 0.0, cutWorld.z - uHallCenter.z );"
    : "vCutOut = ( modelMatrix * vec4( 0.0, 0.0, 1.0, 0.0 ) ).xyz;"
}
`;

const FRAGMENT_DECLS = /* glsl */ `
uniform vec2 uWallCut;
uniform vec2 uRoofFade;
uniform vec3 uHallCenter;
uniform float uRoofLift;
varying vec3 vCutWorld;
varying vec3 vCutOut;
float cutBayer2( vec2 a ) { a = floor( a ); return fract( a.x / 2.0 + a.y * a.y * 0.75 ); }
float cutBayer4( vec2 a ) { return cutBayer2( 0.5 * a ) * 0.25 + cutBayer2( a ); }
`;

const FRAGMENT_BODY = (mode: CutawayMode): string =>
  mode === "roof"
    ? /* glsl */ `
#include <clipping_planes_fragment>
float cutRoofVisible = smoothstep( uRoofFade.x, uRoofFade.y, distance( cameraPosition, uHallCenter ) ) * ( 1.0 - uRoofLift );
if ( ( 1.0 - cutRoofVisible ) > cutBayer4( gl_FragCoord.xy ) ) discard;
`
    : /* glsl */ `
#include <clipping_planes_fragment>
vec2 cutToCamera = normalize( vec2( viewMatrix[ 0 ][ 2 ], viewMatrix[ 2 ][ 2 ] ) );
float cutFacing = smoothstep( 0.05, 0.45, dot( normalize( vCutOut.xz ), cutToCamera ) );
float cutLimit = mix( 1000.0, uWallCut.x, cutFacing );
float cutFade = clamp( ( vCutWorld.y - ( cutLimit - uWallCut.y ) ) / uWallCut.y, 0.0, 1.0 );
if ( cutFade > cutBayer4( gl_FragCoord.xy ) ) discard;
`;

function replaceOnce(source: string, needle: string, replacement: string): string {
  if (!source.includes(needle)) throw new Error(`hall cutaway shader patch: missing chunk ${needle}`);
  return source.replace(needle, replacement);
}

/** The `onBeforeCompile` patch (exported for tests; throws if three's Lambert shader loses an expected chunk). */
export function patchCutawayShader(
  shader: { uniforms: Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string },
  mode: CutawayMode,
): void {
  shader.uniforms.uWallCut = hallCutawayUniforms.uWallCut;
  shader.uniforms.uRoofFade = hallCutawayUniforms.uRoofFade;
  shader.uniforms.uHallCenter = hallCutawayUniforms.uHallCenter;
  shader.uniforms.uRoofLift = hallCutawayUniforms.uRoofLift;
  shader.vertexShader = replaceOnce(shader.vertexShader, "#include <common>", `#include <common>\n${VERTEX_DECLS}`);
  shader.vertexShader = replaceOnce(shader.vertexShader, "#include <begin_vertex>", VERTEX_BODY(mode));
  shader.fragmentShader = replaceOnce(shader.fragmentShader, "#include <common>", `#include <common>\n${FRAGMENT_DECLS}`);
  shader.fragmentShader = replaceOnce(shader.fragmentShader, "#include <clipping_planes_fragment>", FRAGMENT_BODY(mode));
}

export interface HallCutawayMaterials {
  wall: MeshLambertMaterial;
  glass: MeshLambertMaterial;
  post: MeshLambertMaterial;
  roof: MeshLambertMaterial;
}

function cutawayMaterial(name: string, mode: CutawayMode, source: MeshLambertMaterial): MeshLambertMaterial {
  const material = new MeshLambertMaterial({
    map: source.map,
    side: source.side,
    transparent: source.transparent,
    opacity: source.opacity,
    depthWrite: source.depthWrite,
  });
  // The hall's glass walls keep the fake-glass look (#151): chain its patch after the cutaway discard.
  const isGlass = source === getMaterials().glass;
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    patchCutawayShader(shader, mode);
    if (isGlass) patchGlassShader(shader);
  };
  material.customProgramCacheKey = () => `dctycoon-hall-cutaway-${mode}${isGlass ? `-${GLASS_PROGRAM_KEY}` : ""}`;
  return getMaterialRegistry().register(name, material);
}

let cached: HallCutawayMaterials | null = null;

/** The registered cutaway materials (palette look, plus the dither discard). One of each, shared by every hall visit. */
export function getHallCutawayMaterials(): HallCutawayMaterials {
  const registry = getMaterialRegistry();
  if (cached && registry.has(cached.wall)) return cached;
  const { palette, glass } = getMaterials();
  cached = {
    wall: cutawayMaterial("hall-wall", "wall", palette),
    glass: cutawayMaterial("hall-glass", "wall", glass),
    post: cutawayMaterial("hall-post", "post", palette),
    roof: cutawayMaterial("hall-roof", "roof", palette),
  };
  return cached;
}

function swapMaterials(group: Group, map: (material: Material, mesh: Mesh) => Material | undefined): void {
  group.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const next = map(mesh.material, mesh);
    if (next) mesh.material = next;
  });
}

/** Points a built shell's walls, corner posts and roof at the cutaway materials. */
export function applyCutawayMaterials(shell: Pick<Shell, "walls" | "frame" | "roof">, materials = getHallCutawayMaterials()): void {
  const { palette, glass } = getMaterials();
  // The roof and the camera-facing walls are dithered away (see above) but a shadow map would still see all of them and
  // put the interior in stripes of shade, so they receive shadows but do not cast any. (look/shadows.ts: `userData.look`
  // overrides the automatic flags for the subtree.)
  shell.roof.userData.look = { cast: false };
  for (const wall of Object.values(shell.walls)) wall.userData.look = { cast: false };
  for (const wall of Object.values(shell.walls)) {
    swapMaterials(wall, (m) => (m === glass ? materials.glass : m === palette ? materials.wall : undefined));
  }
  swapMaterials(shell.frame, (m, mesh) => (mesh.name === "corner-posts" && m === palette ? materials.post : undefined));
  swapMaterials(shell.roof, (m) => (m === palette ? materials.roof : undefined));
}

/** Sets the uniforms for a hall: roof fade distances from the camera bounds, centre at the building middle. */
export function configureCutaway(options: { maxDistance: number; wallHeight: number; sill?: number }): void {
  hallCutawayUniforms.uRoofFade.value.set(options.maxDistance * 0.78, options.maxDistance * 0.9);
  hallCutawayUniforms.uHallCenter.value.set(0, options.wallHeight / 2, 0);
  hallCutawayUniforms.uWallCut.value.set(options.sill ?? WALL_SILL_HEIGHT, WALL_DITHER_BAND);
}
