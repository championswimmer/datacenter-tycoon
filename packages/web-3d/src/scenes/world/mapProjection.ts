/**
 * World-map coordinate system shared by the build script (`scripts/world`) and the runtime scene (#124).
 *
 * `Region.coordinates {x, y}` are percentages of the 2D SVG map (`packages/web/src/ui/map/WorldMap.tsx`, viewBox
 * 1000×500). That map is a plate carrée: 1000 px = 360° of longitude, with lon −180° at px −40 and the equator at
 * px y = 270 (the 2D path data was calibrated against Natural Earth 110m land; see `calib` notes in the script README).
 *
 * The 3D map lays that rectangle on the ground (x → east, z → south, y up), `WORLD_WIDTH × WORLD_DEPTH` world units,
 * centred on the origin. A pin for a region is therefore simply `pctToWorld(coordinates)`; the build script warps the land
 * a little so the real city locations land exactly on those coordinates.
 */

/** Ground extent of the map rectangle (the 2:1 aspect of the 2D SVG). */
export const WORLD_WIDTH = 240;
export const WORLD_DEPTH = 120;

/** The 2D SVG's pixel space. */
export const MAP_PX_WIDTH = 1000;
export const MAP_PX_HEIGHT = 500;
export const PX_PER_DEGREE = MAP_PX_WIDTH / 360;
const LON_MINUS_180_PX = -40;
const EQUATOR_PX = 270;

export function lonLatToMapPx(lon: number, lat: number): { x: number; y: number } {
  return { x: (lon + 180) * PX_PER_DEGREE + LON_MINUS_180_PX, y: EQUATOR_PX - lat * PX_PER_DEGREE };
}

export function mapPxToLonLat(x: number, y: number): { lon: number; lat: number } {
  return { lon: (x - LON_MINUS_180_PX) / PX_PER_DEGREE - 180, lat: (EQUATOR_PX - y) / PX_PER_DEGREE };
}

/** SVG pixel space → world ground (x east, z south). */
export function mapPxToWorld(x: number, y: number): { x: number; z: number } {
  return { x: (x / MAP_PX_WIDTH - 0.5) * WORLD_WIDTH, z: (y / MAP_PX_HEIGHT - 0.5) * WORLD_DEPTH };
}

/** `Region.coordinates` percentages → world ground position (before curvature). */
export function pctToWorld(xPct: number, yPct: number): { x: number; z: number } {
  return { x: (xPct / 100 - 0.5) * WORLD_WIDTH, z: (yPct / 100 - 0.5) * WORLD_DEPTH };
}

/** Sea level; land is extruded up from here. */
export const SEA_LEVEL = 0;
/** Height of the land surface above sea level. */
export const LAND_HEIGHT = 1.2;
/** Droop (world units) of the map corners: a flat map with a slight curvature for a globe-like feel. */
export const CURVE_DROP = 4;
/** The curve is held constant past this multiple of the half extents so the far ocean stays flat. */
const CURVE_CLAMP = 1.35;

/** Vertical offset of the (curved) map surface at ground position (x, z). 0 at the centre, `-CURVE_DROP` at a corner. */
export function worldCurve(x: number, z: number): number {
  const nx = Math.min(Math.abs(x) / (WORLD_WIDTH / 2), CURVE_CLAMP);
  const nz = Math.min(Math.abs(z) / (WORLD_DEPTH / 2), CURVE_CLAMP);
  return -CURVE_DROP * 0.5 * (nx * nx + nz * nz);
}
