/**
 * Fake glass (#151): no transmission, no extra render pass. A transparent Lambert (opacity 0.2–0.35, `depthWrite: false`)
 * patched with `onBeforeCompile` to add
 *
 * - a **fresnel edge** (more opaque and more reflective at grazing angles),
 * - a **fake reflection**: the reflected view vector indexes a sky gradient (horizon haze → sky blue) with a faint diagonal
 *   sheen band, so panes read as glass without sampling any environment map,
 * - **night windows**: the shared `nightGlow` uniform adds a warm interior glow (the windows light up at night, #152).
 *
 * The patch is a pure string transform ({@link patchGlassShader}) so other materials built from the glass one (the hall's
 * cutaway walls) can chain it after their own patch. Racks stay clearly visible behind the panes because the base
 * opacity is low and fresnel only raises it toward the silhouette.
 */
import { Color, DoubleSide, MeshLambertMaterial, type DataTexture, type WebGLProgramParametersWithUniforms } from "three";
import { nightGlow } from "../look/glow";

/** Base opacity of a pane seen head-on (spec: 0.2–0.35). */
export const GLASS_BASE_OPACITY = 0.28;
/** Upper bound for the fresnel-boosted alpha so racks never disappear behind a pane. */
export const GLASS_MAX_ALPHA = 0.5;

/** Shared by every glass material; the look controller tints them with the sky. */
export const glassUniforms = {
  uGlassSky: { value: new Color("#7cc4ff") },
  uGlassHorizon: { value: new Color("#eaf6ff") },
  uGlassFresnelPower: { value: 3 },
  uGlassMaxAlpha: { value: GLASS_MAX_ALPHA },
  uGlassNightGlow: nightGlow,
};

const VERTEX_DECLS = /* glsl */ `
varying vec3 vGlassWorld;
`;

const VERTEX_BODY = /* glsl */ `
#include <project_vertex>
vGlassWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
`;

const FRAGMENT_DECLS = /* glsl */ `
uniform vec3 uGlassSky;
uniform vec3 uGlassHorizon;
uniform float uGlassFresnelPower;
uniform float uGlassMaxAlpha;
uniform float uGlassNightGlow;
varying vec3 vGlassWorld;
`;

const FRAGMENT_OUTPUT = /* glsl */ `
vec3 glassV = normalize( vViewPosition );
float glassFacing = clamp( abs( dot( normal, glassV ) ), 0.0, 1.0 );
float glassFresnel = pow( 1.0 - glassFacing, uGlassFresnelPower );
vec3 glassReflView = reflect( -glassV, normal );
vec3 glassRefl = ( vec4( glassReflView, 0.0 ) * viewMatrix ).xyz;
float glassGradient = smoothstep( -0.15, 0.85, glassRefl.y );
vec3 glassSkyColour = mix( uGlassHorizon, uGlassSky, glassGradient );
float glassBand = sin( ( vGlassWorld.x + vGlassWorld.z ) * 0.85 + vGlassWorld.y * 1.4 );
float glassSheen = smoothstep( 0.86, 1.0, glassBand ) * 0.35;
float glassMix = clamp( 0.16 + glassFresnel * 0.7 + glassSheen, 0.0, 0.85 );
outgoingLight = mix( outgoingLight, glassSkyColour, glassMix );
outgoingLight += glassSheen * 0.25;
// Night: warm interior light behind the panes, strongest where the pane faces the camera.
outgoingLight += vec3( 1.0, 0.78, 0.42 ) * ( uGlassNightGlow * 0.85 * ( 1.0 - glassFresnel * 0.6 ) );
diffuseColor.a = clamp( diffuseColor.a + glassFresnel * 0.28 + glassSheen * 0.2 + uGlassNightGlow * 0.12, 0.0, uGlassMaxAlpha );
#include <opaque_fragment>
`;

function replaceOnce(source: string, needle: string, replacement: string): string {
  if (!source.includes(needle)) throw new Error(`glass shader patch: missing chunk ${needle}`);
  return source.replace(needle, replacement);
}

/** Cache key suffix for materials that chain {@link patchGlassShader} (programs must not be shared with plain Lambert). */
export const GLASS_PROGRAM_KEY = "dctycoon-glass-v1";

/**
 * The `onBeforeCompile` patch (exported for tests and for chaining). Throws if three's Lambert shader loses a chunk this
 * relies on.
 */
export function patchGlassShader(shader: {
  uniforms: Record<string, { value: unknown }>;
  vertexShader: string;
  fragmentShader: string;
}): void {
  for (const [name, uniform] of Object.entries(glassUniforms)) shader.uniforms[name] = uniform;
  shader.vertexShader = replaceOnce(shader.vertexShader, "#include <common>", `#include <common>\n${VERTEX_DECLS}`);
  shader.vertexShader = replaceOnce(shader.vertexShader, "#include <project_vertex>", VERTEX_BODY);
  shader.fragmentShader = replaceOnce(shader.fragmentShader, "#include <common>", `#include <common>\n${FRAGMENT_DECLS}`);
  shader.fragmentShader = replaceOnce(shader.fragmentShader, "#include <opaque_fragment>", FRAGMENT_OUTPUT);
}

/** Builds the glass material (not registered; `createMaterialLibrary` registers it as `glass`). */
export function createGlassMaterial(paletteTexture: DataTexture): MeshLambertMaterial {
  const material = new MeshLambertMaterial({
    map: paletteTexture,
    transparent: true,
    opacity: GLASS_BASE_OPACITY,
    depthWrite: false,
    side: DoubleSide,
  });
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => patchGlassShader(shader);
  material.customProgramCacheKey = () => GLASS_PROGRAM_KEY;
  return material;
}
