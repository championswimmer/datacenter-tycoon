/**
 * Infrastructure links (#132): the pure mapping from the canonical views (RenderBuilding = effective infrastructure,
 * RenderRegion.fabric = `summarizeRegionFabricViewFromState` members) to what the district draws:
 *
 *   - a grid feed (power line from the district power plant along the roads) to every datacenter that imports grid power;
 *   - on-site generation (generator sets + solar tables in the yard) from the effective on-site generation capacity;
 *   - a fibre link between consecutive datacenters of the region fabric, plus one from the first member to the fibre hub.
 *
 * Nothing is invented: a datacenter without grid import has no feed, a region whose fabric is inactive has no fibre.
 */
import { planAttachments, type ShellStyle } from "../../render";
import type { RenderBuilding, RenderRegion } from "../../model/types";
import { tileCenterX, tileCenterZ, type District, type TileCell } from "./districtGenerator";
import type { DistrictLayout, DistrictLot } from "./districtLayout";
import { attachmentParamsFor, shellBoundsFor, yardContentsFor, type YardContents } from "./lotModel";
import { cellToWorld, findRoadPath, nearestRoadCell } from "./roadRouting";

export type Point = { x: number; z: number };

/** Sidewalk offsets: power runs on the north/east kerb, fibre on the south/west kerb (axis-aligned roads). */
export const POWER_OFFSET: Point = { x: 3.2, z: -3.2 };
export const FIBER_OFFSET: Point = { x: -3.2, z: 3.2 };

export interface PowerFeed {
  datacenterId: string;
  gridImportKw: number;
  /** Road cells from the power plant's entry to the lot's frontage. */
  cells: TileCell[];
  /** World polyline (offset onto the kerb) from the plant to the datacenter's substation. */
  path: Point[];
}

export interface FiberLink {
  kind: "datacenter" | "hub";
  /** Datacenter id the link starts at. */
  from: string;
  /** Datacenter id (kind "datacenter") or `"hub"`. */
  to: string;
  path: Point[];
}

export interface OnsiteGeneration {
  datacenterId: string;
  yard: YardContents;
}

export interface InfrastructureLinks {
  powerFeeds: PowerFeed[];
  fiberLinks: FiberLink[];
  onsite: OnsiteGeneration[];
}

export type LinkBuilding = Pick<RenderBuilding, "datacenterId" | "specId" | "grid" | "coolingType" | "onsiteGenerationKw" | "gridImportKw" | "networkType">;
export type LinkFabric = Pick<RenderRegion["fabric"], "active" | "memberDcIds">;

function frontageCell(d: District, lot: DistrictLot): TileCell {
  if (lot.slotIndex !== null) return d.slots[lot.slotIndex]!.frontage;
  return nearestRoadCell(d, lot.frontage.x, lot.frontage.z);
}

function offsetPath(d: District, cells: readonly TileCell[], offset: Point): Point[] {
  return cells.map((c) => ({ x: tileCenterX(d, c.col) + offset.x, z: tileCenterZ(d, c.row) + offset.z }));
}

/** Where a yard attachment of `kind` sits for a lot (world), or the lot frontage when the plan has none. */
function attachmentAnchor(lot: DistrictLot, building: LinkBuilding, kind: "substation" | "fiberHut"): Point {
  const style: ShellStyle = lot.style;
  const params = attachmentParamsFor(building, style);
  const bounds = shellBoundsFor(style, building.grid.rows, building.grid.positionsPerRow);
  const item = planAttachments(params, bounds).find((p) => p.kind === kind);
  return item ? { x: lot.origin.x + item.x, z: lot.origin.z + item.z } : lot.frontage;
}

/** From the last road point, run along the kerb to the anchor's x, then straight to the anchor. */
function withTail(path: Point[], anchor: Point): Point[] {
  const last = path[path.length - 1];
  if (!last) return [anchor];
  return [...path, { x: anchor.x, z: last.z }, anchor];
}

export function planInfrastructureLinks(
  d: District,
  layout: DistrictLayout,
  buildings: ReadonlyMap<string, LinkBuilding>,
  fabric: LinkFabric,
): InfrastructureLinks {
  const links: InfrastructureLinks = { powerFeeds: [], fiberLinks: [], onsite: [] };
  const plantCells = (target: TileCell): TileCell[] | null => findRoadPath(d, d.powerPlant.entry, target);

  for (const lot of layout.lots) {
    const building = buildings.get(lot.datacenterId);
    if (!building) continue;
    links.onsite.push({ datacenterId: lot.datacenterId, yard: yardContentsFor(building, lot.style) });
    if (building.gridImportKw <= 0) continue;
    const cells = plantCells(frontageCell(d, lot));
    if (!cells) continue;
    links.powerFeeds.push({
      datacenterId: lot.datacenterId,
      gridImportKw: building.gridImportKw,
      cells,
      path: withTail(offsetPath(d, cells, POWER_OFFSET), attachmentAnchor(lot, building, "substation")),
    });
  }

  if (fabric.active) {
    const members = new Set(fabric.memberDcIds.map(String));
    const lots = layout.lots.filter((l) => members.has(l.datacenterId) && buildings.has(l.datacenterId));
    const route = (a: TileCell, b: TileCell): TileCell[] | null => findRoadPath(d, a, b);
    for (let i = 0; i + 1 < lots.length; i += 1) {
      const a = lots[i]!;
      const b = lots[i + 1]!;
      const cells = route(frontageCell(d, a), frontageCell(d, b));
      if (!cells) continue;
      const path = offsetPath(d, cells, FIBER_OFFSET);
      const start = attachmentAnchor(a, buildings.get(a.datacenterId)!, "fiberHut");
      const end = attachmentAnchor(b, buildings.get(b.datacenterId)!, "fiberHut");
      links.fiberLinks.push({
        kind: "datacenter",
        from: a.datacenterId,
        to: b.datacenterId,
        path: [start, { x: start.x, z: path[0]!.z }, ...path, { x: end.x, z: path[path.length - 1]!.z }, end],
      });
    }
    const first = lots[0];
    if (first) {
      const cells = route(frontageCell(d, first), d.fiberHub.entry);
      if (cells) {
        const path = offsetPath(d, cells, FIBER_OFFSET);
        const start = attachmentAnchor(first, buildings.get(first.datacenterId)!, "fiberHut");
        links.fiberLinks.push({ kind: "hub", from: first.datacenterId, to: "hub", path: [start, { x: start.x, z: path[0]!.z }, ...path] });
      }
    }
  }
  return links;
}

/** A cheap stable string of what the links depend on, to rebuild meshes only when it changes. */
export function linksSignature(links: InfrastructureLinks): string {
  const feeds = links.powerFeeds.map((f) => `${f.datacenterId}:${f.cells.length}:${f.path.length}`).join(",");
  const fibers = links.fiberLinks.map((f) => `${f.from}>${f.to}:${f.path.length}`).join(",");
  const onsite = links.onsite.map((o) => `${o.datacenterId}:${o.yard.generators}/${o.yard.solarTables}`).join(",");
  return `${feeds}|${fibers}|${onsite}`;
}

/**
 * The shared power network as polylines: the union of all feeds' road cells, split at junctions so shared stretches are
 * built once, plus each feed's private tail into its lot.
 */
export function powerNetworkPolylines(d: District, feeds: readonly PowerFeed[]): Point[][] {
  const key = (c: TileCell): string => `${c.col},${c.row}`;
  const adj = new Map<string, Set<string>>();
  const cellOf = new Map<string, TileCell>();
  for (const f of feeds) {
    for (let i = 0; i < f.cells.length; i += 1) {
      const c = f.cells[i]!;
      cellOf.set(key(c), c);
      if (!adj.has(key(c))) adj.set(key(c), new Set());
      if (i > 0) {
        const p = f.cells[i - 1]!;
        adj.get(key(c))!.add(key(p));
        adj.get(key(p))!.add(key(c));
      }
    }
  }
  const lines: Point[][] = [];
  const seenEdges = new Set<string>();
  const edgeId = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const pt = (k: string): Point => {
    const w = cellToWorld(d, cellOf.get(k)!);
    return { x: w.x + POWER_OFFSET.x, z: w.z + POWER_OFFSET.z };
  };
  const isNode = (k: string): boolean => adj.get(k)!.size !== 2;
  const walk = (start: string, next: string): void => {
    const line = [pt(start)];
    let prev = start;
    let cur = next;
    seenEdges.add(edgeId(start, next));
    for (;;) {
      line.push(pt(cur));
      if (isNode(cur)) break;
      const options = [...adj.get(cur)!].filter((n) => n !== prev);
      const n = options[0];
      if (!n || seenEdges.has(edgeId(cur, n))) break;
      seenEdges.add(edgeId(cur, n));
      prev = cur;
      cur = n;
    }
    lines.push(line);
  };
  for (const k of [...adj.keys()].sort()) {
    if (!isNode(k)) continue;
    for (const n of [...adj.get(k)!].sort()) if (!seenEdges.has(edgeId(k, n))) walk(k, n);
  }
  // Pure loops (cannot occur for tree-shaped shortest paths, but stay total).
  for (const k of [...adj.keys()].sort()) for (const n of [...adj.get(k)!].sort()) if (!seenEdges.has(edgeId(k, n))) walk(k, n);
  for (const f of feeds) {
    const tail = f.path.slice(f.cells.length);
    if (tail.length > 0) lines.push([f.path[f.cells.length - 1]!, ...tail]);
  }
  return lines;
}
