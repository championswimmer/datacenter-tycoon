/**
 * Sun shadow frustum fitting (#149). Pure maths: given where the camera is looking and how much ground is visible,
 * produce an orthographic shadow frustum that covers just that area, with the focus point snapped to shadow-map texels so
 * shadows do not shimmer when the camera pans, and the radius quantised so zooming changes the texel size in steps instead
 * of continuously.
 */
export type Vec3 = readonly [number, number, number];

export interface SunFitInput {
  /** Ground point the camera looks at (y = 0 plane). */
  focus: Vec3;
  /** Half-size of the visible ground area around `focus` (metres). */
  radius: number;
  /** Unit vector from the scene toward the light. */
  direction: Vec3;
  mapSize: number;
  /** Tallest shadow caster to include (metres above the ground). */
  casterHeight: number;
}

export interface SunFit {
  /** Light position (the shadow camera sits here, looking at `target`). */
  position: [number, number, number];
  target: [number, number, number];
  left: number;
  right: number;
  top: number;
  bottom: number;
  near: number;
  far: number;
  /** World size of one shadow-map texel. */
  texel: number;
}

const normalize = (v: Vec3): [number, number, number] => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: Vec3, b: Vec3): [number, number, number] => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Radii are rounded up to the next step of this geometric series so the texel size only changes in jumps. */
export const RADIUS_STEP = 1.2;
export const MIN_RADIUS = 12;
export const MAX_RADIUS = 220;

export function quantizeRadius(radius: number): number {
  const r = Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, radius));
  const steps = Math.ceil(Math.log(r / MIN_RADIUS) / Math.log(RADIUS_STEP) - 1e-9);
  return Math.min(MAX_RADIUS, MIN_RADIUS * RADIUS_STEP ** steps);
}

export function fitSunFrustum(input: SunFitInput): SunFit {
  const dir = normalize(input.direction);
  const radius = quantizeRadius(input.radius);
  // Light-space basis: z toward the light, x = up × z, y = z × x.
  const up: Vec3 = Math.abs(dir[1]) > 0.999 ? [0, 0, 1] : [0, 1, 0];
  const x = normalize(cross(up, dir));
  const y = cross(dir, x);

  const texel = (2 * radius) / input.mapSize;
  // Snap the focus (in light space) to whole texels so the shadow map samples the same world points frame to frame.
  const fx = dot(input.focus, x);
  const fy = dot(input.focus, y);
  const sx = Math.round(fx / texel) * texel - fx;
  const sy = Math.round(fy / texel) * texel - fy;
  const target: [number, number, number] = [
    input.focus[0] + x[0] * sx + y[0] * sy,
    input.focus[1] + x[1] * sx + y[1] * sy,
    input.focus[2] + x[2] * sx + y[2] * sy,
  ];

  // Depth range along the light: the ground disc spans ±radius·cos(elevation) and casters add up to height·sin(elevation).
  const horizontal = Math.hypot(dir[0], dir[2]);
  const towardLight = radius * horizontal + input.casterHeight * Math.max(dir[1], 0.05) + 2;
  const awayFromLight = radius * horizontal + 2;
  const position: [number, number, number] = [
    target[0] + dir[0] * towardLight,
    target[1] + dir[1] * towardLight,
    target[2] + dir[2] * towardLight,
  ];
  // Low sun: tall casters outside the visible disc still throw shadows into it, so grow the frustum toward the light.
  const margin = 1.1;
  return {
    position,
    target,
    left: -radius * margin,
    right: radius * margin,
    top: radius * margin,
    bottom: -radius * margin,
    near: 0.5,
    far: towardLight + awayFromLight,
    texel: texel * margin,
  };
}

export interface ViewFootprintInput {
  /** Vertical half-extent of the view at the focus distance (metres). */
  halfHeight: number;
  aspect: number;
  /** Camera pitch above the horizon in radians. */
  pitch: number;
}

/** Radius of the ground disc that covers a camera view's footprint (corner distance of the projected trapezoid). */
export function footprintRadius({ halfHeight, aspect, pitch }: ViewFootprintInput): number {
  const halfWidth = halfHeight * aspect;
  const halfDepth = halfHeight / Math.max(Math.sin(pitch), 0.35);
  return Math.hypot(halfWidth, halfDepth);
}
