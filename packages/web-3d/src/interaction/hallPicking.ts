/**
 * Hall picking (#141): ground-plane ray → grid cell → rack, without a BVH or per-rack raycast.
 *
 * The camera looks down at a fixed pitch, so a ray that enters a rack's body leaves the horizontal slices it crosses at
 * predictable cells. We intersect the ray with a handful of horizontal planes from the rack-top height down to the floor
 * and ask the grid (`hallCellAt`, O(1)) which cell each plane hit lies in. The first plane whose cell holds a rack
 * *tall enough to reach that plane* (and whose footprint contains the hit) wins — i.e. you pick the rack you can see.
 * The last plane is the floor: an occupied cell there still picks the rack (generous for fingers), an empty one picks
 * the slot. Cost: ≤ `PLANES` plane intersections + cell lookups, independent of the number of racks.
 *
 * Why no ID-colour pass (#141 task 2): the only tall pickables are racks (handled above) and district campuses (lot hit
 * boxes, `pickDistrict`); neither needs per-pixel disambiguation. If a later scene gets irregular tall objects, add a
 * 1×1 pick render target behind this same `ScenePicker` interface.
 */
import { Ray, Vector3 } from "three";
import type { ScenePick } from "../engine/scenePick";
import { RACK_DEPTH, RACK_WIDTH_BY_CLASS, getRackFormFactor, rackHeightWorld } from "../render/rackFormFactor";
import { HALL_RACK_BASE_Y, hallCellAt, hallSlotPosition, type HallGridSource } from "../scenes/hall/hallLayout";

/** The slice of a `RenderRack` picking needs. */
export interface PickableRack {
  id: string;
  specId: string;
  kind: string;
  tier: number;
  slot: { row: number; position: number };
}

export interface HallPickContext {
  datacenterId: string;
  grid: HallGridSource["grid"];
  /** O(1) rack lookup by grid slot. */
  rackAt(row: number, position: number): PickableRack | undefined;
}

/** Horizontal slices tested between the tallest rack top and the floor. */
const PLANE_STEP = 0.3;
const TOP_MARGIN = 0.02;
/** Extra footprint tolerance on the upper planes so a rack's edge is not a pixel-perfect target. */
const FOOTPRINT_PAD = 0.06;
/** Tallest possible rack (48U) — the first plane. */
export const MAX_RACK_TOP = HALL_RACK_BASE_Y + rackHeightWorld(48) + TOP_MARGIN;

const point = new Vector3();
const slotPoint = { x: 0, y: 0, z: 0 };

export function rackHeightOf(rack: Pick<PickableRack, "specId" | "kind" | "tier">): number {
  return rackHeightWorld(getRackFormFactor({ specId: rack.specId, kind: rack.kind, tier: rack.tier }).heightU);
}

/** Intersection of `ray` with the horizontal plane y = `height` (or `null` when parallel / behind the origin). */
export function rayAtHeight(ray: Ray, height: number, target: Vector3 = point): Vector3 | null {
  const dy = ray.direction.y;
  if (Math.abs(dy) < 1e-6) return null;
  const t = (height - ray.origin.y) / dy;
  if (t < 0) return null;
  return target.copy(ray.direction).multiplyScalar(t).add(ray.origin);
}

function insideFootprint(ctx: HallPickContext, rack: PickableRack, x: number, z: number): boolean {
  const form = getRackFormFactor({ specId: rack.specId, kind: rack.kind, tier: rack.tier });
  const c = hallSlotPosition({ grid: ctx.grid }, rack.slot.row, rack.slot.position, slotPoint);
  return Math.abs(x - c.x) <= RACK_WIDTH_BY_CLASS[form.widthClass] / 2 + FOOTPRINT_PAD && Math.abs(z - c.z) <= RACK_DEPTH / 2 + FOOTPRINT_PAD;
}

function rackPick(ctx: HallPickContext, rack: PickableRack): ScenePick {
  return { kind: "rack", datacenterId: ctx.datacenterId, rackId: rack.id, row: rack.slot.row, position: rack.slot.position };
}

export function pickHall(ray: Ray, ctx: HallPickContext): ScenePick | null {
  // Upper planes: only a rack tall enough to reach the plane, with the hit inside its footprint, counts.
  for (let y = MAX_RACK_TOP; y > HALL_RACK_BASE_Y + PLANE_STEP / 2; y -= PLANE_STEP) {
    const hit = rayAtHeight(ray, y);
    if (!hit) return null;
    const cell = hallCellAt({ grid: ctx.grid }, hit.x, hit.z);
    if (!cell) continue;
    const rack = ctx.rackAt(cell.row, cell.position);
    if (rack && rackHeightOf(rack) + HALL_RACK_BASE_Y >= y && insideFootprint(ctx, rack, hit.x, hit.z)) return rackPick(ctx, rack);
  }
  const floor = rayAtHeight(ray, HALL_RACK_BASE_Y);
  if (!floor) return null;
  const cell = hallCellAt({ grid: ctx.grid }, floor.x, floor.z);
  if (!cell) return null;
  const rack = ctx.rackAt(cell.row, cell.position);
  if (rack) return rackPick(ctx, rack);
  return { kind: "slot", datacenterId: ctx.datacenterId, row: cell.row, position: cell.position };
}

