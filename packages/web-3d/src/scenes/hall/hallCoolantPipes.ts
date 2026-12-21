/**
 * Liquid-cooling plumbing layout of the hall (pure, no three.js). Shown only when the EFFECTIVE cooling type
 * (`RenderDatacenter.infrastructure.coolingType`, from the canonical resolvers, never `dc.spec.*`) is `"liquid"`: a
 * hyperscale hall from the start, a warehouse after its cooling upgrades reach liquid. Air and hybrid halls get an empty plan.
 *
 * Layout (all coordinates are world space, the hall is centred on the origin):
 *
 *   - Every rack row faces one COLD aisle (`hallRackFacing`); each cold aisle (the two outer ones included) gets a trunk pair
 *     under a one-tile-wide strip of its floor: SUPPLY (blue, lower layer) and RETURN (copper, upper layer), parallel to the
 *     rows. The strip is open grating (`FloorOpening`s for `HallFloor.setGrates`) with a dark liner, so the trunks and the
 *     tees are readable from above.
 *   - The north outer cold aisle runs along the CDUs (`planHallEquipment`), so its trunk doubles as the header: every CDU
 *     gets a supply and a return drop that rises at the unit's front. The trunks meet at a two-pipe header on the east end
 *     (also grated), the side the default camera looks at. Supply is the lower layer and return the upper one, so a branch
 *     can cross the other line without touching it.
 *   - Every grid slot (occupied or empty) gets one branch pair: a supply and a return pipe run from the trunk under the floor
 *     to two risers that come up through the floor at the slot's front, `RISER_Z` in front of the pad's centre. The layer
 *     above (`HallCoolantLayer`) caps the risers of empty slots (closed valve) and joins the occupied ones to the rack's base
 *     with a quick-disconnect hose.
 */
import type { CoolingType } from "@datacenter-tycoon/game-logic";
import type { RenderDatacenter } from "../../model/types";
import {
  COOLANT_BRANCH_RADIUS,
  COOLANT_FITTING_LAYOUT,
  COOLANT_RISER_TOP_Y,
  COOLANT_TRUNK_RADIUS,
  COOLANT_Y,
  type CoolantJoint,
  type CoolantLine,
  type CoolantNetworkSpec,
  type CoolantRect,
  type CoolantSegment,
} from "../../render/coolantPipes";
import { FLOOR_TILE, SLOT_PITCH_X, SLOT_PITCH_Z, slotCenter } from "../../render/dimensions";
import { planHallEquipment } from "./hallEquipment";
import { hallDimensions, hallRackFacing } from "./hallLayout";
import type { FloorOpening } from "./hallFloor";

type CoolantSource = Pick<RenderDatacenter, "grid" | "infrastructure" | "upgrades">;

/** The supply and return trunks of one cold aisle sit this far either side of the tile row's centre line (before shifting). */
export const TRUNK_OFFSET = 0.13;
/** Slot risers keep at least this centre-to-centre distance from every trunk line (the pipe radii are 0.045 and 0.032). */
export const MIN_RISER_CLEARANCE = 0.1;
/** Shifts of a trunk pair across its tile row tried, in order, until the risers are clear; a pipe stays inside the tile row. */
const PAIR_SHIFTS = [0, -0.04, 0.04, -0.08, 0.08, -0.12, 0.12] as const;
/** Branch risers of a slot stand this far to either side of the slot centre (matches the fitting geometry). */
export const RISER_OFFSET_X = COOLANT_FITTING_LAYOUT.riserOffsetX;
/** Distance of the risers from the slot centre toward the cold aisle. */
export const RISER_Z = COOLANT_FITTING_LAYOUT.riserOffsetZ;
/** Distance of the east header (centre of its tile column) from the end of the rack bank. */
const HEADER_CLEARANCE = 0.55;
/** CDU drops stand this far in front of the unit's face and this far either side of its centre. */
const CDU_DROP_OFFSET_X = 0.5;
const CDU_FRONT_GAP = 0.06;
const CDU_HALF_DEPTH = 0.45;
const CDU_DROP_TOP_Y = 0.3;

export interface CoolantSlot {
  row: number;
  position: number;
  /** `row * positionsPerRow + position` (the index the floor pads use). */
  index: number;
  /** Slot centre on the floor. */
  x: number;
  z: number;
  /** Yaw that turns the fitting's front (+Z) toward the cold aisle: 0 or π. */
  ry: number;
  /** X / Z of the two risers. */
  supplyX: number;
  returnX: number;
  riserZ: number;
  /** Index into `trunks` of the aisle the branch hangs from. */
  trunk: number;
}

export interface CoolantTrunk {
  /** Aisle gap (between row `gap` and `gap + 1`; -1 is the north outer aisle). */
  gap: number;
  /** Centre line of the grated tile row. */
  z: number;
  /** The two pipes sit inside the tile row, shifted away from the slot risers when those would be too close. */
  supplyZ: number;
  returnZ: number;
  /** Where the pipes start (inside the grating); `openX0` is the centre of the first grated tile (its left edge is on the tile grid). */
  x0: number;
  openX0: number;
  x1: number;
}

export interface CoolantPlan {
  coolingType: CoolingType;
  /** `true` only for liquid halls. */
  active: boolean;
  trunks: readonly CoolantTrunk[];
  /** One entry per grid slot, row-major (so a branch pair per slot). */
  slots: readonly CoolantSlot[];
  network: CoolantNetworkSpec;
  /** Floor tiles to replace with grating. */
  openings: readonly FloorOpening[];
  /** Header column (x of its tile centre) or `null` when inactive. */
  headerX: number | null;
}

const EMPTY_NETWORK: CoolantNetworkSpec = { segments: [], joints: [], trench: [] };

/** Plan of a hall that has no pipes (air / hybrid). */
export function emptyCoolantPlan(coolingType: CoolingType): CoolantPlan {
  return { coolingType, active: false, trunks: [], slots: [], network: EMPTY_NETWORK, openings: [], headerX: null };
}

/** Does the hall show coolant pipes? */
export function hasCoolantPipes(coolingType: CoolingType): boolean {
  return coolingType === "liquid";
}

/** Key that changes exactly when the plumbing must be rebuilt (cooling type, grid; the structure key covers the shell). */
export function coolantKey(dc: Pick<RenderDatacenter, "grid" | "infrastructure">): string {
  return hasCoolantPipes(dc.infrastructure.coolingType) ? `liquid:${dc.grid.rows}x${dc.grid.positionsPerRow}` : "none";
}

/** Smallest distance between any of `riserZs` and the pipes of a pair shifted by `shift`. */
function pairClearance(tileZ: number, shift: number, riserZs: readonly number[]): number {
  const lines = [tileZ - TRUNK_OFFSET + shift, tileZ + TRUNK_OFFSET + shift];
  let min = Number.POSITIVE_INFINITY;
  for (const riser of riserZs) for (const line of lines) min = Math.min(min, Math.abs(riser - line));
  return min;
}

/** The first shift of the pair (smallest first) that keeps every riser `MIN_RISER_CLEARANCE` away, else the best one. */
function choosePairShift(tileZ: number, riserZs: readonly number[]): number {
  let best = 0;
  let bestClearance = -1;
  for (const shift of PAIR_SHIFTS) {
    const clearance = pairClearance(tileZ, shift, riserZs);
    if (clearance >= MIN_RISER_CLEARANCE + 0.02) return shift;
    if (clearance > bestClearance) {
      best = shift;
      bestClearance = clearance;
    }
  }
  return best;
}

/** Centre of the floor-tile row / column nearest to `value` (the tile grid `HallFloor` lays out). */
function snapToTiles(value: number, extent: number): number {
  const count = Math.max(1, Math.ceil(extent / FLOOR_TILE));
  const index = Math.min(count - 1, Math.max(0, Math.round(value / FLOOR_TILE + (count - 1) / 2)));
  return (index - (count - 1) / 2) * FLOOR_TILE;
}

function segment(
  kind: CoolantSegment["kind"],
  line: CoolantLine,
  axis: CoolantSegment["axis"],
  from: number,
  to: number,
  at: { x?: number; y?: number; z?: number },
): CoolantSegment {
  const radius = kind === "trunk" ? COOLANT_TRUNK_RADIUS : COOLANT_BRANCH_RADIUS;
  const centre = (from + to) / 2;
  return {
    kind,
    line,
    axis,
    x: axis === "x" ? centre : (at.x ?? 0),
    y: axis === "y" ? centre : (at.y ?? (kind === "trunk" ? COOLANT_Y.trunk : COOLANT_Y.branch)),
    z: axis === "z" ? centre : (at.z ?? 0),
    length: Math.abs(to - from),
    radius,
  };
}

/** Pure layout of the hall's coolant plumbing; an empty plan unless the effective cooling type is liquid. */
export function planCoolantPipes(dc: CoolantSource): CoolantPlan {
  const coolingType = dc.infrastructure.coolingType;
  if (!hasCoolantPipes(coolingType)) return emptyCoolantPlan(coolingType);

  const { rows, positionsPerRow } = dc.grid;
  const { width, depth } = hallDimensions(dc);
  const halfBank = (positionsPerRow * SLOT_PITCH_X) / 2;
  const firstSlotX = slotCenter(0, 0, rows, positionsPerRow).x;

  // One trunk pair per cold aisle: row `r` faces +Z (aisle `r`) when odd, -Z (aisle `r - 1`) when even.
  const gapOfRow = (row: number): number => (hallRackFacing(row) === 1 ? row : row - 1);
  const gaps = [...new Set(Array.from({ length: rows }, (_, row) => gapOfRow(row)))].sort((a, b) => a - b);

  const cdus = planHallEquipment(dc).items.filter((item) => item.kind === "cooling");
  const cduMinX = cdus.reduce((min, item) => Math.min(min, item.x - 0.9), Number.POSITIVE_INFINITY);

  const headerX = snapToTiles(halfBank + HEADER_CLEARANCE, width);
  const supplyHeaderX = headerX - TRUNK_OFFSET;
  const returnHeaderX = headerX + TRUNK_OFFSET;
  const bankMinX = firstSlotX - RISER_OFFSET_X - 0.05;

  const riserZOfRow = (row: number): number => slotCenter(row, 0, rows, positionsPerRow).z + hallRackFacing(row) * RISER_Z;
  const trunks: CoolantTrunk[] = gaps.map((gap) => {
    const aisleCentre = (gap + 0.5 - (rows - 1) / 2) * SLOT_PITCH_Z;
    const z = snapToTiles(aisleCentre, depth);
    const north = gap === -1;
    const riserZs = Array.from({ length: rows }, (_, row) => row).filter((row) => gapOfRow(row) === gap).map(riserZOfRow);
    const shift = choosePairShift(z, riserZs);
    const x0 = north && cdus.length ? Math.min(bankMinX, cduMinX) : bankMinX;
    // The grating starts on a tile edge at or before the first pipe.
    let openX0 = snapToTiles(x0 + FLOOR_TILE / 2, width);
    if (openX0 - FLOOR_TILE / 2 > x0 + 1e-6) openX0 -= FLOOR_TILE;
    return { gap, z, supplyZ: z - TRUNK_OFFSET + shift, returnZ: z + TRUNK_OFFSET + shift, x0, openX0, x1: headerX };
  });
  const trunkOfGap = new Map(trunks.map((trunk, index) => [trunk.gap, index]));

  const segments: CoolantSegment[] = [];
  const joints: CoolantJoint[] = [];
  const trench: CoolantRect[] = [];
  const openings: FloorOpening[] = [];
  const yt = COOLANT_Y.trunk;
  const yb = COOLANT_Y.branch;
  const yh = COOLANT_Y.header;
  const jointSize = COOLANT_TRUNK_RADIUS * 2 + 0.03;

  for (const trunk of trunks) {
    segments.push(segment("trunk", "supply", "x", trunk.x0, supplyHeaderX, { y: yt, z: trunk.supplyZ }));
    segments.push(segment("trunk", "return", "x", trunk.x0, returnHeaderX, { y: yt, z: trunk.returnZ }));
    // the supply trunk drops to the (lower) supply header; the return trunk crosses over it
    segments.push(segment("trunk", "supply", "y", yt, yh, { x: supplyHeaderX, z: trunk.supplyZ }));
    joints.push({ line: "supply", x: supplyHeaderX, y: yt, z: trunk.supplyZ, size: jointSize });
    joints.push({ line: "return", x: returnHeaderX, y: yt, z: trunk.returnZ, size: jointSize });
    openings.push({ x0: trunk.openX0, x1: headerX, z0: trunk.z, z1: trunk.z });
    trench.push({ x0: trunk.openX0 - FLOOR_TILE / 2, x1: headerX + FLOOR_TILE / 2, z0: trunk.z - FLOOR_TILE / 2, z1: trunk.z + FLOOR_TILE / 2 });
  }

  // East header: two vertical-in-plan pipes joining every trunk.
  const first = trunks[0]!;
  const last = trunks[trunks.length - 1]!;
  if (last.z - first.z > 1e-4) {
    segments.push(segment("trunk", "supply", "z", first.supplyZ, last.supplyZ, { x: supplyHeaderX, y: yh }));
    segments.push(segment("trunk", "return", "z", first.returnZ, last.returnZ, { x: returnHeaderX, y: yt }));
    openings.push({ x0: headerX, x1: headerX, z0: first.z, z1: last.z });
    trench.push({ x0: headerX - FLOOR_TILE / 2, x1: headerX + FLOOR_TILE / 2, z0: first.z - FLOOR_TILE / 2, z1: last.z + FLOOR_TILE / 2 });
  }

  // Drops from the north trunk into each CDU.
  const north = trunks[trunkOfGap.get(-1) ?? 0]!;
  for (const cdu of cdus) {
    const dropZ = cdu.z + CDU_HALF_DEPTH + CDU_FRONT_GAP;
    for (const [line, dx, trunkZ] of [
      ["supply", -CDU_DROP_OFFSET_X, north.supplyZ],
      ["return", CDU_DROP_OFFSET_X, north.returnZ],
    ] as const) {
      const y = yb;
      const x = cdu.x + dx;
      segments.push(segment("branch", line, "z", trunkZ, dropZ, { x, y }));
      segments.push(segment("riser", line, "y", y, CDU_DROP_TOP_Y, { x, z: dropZ }));
      segments.push(segment("branch", line, "z", dropZ, dropZ - CDU_FRONT_GAP - 0.04, { x, y: CDU_DROP_TOP_Y }));
      segments.push(segment("riser", line, "y", yt, yb, { x, z: trunkZ }));
      joints.push({ line, x, y: yt, z: trunkZ, size: jointSize });
    }
  }

  // One branch pair per slot.
  const slots: CoolantSlot[] = [];
  for (let row = 0; row < rows; row += 1) {
    const facing = hallRackFacing(row);
    const trunkIndex = trunkOfGap.get(gapOfRow(row))!;
    const trunk = trunks[trunkIndex]!;
    for (let position = 0; position < positionsPerRow; position += 1) {
      const c = slotCenter(row, position, rows, positionsPerRow);
      const slot: CoolantSlot = {
        row,
        position,
        index: row * positionsPerRow + position,
        x: c.x,
        z: c.z,
        ry: facing === 1 ? 0 : Math.PI,
        supplyX: c.x - RISER_OFFSET_X,
        returnX: c.x + RISER_OFFSET_X,
        riserZ: c.z + facing * RISER_Z,
        trunk: trunkIndex,
      };
      slots.push(slot);
      segments.push(segment("branch", "supply", "z", trunk.supplyZ, slot.riserZ, { x: slot.supplyX, y: yb }));
      segments.push(segment("branch", "return", "z", trunk.returnZ, slot.riserZ, { x: slot.returnX, y: yb }));
      segments.push(segment("riser", "supply", "y", yb, COOLANT_RISER_TOP_Y, { x: slot.supplyX, z: slot.riserZ }));
      segments.push(segment("riser", "return", "y", yb, COOLANT_RISER_TOP_Y, { x: slot.returnX, z: slot.riserZ }));
      // tee: a short drop from the trunk down to the branch
      segments.push(segment("riser", "supply", "y", yt, yb, { x: slot.supplyX, z: trunk.supplyZ }));
      segments.push(segment("riser", "return", "y", yt, yb, { x: slot.returnX, z: trunk.returnZ }));
      joints.push({ line: "supply", x: slot.supplyX, y: yt, z: trunk.supplyZ, size: jointSize });
      joints.push({ line: "return", x: slot.returnX, y: yt, z: trunk.returnZ, size: jointSize });
    }
  }

  return { coolingType, active: true, trunks, slots, network: { segments, joints, trench }, openings, headerX };
}
