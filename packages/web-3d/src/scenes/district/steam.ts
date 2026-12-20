/**
 * Cooling-tower steam (#133): soft billboard puffs that rise, drift and fade. One draw call for every emitter; all motion
 * is in the vertex shader (`uTime`), so animating costs no CPU. The quads are expanded in view space, which works for both
 * the perspective and the orthographic camera.
 */
import {
  Box3,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
} from "three";
import { hash01 } from "../../render/random";

export interface SteamEmitter {
  x: number;
  y: number;
  z: number;
}

export const PUFFS_PER_EMITTER = 14;
const RISE = 16;

const VERTEX = /* glsl */ `
attribute vec3 aOrigin;
attribute vec3 aParams; // phase, size, drift
uniform float uTime;
varying float vAlpha;
varying vec2 vUv;
void main() {
  float t = fract( uTime * 0.07 + aParams.x );
  vec3 p = aOrigin;
  p.y += t * ${RISE.toFixed(1)};
  p.x += ( t * 5.0 + sin( t * 7.0 + aParams.x * 40.0 ) * 0.9 ) * aParams.z;
  p.z += t * 2.2 * aParams.z;
  float size = aParams.y * ( 2.2 + t * 7.5 );
  vec4 mv = modelViewMatrix * vec4( p, 1.0 );
  mv.xy += position.xy * size;
  gl_Position = projectionMatrix * mv;
  vAlpha = smoothstep( 0.0, 0.1, t ) * ( 1.0 - t ) * 0.75;
  vUv = position.xy + 0.5;
}
`;

const FRAGMENT = /* glsl */ `
varying float vAlpha;
varying vec2 vUv;
void main() {
  float d = length( vUv - 0.5 ) * 2.0;
  float a = smoothstep( 1.0, 0.35, d ) * vAlpha;
  if ( a < 0.01 ) discard;
  gl_FragColor = vec4( 0.96, 0.975, 0.985, a );
}
`;

export interface Steam {
  mesh: Mesh;
  readonly count: number;
  /** World bounds of all puffs (for off-screen culling of the system). */
  readonly bounds: Box3;
  setTime(seconds: number): void;
  dispose(): void;
}

export function createSteam(seed: number, emitters: readonly SteamEmitter[]): Steam {
  const count = emitters.length * PUFFS_PER_EMITTER;
  const geometry = new InstancedBufferGeometry();
  const quad = new PlaneGeometry(1, 1);
  geometry.index = quad.index;
  geometry.setAttribute("position", quad.getAttribute("position"));
  geometry.instanceCount = count;
  const origin = new Float32Array(count * 3);
  const params = new Float32Array(count * 3);
  const bounds = new Box3();
  emitters.forEach((e, ei) => {
    bounds.expandByPoint(new Vector3(e.x - 12, e.y, e.z - 12));
    bounds.expandByPoint(new Vector3(e.x + 20, e.y + RISE + 6, e.z + 12));
    for (let i = 0; i < PUFFS_PER_EMITTER; i += 1) {
      const k = ei * PUFFS_PER_EMITTER + i;
      origin.set([e.x + (hash01(seed, ei, i, 1) - 0.5) * 3, e.y, e.z + (hash01(seed, ei, i, 2) - 0.5) * 3], k * 3);
      params.set([i / PUFFS_PER_EMITTER + hash01(seed, ei, i, 3) * 0.04, 0.8 + hash01(seed, ei, i, 4) * 0.5, 0.7 + hash01(seed, ei, i, 5) * 0.6], k * 3);
    }
  });
  geometry.setAttribute("aOrigin", new InstancedBufferAttribute(origin, 3));
  const paramAttr = new InstancedBufferAttribute(params, 3);
  paramAttr.setUsage(DynamicDrawUsage);
  geometry.setAttribute("aParams", paramAttr);
  const uTime = { value: 0 };
  const material = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { uTime },
    transparent: true,
    depthWrite: false,
  });
  material.name = "steam";
  const mesh = new Mesh(geometry, material);
  mesh.name = "steam";
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return {
    mesh,
    count,
    bounds,
    setTime(seconds) {
      uTime.value = seconds;
    },
    dispose() {
      geometry.dispose();
      quad.dispose();
      material.dispose();
    },
  };
}
