/**
 * Campus lots (#131): pure placement of the region's datacenters onto the district's campus slots, plus the lookups
 * picking needs (`pickDistrict`, `lotAtPoint`).
 *
 * Rules:
 *  - datacenters are ordered by (builtAtTick, id) so placement is stable across reloads and across new builds (a new
 *    datacenter never moves an earlier one);
 *  - a datacenter takes the lowest-rank free slot of its size class (garage / warehouse / hyperscale); when the class is
 *    full it takes a larger free slot; when everything is full it overflows into shelves south of the district;
 *  - a lot always reserves room for the maximum upgrade attachments, so upgrades never make neighbours overlap.
 */
import { Box3, Ray, Vector3 } from "three";
import { shellStyleForSpec, type ShellStyle } from "../../render";
import {
  DISTRICT_TILE,
  LOT_TILES,
  districtWorldRect,
  rectToWorld,
  type District,
  type LotClass,
  type WorldRect,
} from "./districtGenerator";
import { maxLotExtents, shellBoundsFor, type Extents } from "./lotModel";

export interface DatacenterLotInput {
  id: string;
  specId: string;
  builtAtTick: number;
  grid: { rows: number; positionsPerRow: number };
}

export interface DistrictLot {
  datacenterId: string;
  style: ShellStyle;
  /** Campus slot index, or `null` for an overflow lot south of the district. */
  slotIndex: number | null;
  /** Reserved rectangle (world). */
  rect: WorldRect;
  /** Where the shell origin (its centre) sits. The shell faces +Z (south). */
  origin: { x: number; z: number };
  /** Click / tap target around the buildings. */
  hitBox: Box3;
  /** Point on the road in front of the lot (world), for power / fibre routing. */
  frontage: { x: number; z: number };
}

export interface AvailableLot {
  /** Slot index, or `null` for an overflow position. */
  slotIndex: number | null;
  lotClass: LotClass;
  rect: WorldRect;
  center: { x: number; z: number };
  hitBox: Box3;
}

export interface FreeSlot {
  slotIndex: number;
  lotClass: LotClass;
  rect: WorldRect;
}

export interface DistrictLayout {
  lots: readonly DistrictLot[];
  lotByDatacenter: ReadonlyMap<string, DistrictLot>;
  /** Where the next datacenter would go (marker + "build here"). */
  available: AvailableLot;
  /** Unused campus slots (drawn as meadow). */
  freeSlots: readonly FreeSlot[];
  /** Asphalt strips serving overflow lots. */
  overflowRoads: readonly WorldRect[];
  /** Everything: the grid plus overflow lots. The camera bounds fit this. */
  extent: WorldRect;
}

const HIT_HEIGHT = 12;
const HIT_PAD = 1.5;

/** Stable build order. Ids compare numerically where they end in digits (`dc-2` < `dc-10`). */
export function orderDatacenters<T extends Pick<DatacenterLotInput, "id" | "builtAtTick">>(dcs: readonly T[]): T[] {
  return [...dcs].sort((a, b) => a.builtAtTick - b.builtAtTick || a.id.localeCompare(b.id, "en", { numeric: true }));
}

const LARGER: Readonly<Record<LotClass, readonly LotClass[]>> = {
  garage: ["garage", "warehouse", "hyperscale"],
  warehouse: ["warehouse", "hyperscale"],
  hyperscale: ["hyperscale"],
};

function centerOf(r: WorldRect): { x: number; z: number } {
  return { x: (r.minX + r.maxX) / 2, z: (r.minZ + r.maxZ) / 2 };
}

const extentsCache = new Map<ShellStyle, Extents>();
function lotExtents(style: ShellStyle): Extents {
  let e = extentsCache.get(style);
  if (!e) {
    e = maxLotExtents(style);
    extentsCache.set(style, e);
  }
  return e;
}

/** Shell origin so that the maximum-upgrade extents sit centred in `rect`. */
export function lotOrigin(style: ShellStyle, rect: WorldRect): { x: number; z: number } {
  const e = lotExtents(style);
  const c = centerOf(rect);
  return { x: c.x - (e.minX + e.maxX) / 2, z: c.z - (e.minZ + e.maxZ) / 2 };
}

function hitBoxFor(input: DatacenterLotInput, style: ShellStyle, origin: { x: number; z: number }): Box3 {
  const b = shellBoundsFor(style, input.grid.rows, input.grid.positionsPerRow);
  return new Box3(
    new Vector3(origin.x + b.minX - HIT_PAD, 0, origin.z + b.minZ - HIT_PAD),
    new Vector3(origin.x + b.maxX + HIT_PAD, HIT_HEIGHT, origin.z + b.maxZ + HIT_PAD),
  );
}

export function layoutDistrict(district: District, datacenters: readonly DatacenterLotInput[]): DistrictLayout {
  const taken = new Set<number>();
  const slotsByClass = new Map<LotClass, typeof district.slots[number][]>();
  for (const slot of district.slots) {
    const list = slotsByClass.get(slot.lotClass) ?? [];
    list.push(slot);
    slotsByClass.set(slot.lotClass, list);
  }
  for (const list of slotsByClass.values()) list.sort((a, b) => a.rank - b.rank);
  const nextFreeSlot = (classes: readonly LotClass[]) => {
    for (const c of classes) {
      const slot = slotsByClass.get(c)?.find((s) => !taken.has(s.index));
      if (slot) return slot;
    }
    return undefined;
  };

  const grid = districtWorldRect(district);
  const T = DISTRICT_TILE;
  const overflowRoads: WorldRect[] = [];
  const shelf = { top: grid.maxZ + T, cursor: grid.minX + 2 * T, rowHeight: 0, roadAdded: false };
  const extent: WorldRect = { ...grid };
  const placeOverflow = (lotClass: LotClass): WorldRect => {
    const size = LOT_TILES[lotClass];
    const w = size.w * T;
    const h = size.h * T;
    if (shelf.cursor + w > grid.maxX - 2 * T && shelf.cursor > grid.minX + 2 * T) {
      shelf.top += shelf.rowHeight + T;
      shelf.cursor = grid.minX + 2 * T;
      shelf.rowHeight = 0;
      shelf.roadAdded = false;
    }
    if (!shelf.roadAdded) {
      overflowRoads.push({ minX: grid.minX, maxX: grid.maxX, minZ: shelf.top, maxZ: shelf.top + T });
      shelf.roadAdded = true;
    }
    const rect: WorldRect = { minX: shelf.cursor, maxX: shelf.cursor + w, minZ: shelf.top + T, maxZ: shelf.top + T + h };
    shelf.cursor += w;
    shelf.rowHeight = Math.max(shelf.rowHeight, T + h);
    extent.maxZ = Math.max(extent.maxZ, rect.maxZ + T);
    return rect;
  };

  const lots: DistrictLot[] = [];
  for (const dc of orderDatacenters(datacenters)) {
    const style = shellStyleForSpec(dc.specId, dc.grid.rows, dc.grid.positionsPerRow);
    const slot = nextFreeSlot(LARGER[style]);
    let rect: WorldRect;
    let slotIndex: number | null = null;
    let frontage: { x: number; z: number };
    if (slot) {
      taken.add(slot.index);
      slotIndex = slot.index;
      rect = rectToWorld(district, slot.rect);
      frontage = { x: centerOf(rect).x, z: rect.maxZ + T / 2 };
    } else {
      rect = placeOverflow(style);
      frontage = { x: centerOf(rect).x, z: rect.minZ - T / 2 };
    }
    const origin = lotOrigin(style, rect);
    lots.push({ datacenterId: dc.id, style, slotIndex, rect, origin, hitBox: hitBoxFor(dc, style, origin), frontage });
  }

  // The next lot: the smallest free class first (the starter garage), else any free slot, else the next overflow spot.
  const nextSlot = nextFreeSlot(["garage", "warehouse", "hyperscale"]);
  let available: AvailableLot;
  if (nextSlot) {
    const rect = rectToWorld(district, nextSlot.rect);
    available = { slotIndex: nextSlot.index, lotClass: nextSlot.lotClass, rect, center: centerOf(rect), hitBox: markerBox(rect) };
  } else {
    const rect = placeOverflow("garage");
    available = { slotIndex: null, lotClass: "garage", rect, center: centerOf(rect), hitBox: markerBox(rect) };
  }
  const freeSlots: FreeSlot[] = district.slots
    .filter((s) => !taken.has(s.index))
    .map((s) => ({ slotIndex: s.index, lotClass: s.lotClass, rect: rectToWorld(district, s.rect) }));

  return { lots, lotByDatacenter: new Map(lots.map((l) => [l.datacenterId, l])), available, freeSlots, overflowRoads, extent };
}

function markerBox(rect: WorldRect): Box3 {
  const c = centerOf(rect);
  const half = Math.min(rect.maxX - rect.minX, rect.maxZ - rect.minZ) * 0.3;
  return new Box3(new Vector3(c.x - half, 0, c.z - half), new Vector3(c.x + half, 6, c.z + half));
}

/** Which datacenter's reserved lot contains the ground point (x, z)? */
export function lotAtPoint(layout: DistrictLayout, x: number, z: number): DistrictLot | undefined {
  return layout.lots.find((l) => x >= l.rect.minX && x <= l.rect.maxX && z >= l.rect.minZ && z <= l.rect.maxZ);
}

export type DistrictPick = { kind: "datacenter"; datacenterId: string; distance: number } | { kind: "available"; distance: number };

const _hit = new Vector3();

/** Nearest lot hit box (datacenter buildings or the available-lot marker) along a world ray. */
export function pickDistrict(ray: Ray, layout: DistrictLayout): DistrictPick | null {
  let best: DistrictPick | null = null;
  for (const lot of layout.lots) {
    if (!ray.intersectBox(lot.hitBox, _hit)) continue;
    const distance = ray.origin.distanceTo(_hit);
    if (!best || distance < best.distance) best = { kind: "datacenter", datacenterId: lot.datacenterId, distance };
  }
  if (ray.intersectBox(layout.available.hitBox, _hit)) {
    const distance = ray.origin.distanceTo(_hit);
    if (!best || distance < best.distance) best = { kind: "available", distance };
  }
  return best;
}
