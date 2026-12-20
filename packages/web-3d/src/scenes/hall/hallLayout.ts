/**
 * Hall floor layout (#135): the single source of truth for where a datacenter grid slot lives in the hall's world space.
 *
 * The grid is `rows × positionsPerRow` (from `RenderDatacenter.grid`, i.e. the canonical datacenter spec, never read
 * here). X runs along a row (slot `position`), Z across rows (slot `row`); the hall is centred on the origin and a slot's
 * centre comes from `render/dimensions.ts` (`slotCenter`, `SLOT_PITCH_*`) so the building shell sized by `hallInterior`
 * and the rack positions can never drift apart.
 *
 * Racks stand front-to-front / back-to-back to form alternating cold and hot aisles: rows with an odd index face +Z
 * (front toward the next row, i.e. toward the south wall for the last row), rows with an even index face -Z. The aisle
 * between rows `i` and `i + 1` is therefore a cold aisle when `i` is odd and a hot aisle when `i` is even.
 *
 * `hallSlotPosition` and its inverse `hallCellAt` are shared with picking (#141): ground-plane hit → grid cell → rack.
 */
import { HALL_MARGIN, SLOT_PITCH_X, SLOT_PITCH_Z, hallInterior, slotCenter } from "../../render/dimensions";
import { RACK_DEPTH } from "../../render/rackFormFactor";
import { distanceToFit } from "../../engine/cameraMath";
import type { SceneBounds } from "../../engine/types";

/** Anything with a grid: a `RenderDatacenter`, a `RenderBuilding`, or a bare `{ grid }`. */
export interface HallGridSource {
  readonly grid: { readonly rows: number; readonly positionsPerRow: number };
}

export interface HallCell {
  row: number;
  position: number;
}

export interface HallPoint {
  x: number;
  y: number;
  z: number;
}

/** Y of the top of the slot pad racks stand on (raised floor top is y = `HALL_FLOOR_Y`). */
export const HALL_FLOOR_Y = 0.02;
export const HALL_PAD_HEIGHT = 0.03;
export const HALL_RACK_BASE_Y = HALL_FLOOR_Y + HALL_PAD_HEIGHT;

/** World position (rack base centre) of grid slot (`row`, `position`). Stable for a given grid. */
export function hallSlotPosition(dc: HallGridSource, row: number, position: number, target: HallPoint = { x: 0, y: 0, z: 0 }): HallPoint {
  const { rows, positionsPerRow } = dc.grid;
  const c = slotCenter(row, position, rows, positionsPerRow);
  target.x = c.x;
  target.y = HALL_RACK_BASE_Y;
  target.z = c.z;
  return target;
}

/**
 * Grid cell under the ground point (`x`, `z`), or `null` when the point is outside the rack bank. A cell covers its
 * slot's full pitch (`SLOT_PITCH_X × SLOT_PITCH_Z`), so half the aisle on either side belongs to the nearest row.
 */
export function hallCellAt(dc: HallGridSource, x: number, z: number): HallCell | null {
  const { rows, positionsPerRow } = dc.grid;
  if (rows <= 0 || positionsPerRow <= 0 || !Number.isFinite(x) || !Number.isFinite(z)) return null;
  const fx = x / SLOT_PITCH_X + (positionsPerRow - 1) / 2;
  const fz = z / SLOT_PITCH_Z + (rows - 1) / 2;
  const position = Math.round(fx) + 0; // `+ 0` turns -0 into 0
  const row = Math.round(fz) + 0;
  if (position < 0 || position >= positionsPerRow || row < 0 || row >= rows) return null;
  // Round-half-up keeps the shared edge of two cells inside exactly one of them; reject points beyond the outer edge.
  if (fx < -0.5 || fx >= positionsPerRow - 0.5 || fz < -0.5 || fz >= rows - 0.5) return null;
  return { row, position };
}

/** `+1` when racks of `row` face +Z (front toward +Z), `-1` when they face -Z. */
export function hallRackFacing(row: number): 1 | -1 {
  return Math.abs(row) % 2 === 1 ? 1 : -1;
}

/** Yaw (radians) of a rack in `row`: racks are modelled with their front toward +Z. */
export function hallRackYaw(row: number): number {
  return hallRackFacing(row) === 1 ? 0 : Math.PI;
}

export type HallAisle = "cold" | "hot";

/** Aisle between row `gap` and row `gap + 1` (a negative / out-of-range index is the outer aisle at the wall). */
export function hallAisleBetween(gap: number): HallAisle {
  return hallRackFacing(gap) === 1 ? "cold" : "hot";
}

export type HallFloorZone = "rack" | "cold" | "hot" | "walkway";

/**
 * Classifies a floor point: under a rack row, in a cold / hot aisle (in front of / behind the nearest row), or on the
 * walkway at the ends of the rows and by the walls. Used for the raised-floor tile tint and perforation.
 */
export function hallFloorZone(dc: HallGridSource, x: number, z: number): HallFloorZone {
  const { rows, positionsPerRow } = dc.grid;
  const halfBank = (positionsPerRow * SLOT_PITCH_X) / 2;
  if (Math.abs(x) > halfBank + 0.05) return "walkway";
  const rowF = z / SLOT_PITCH_Z + (rows - 1) / 2;
  const row = Math.min(rows - 1, Math.max(0, Math.round(rowF)));
  const dz = z - slotCenter(row, 0, rows, positionsPerRow).z;
  if (Math.abs(dz) <= RACK_DEPTH / 2) return "rack";
  return dz * hallRackFacing(row) > 0 ? "cold" : "hot";
}

export interface HallDimensions {
  /** Interior floor rectangle (inside the walls). */
  width: number;
  depth: number;
  /** Extent of the rack bank itself. */
  bankWidth: number;
  bankDepth: number;
}

export function hallDimensions(dc: HallGridSource): HallDimensions {
  const { rows, positionsPerRow } = dc.grid;
  const interior = hallInterior(rows, positionsPerRow);
  return { ...interior, bankWidth: Math.max(1, positionsPerRow) * SLOT_PITCH_X, bankDepth: Math.max(1, rows) * SLOT_PITCH_Z };
}

const MIN_DISTANCE = 7;

/** Camera limits that fit the hall: pan stays over the building, zoom range scales with the floor size. */
export function hallBounds(dc: HallGridSource | null): SceneBounds {
  const { width, depth } = dc ? hallDimensions(dc) : { width: 14, depth: 10 };
  const reach = Math.hypot(width, depth) / 2;
  // Distance at which the floor diagonal (plus walls and a margin) fills the vertical field of view.
  const fit = distanceToFit(reach * 1.5 + HALL_MARGIN);
  const defaultDistance = Math.max(MIN_DISTANCE * 2, fit);
  return {
    minX: -width / 2 - 2,
    maxX: width / 2 + 2,
    minZ: -depth / 2 - 2,
    maxZ: depth / 2 + 2,
    minDistance: MIN_DISTANCE,
    maxDistance: Math.max(defaultDistance * 1.7, defaultDistance + 12),
    defaultDistance,
    // On a phone held upright the width is the tight axis: keep the whole floor reachable when zooming out.
    portraitFit: { halfWidth: reach * 1.05 },
  };
}
