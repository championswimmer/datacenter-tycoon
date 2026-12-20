/** Shared world-space layout constants (1 unit = 1 m). */

/** Hall slot pitch: rack width + gap along a row (X). */
export const SLOT_PITCH_X = 1;
/** Hall row pitch: rack depth + aisle (Z). Alternating hot/cold aisles are laid out by the hall scene (#135). */
export const SLOT_PITCH_Z = 2.2;
/** Free floor between the outer racks and the inside face of the walls. */
export const HALL_MARGIN = 1.6;
/** Wall thickness. */
export const WALL_THICKNESS = 0.3;
/** Raised-floor tile edge (600 mm industry standard). */
export const FLOOR_TILE = 0.6;
/** Road tile edge. */
export const ROAD_TILE = 8;

/** Interior floor rectangle needed for a `rows × positionsPerRow` datacenter grid. */
export function hallInterior(rows: number, positionsPerRow: number, margin = HALL_MARGIN): { width: number; depth: number } {
  return {
    width: Math.max(1, positionsPerRow) * SLOT_PITCH_X + margin * 2,
    depth: Math.max(1, rows) * SLOT_PITCH_Z + margin * 2,
  };
}

/** Centre of grid slot (`row`, `col`) relative to the hall centre (X along a row, Z across rows). */
export function slotCenter(row: number, col: number, rows: number, positionsPerRow: number): { x: number; z: number } {
  return {
    x: (col - (positionsPerRow - 1) / 2) * SLOT_PITCH_X,
    z: (row - (rows - 1) / 2) * SLOT_PITCH_Z,
  };
}
