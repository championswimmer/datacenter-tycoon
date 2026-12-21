/**
 * Infrastructure links (#132, plan 057): the pure mapping from the canonical views (RenderBuilding = effective
 * infrastructure, RenderRegion.fabric = `summarizeRegionFabricViewFromState` members) and the region's infrastructure
 * lots to what the district draws, all along the grid-line roads:
 *
 *   - the regional grid: a trunk line from the power station to every substation lot (the lots exist, so the lines do);
 *   - a grid feed from the nearest substation (the power station when a region has none) to every datacenter that
 *     imports grid power;
 *   - on-site generation (generator sets + solar tables in the yard) from the effective on-site generation capacity;
 *   - a fibre link between consecutive datacenters of the region fabric, plus one from the first member to the nearest
 *     network switch lot.
 *
 * Lines attach at each prop's `anchors.feed`. Nothing is invented: a datacenter without grid import has no feed, a region
 * whose fabric is inactive has no fibre.
 */
import { planAttachments, type ShellStyle } from "../../render";
import type { RenderBuilding, RenderRegion } from "../../model/types";
import { tileCenterX, tileCenterZ, type District, type DistrictLotSite, type TileCell } from "./districtGenerator";
import type { DistrictLayout, DistrictLot } from "./districtLayout";
import { infrastructureAnchors } from "./infraProps";
import { attachmentParamsFor, shellBoundsFor, yardContentsFor, type YardContents } from "./lotModel";
import { cellToWorld, findRoadPath, lotRoadCell } from "./roadRouting";

export type Point = { x: number; z: number };

/** Sidewalk offsets: power runs on the north/east kerb, fibre on the south/west kerb (axis-aligned roads). */
export const POWER_OFFSET: Point = { x: 3.2, z: -3.2 };
export const FIBER_OFFSET: Point = { x: -3.2, z: 3.2 };

/** A power line along the roads plus its private tails across the lots at each end. */
export interface PowerLine {
  /** Road cells from the source lot's gate to the target lot's gate. */
  cells: TileCell[];
  /** Whole world polyline (source feed anchor → kerb → target anchor). */
  path: Point[];
  /** The off-road stretches (each starts / ends on the kerb polyline), drawn as separate lines. */
  tails: Point[][];
}

/** Grid feed from a substation (or the power station) to a datacenter that imports grid power. */
export interface PowerFeed extends PowerLine {
  datacenterId: string;
  gridImportKw: number;
  /** The infrastructure lot the line starts at. */
  sourceLotId: string;
}

/** The regional grid itself: power station → each substation. Always present, whatever is built. */
export interface PowerTrunk extends PowerLine {
  fromLotId: string;
  toLotId: string;
}

export interface FiberLink {
  kind: "datacenter" | "hub";
  /** Datacenter id the link starts at. */
  from: string;
  /** Datacenter id (kind "datacenter") or the network switch lot id (kind "hub"). */
  to: string;
  path: Point[];
}

export interface OnsiteGeneration {
  datacenterId: string;
  yard: YardContents;
}

export interface InfrastructureLinks {
  powerFeeds: PowerFeed[];
  powerTrunks: PowerTrunk[];
  fiberLinks: FiberLink[];
  onsite: OnsiteGeneration[];
}

export type LinkBuilding = Pick<RenderBuilding, "datacenterId" | "specId" | "grid" | "coolingType" | "onsiteGenerationKw" | "gridImportKw" | "networkType">;
export type LinkFabric = Pick<RenderRegion["fabric"], "active" | "memberDcIds">;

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

/** One end of a link: the point inside a lot, and the road cell it joins. */
interface Endpoint {
  anchor: Point;
  cell: TileCell;
}

/** A road-bound line between two endpoints: kerb polyline plus the off-road tails at both ends. */
function roadLine(d: District, from: Endpoint, to: Endpoint, offset: Point): PowerLine | null {
  const cells = findRoadPath(d, from.cell, to.cell);
  if (!cells) return null;
  const kerb = offsetPath(d, cells, offset);
  const first = kerb[0]!;
  const last = kerb[kerb.length - 1]!;
  const head = [from.anchor, { x: from.anchor.x, z: first.z }, first];
  const tail = [last, { x: to.anchor.x, z: last.z }, to.anchor];
  return { cells, path: [...head.slice(0, -1), ...kerb, ...tail.slice(1)], tails: [head, tail] };
}

export function planInfrastructureLinks(
  d: District,
  layout: DistrictLayout,
  buildings: ReadonlyMap<string, LinkBuilding>,
  fabric: LinkFabric,
): InfrastructureLinks {
  const links: InfrastructureLinks = { powerFeeds: [], powerTrunks: [], fiberLinks: [], onsite: [] };
  const siteOf = new Map<string, DistrictLotSite>(d.lots.map((lot) => [lot.id, lot]));
  const infraEndpoint = (lotId: string): Endpoint => {
    const site = siteOf.get(lotId)!;
    const { feed } = infrastructureAnchors(site, d.seed);
    return { anchor: feed, cell: lotRoadCell(d, site, feed.x) };
  };
  const lotEndpoint = (lot: DistrictLot, anchor: Point): Endpoint => ({ anchor, cell: lotRoadCell(d, siteOf.get(lot.lotId)!, lot.frontage.x) });

  const stations = layout.infrastructure.filter((s) => s.kind === "power_station");
  const substations = layout.infrastructure.filter((s) => s.kind === "substation");
  const sources = substations.length > 0 ? substations : stations;
  const switches = layout.infrastructure.filter((s) => s.kind === "network_switch");

  // The regional grid: station → each substation.
  for (const sub of substations) {
    const to = infraEndpoint(sub.lotId);
    let best: { station: string; line: PowerLine } | null = null;
    for (const station of stations) {
      const line = roadLine(d, infraEndpoint(station.lotId), to, POWER_OFFSET);
      if (line && (!best || line.cells.length < best.line.cells.length)) best = { station: station.lotId, line };
    }
    if (best) links.powerTrunks.push({ fromLotId: best.station, toLotId: sub.lotId, ...best.line });
  }

  for (const lot of layout.lots) {
    const building = buildings.get(lot.datacenterId);
    if (!building) continue;
    links.onsite.push({ datacenterId: lot.datacenterId, yard: yardContentsFor(building, lot.style) });
    if (building.gridImportKw <= 0) continue;
    const target = lotEndpoint(lot, attachmentAnchor(lot, building, "substation"));
    let best: { sourceLotId: string; line: PowerLine } | null = null;
    for (const source of sources) {
      const line = roadLine(d, infraEndpoint(source.lotId), target, POWER_OFFSET);
      if (line && (!best || line.cells.length < best.line.cells.length)) best = { sourceLotId: source.lotId, line };
    }
    if (best) links.powerFeeds.push({ datacenterId: lot.datacenterId, gridImportKw: building.gridImportKw, sourceLotId: best.sourceLotId, ...best.line });
  }

  if (fabric.active) {
    const members = new Set(fabric.memberDcIds.map(String));
    const lots = layout.lots.filter((l) => members.has(l.datacenterId) && buildings.has(l.datacenterId));
    const hut = (lot: DistrictLot): Endpoint => lotEndpoint(lot, attachmentAnchor(lot, buildings.get(lot.datacenterId)!, "fiberHut"));
    for (let i = 0; i + 1 < lots.length; i += 1) {
      const line = roadLine(d, hut(lots[i]!), hut(lots[i + 1]!), FIBER_OFFSET);
      if (line) links.fiberLinks.push({ kind: "datacenter", from: lots[i]!.datacenterId, to: lots[i + 1]!.datacenterId, path: line.path });
    }
    const first = lots[0];
    if (first) {
      const start = hut(first);
      let best: { lotId: string; line: PowerLine } | null = null;
      for (const sw of switches) {
        const line = roadLine(d, start, infraEndpoint(sw.lotId), FIBER_OFFSET);
        if (line && (!best || line.cells.length < best.line.cells.length)) best = { lotId: sw.lotId, line };
      }
      if (best) links.fiberLinks.push({ kind: "hub", from: first.datacenterId, to: best.lotId, path: best.line.path });
    }
  }
  return links;
}

/** A cheap stable string of what the links depend on, to rebuild meshes only when it changes. */
export function linksSignature(links: InfrastructureLinks): string {
  const feeds = links.powerFeeds.map((f) => `${f.datacenterId}<${f.sourceLotId}:${f.cells.length}:${f.path.length}`).join(",");
  const trunks = links.powerTrunks.map((t) => `${t.fromLotId}>${t.toLotId}:${t.cells.length}`).join(",");
  const fibers = links.fiberLinks.map((f) => `${f.from}>${f.to}:${f.path.length}`).join(",");
  const onsite = links.onsite.map((o) => `${o.datacenterId}:${o.yard.generators}/${o.yard.solarTables}`).join(",");
  return `${feeds}|${trunks}|${fibers}|${onsite}`;
}

/**
 * The shared power network as polylines: the union of every line's road cells, split at junctions so shared stretches are
 * built once, plus each line's private tails into its lots.
 */
export function powerNetworkPolylines(d: District, lines: readonly PowerLine[]): Point[][] {
  const key = (c: TileCell): string => `${c.col},${c.row}`;
  const adj = new Map<string, Set<string>>();
  const cellOf = new Map<string, TileCell>();
  for (const f of lines) {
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
  const out: Point[][] = [];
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
    out.push(line);
  };
  for (const k of [...adj.keys()].sort()) {
    if (!isNode(k)) continue;
    for (const n of [...adj.get(k)!].sort()) if (!seenEdges.has(edgeId(k, n))) walk(k, n);
  }
  // Pure loops (cannot occur for tree-shaped shortest paths, but stay total).
  for (const k of [...adj.keys()].sort()) for (const n of [...adj.get(k)!].sort()) if (!seenEdges.has(edgeId(k, n))) walk(k, n);
  for (const f of lines) for (const tail of f.tails) if (tail.length > 1) out.push(tail);
  return out;
}
