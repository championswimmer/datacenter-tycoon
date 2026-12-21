/**
 * Campus lots (#131, plan 057): the pure mapping from the game-logic region grid + the region's datacenters to what the
 * district shows and what picking can hit.
 *
 * Rules:
 *  - every lot of `Region.grid` is a uniform world rectangle between roads (`District.lots`);
 *  - a datacenter stands on **its own `lotId`** (game logic decides which; nothing here assigns lots), its shell centred
 *    on the lot with room for the maximum upgrade attachments (`lotOrigin`);
 *  - a free `buildable` lot is pickable ("build here") and the first one in game logic's auto-pick order is the default
 *    lot; infrastructure lots are pickable too (they show their label).
 */
import { Box3, Ray, Vector3 } from "three";
import { regionLotAutoPickOrder, type InfrastructureKind } from "@datacenter-tycoon/game-logic";
import { shellStyleForSpec, type ShellStyle } from "../../render";
import { DISTRICT_TILE, lotGridWorldRect, type District, type DistrictLotSite, type WorldRect } from "./districtGenerator";
import { maxLotExtents, shellBoundsFor, type Extents } from "./lotModel";

export interface DatacenterLotInput {
  id: string;
  specId: string;
  builtAtTick: number;
  /** The region lot the datacenter stands on (`Datacenter.lotId`). */
  lotId: string;
  grid: { rows: number; positionsPerRow: number };
}

export interface DistrictLot {
  datacenterId: string;
  /** The game-logic lot id this datacenter stands on. */
  lotId: string;
  style: ShellStyle;
  /** Lot rectangle (world). */
  rect: WorldRect;
  /** Where the shell origin (its centre) sits. The shell faces +Z (south). */
  origin: { x: number; z: number };
  /** Click / tap target around the buildings. */
  hitBox: Box3;
  /** Point on the road in front of the lot (world). */
  frontage: { x: number; z: number };
}

/** A free `buildable` lot. */
export interface FreeLot {
  lotId: string;
  col: number;
  row: number;
  rect: WorldRect;
  center: { x: number; z: number };
  /** Click / tap target: most of the lot, so a phone tap anywhere on the empty land builds there. */
  hitBox: Box3;
}

/** An infrastructure lot (power station, network switch, substation, cooling plant). */
export interface InfrastructureSite {
  lotId: string;
  kind: InfrastructureKind;
  rect: WorldRect;
  center: { x: number; z: number };
  hitBox: Box3;
}

export interface DistrictLayout {
  lots: readonly DistrictLot[];
  lotByDatacenter: ReadonlyMap<string, DistrictLot>;
  /** Free buildable lots, in game logic's auto-pick order. */
  freeLots: readonly FreeLot[];
  /** The default free lot (`freeLots[0]`: what `BuildDatacenter` picks without a `lotId`), or `null` when the region is full. */
  available: FreeLot | null;
  infrastructure: readonly InfrastructureSite[];
  /** The lot grid with its perimeter roads (what the default camera frames). */
  lotGrid: WorldRect;
  /** Everything: the lot grid, its perimeter roads and the town around it. The camera bounds fit this. */
  extent: WorldRect;
}

const HIT_HEIGHT = 12;
const HIT_PAD = 1.5;
/** Ground-level inset of a lot's pick box, so neighbouring lots never share an edge. */
const LOT_PICK_INSET = 3;
const FREE_LOT_PICK_HEIGHT = 5;
const INFRASTRUCTURE_PICK_HEIGHT = 16;

/** Stable build order. Ids compare numerically where they end in digits (`dc-2` < `dc-10`). */
export function orderDatacenters<T extends Pick<DatacenterLotInput, "id" | "builtAtTick">>(dcs: readonly T[]): T[] {
  return [...dcs].sort((a, b) => a.builtAtTick - b.builtAtTick || a.id.localeCompare(b.id, "en", { numeric: true }));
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
  const c = { x: (rect.minX + rect.maxX) / 2, z: (rect.minZ + rect.maxZ) / 2 };
  return { x: c.x - (e.minX + e.maxX) / 2, z: c.z - (e.minZ + e.maxZ) / 2 };
}

/** The ground a datacenter reserves for itself at maximum upgrades (world), around its shell origin. */
export function lotReservedRect(style: ShellStyle, origin: { x: number; z: number }): WorldRect {
  const e = lotExtents(style);
  return { minX: origin.x + e.minX, maxX: origin.x + e.maxX, minZ: origin.z + e.minZ, maxZ: origin.z + e.maxZ };
}

function hitBoxFor(input: DatacenterLotInput, style: ShellStyle, origin: { x: number; z: number }): Box3 {
  const b = shellBoundsFor(style, input.grid.rows, input.grid.positionsPerRow);
  return new Box3(
    new Vector3(origin.x + b.minX - HIT_PAD, 0, origin.z + b.minZ - HIT_PAD),
    new Vector3(origin.x + b.maxX + HIT_PAD, HIT_HEIGHT, origin.z + b.maxZ + HIT_PAD),
  );
}

function lotBox(rect: WorldRect, height: number): Box3 {
  return new Box3(
    new Vector3(rect.minX + LOT_PICK_INSET, 0, rect.minZ + LOT_PICK_INSET),
    new Vector3(rect.maxX - LOT_PICK_INSET, height, rect.maxZ - LOT_PICK_INSET),
  );
}

export function layoutDistrict(district: District, datacenters: readonly DatacenterLotInput[]): DistrictLayout {
  const siteById = new Map<string, DistrictLotSite>(district.lots.map((lot) => [lot.id, lot]));
  const taken = new Set<string>();
  const lots: DistrictLot[] = [];
  for (const dc of orderDatacenters(datacenters)) {
    const site = siteById.get(dc.lotId);
    // A datacenter whose lot is not in the region grid (cannot happen with game-logic saves) has nowhere to stand.
    if (!site || site.kind !== "buildable" || taken.has(site.id)) continue;
    taken.add(site.id);
    const style = shellStyleForSpec(dc.specId, dc.grid.rows, dc.grid.positionsPerRow);
    const origin = lotOrigin(style, site.world);
    lots.push({
      datacenterId: dc.id,
      lotId: site.id,
      style,
      rect: site.world,
      origin,
      hitBox: hitBoxFor(dc, style, origin),
      frontage: { x: site.center.x, z: site.world.maxZ + DISTRICT_TILE / 2 },
    });
  }

  const freeSite = (lot: DistrictLotSite): FreeLot => ({
    lotId: lot.id,
    col: lot.col,
    row: lot.row,
    rect: lot.world,
    center: lot.center,
    hitBox: lotBox(lot.world, FREE_LOT_PICK_HEIGHT),
  });
  // Auto-pick order is game logic's (nearest the power station, then row, then column): the first free lot is the default.
  const order = regionLotAutoPickOrder({ cols: district.grid.cols, rows: district.grid.rows, lots: district.lots.map(({ id, col, row, kind }) => ({ id, col, row, kind })) });
  const freeLots = order.filter((lot) => !taken.has(lot.id)).map((lot) => freeSite(siteById.get(lot.id)!));

  const infrastructure: InfrastructureSite[] = district.lots
    .filter((lot) => lot.kind !== "buildable")
    .map((lot) => ({ lotId: lot.id, kind: lot.kind as InfrastructureKind, rect: lot.world, center: lot.center, hitBox: lotBox(lot.world, INFRASTRUCTURE_PICK_HEIGHT) }));

  const extent = lotGridWorldRect(district);
  // The camera may roam the whole town, not only the lots.
  const town = district.cols > 0 ? { minX: -(district.origin.col + 0.5) * district.tile, maxX: (district.cols - district.origin.col - 0.5) * district.tile, minZ: -(district.origin.row + 0.5) * district.tile, maxZ: (district.rows - district.origin.row - 0.5) * district.tile } : extent;
  return {
    lots,
    lotByDatacenter: new Map(lots.map((l) => [l.datacenterId, l])),
    freeLots,
    available: freeLots[0] ?? null,
    infrastructure,
    lotGrid: extent,
    extent: town,
  };
}

/** Which datacenter's lot contains the ground point (x, z)? */
export function lotAtPoint(layout: DistrictLayout, x: number, z: number): DistrictLot | undefined {
  return layout.lots.find((l) => x >= l.rect.minX && x <= l.rect.maxX && z >= l.rect.minZ && z <= l.rect.maxZ);
}

export type DistrictPick =
  | { kind: "datacenter"; datacenterId: string; distance: number }
  | { kind: "freeLot"; lotId: string; distance: number }
  | { kind: "infrastructure"; lotId: string; infrastructureKind: InfrastructureKind; distance: number };

const _hit = new Vector3();

/** Nearest hit among datacenter buildings, free lots and infrastructure lots along a world ray. */
export function pickDistrict(ray: Ray, layout: DistrictLayout): DistrictPick | null {
  let best: DistrictPick | null = null;
  const consider = (box: Box3, make: (distance: number) => DistrictPick): void => {
    if (!ray.intersectBox(box, _hit)) return;
    const distance = ray.origin.distanceTo(_hit);
    if (!best || distance < best.distance) best = make(distance);
  };
  for (const lot of layout.lots) consider(lot.hitBox, (distance) => ({ kind: "datacenter", datacenterId: lot.datacenterId, distance }));
  for (const lot of layout.freeLots) consider(lot.hitBox, (distance) => ({ kind: "freeLot", lotId: lot.lotId, distance }));
  for (const site of layout.infrastructure) consider(site.hitBox, (distance) => ({ kind: "infrastructure", lotId: site.lotId, infrastructureKind: site.kind, distance }));
  return best;
}
