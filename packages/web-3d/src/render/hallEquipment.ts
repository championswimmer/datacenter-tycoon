/**
 * Hall equipment (#113): CRAC/CRAH units by cooling type, PDUs, network racks by network type (cat6/cat8/fiber) and
 * raised-floor tiles (plain + perforated). Builders take the EFFECTIVE type (from canonical infrastructure/upgrade
 * views), never blueprint spec data.
 */
import { Group, type BufferGeometry } from "three";
import type { CoolingType, DatacenterNetworkType } from "@datacenter-tycoon/game-logic";
import { box, cylinder, floorPlane, groupOf, instancesFrom, mergeParts, meshOf } from "./geo";
import { getMaterials } from "./materials";
import { FLOOR_TILE } from "./dimensions";
import { rackHeightWorld } from "./rackFormFactor";
import type { SwatchName } from "./palette";

/** Name of the hall cooling unit shown for a cooling type. */
export function hallCoolingUnitKind(coolingType: CoolingType): "crac" | "crah" | "cdu" {
  return coolingType === "air" ? "crac" : coolingType === "hybrid" ? "crah" : "cdu";
}

/**
 * Perimeter cooling unit, `1.8 × 0.9 × 2.0` m, front facing +Z.
 * CRAC (air): direct-expansion unit with big grille; CRAH (hybrid): chilled-water unit with pipe stubs; CDU (liquid):
 * coolant distribution unit with blue/copper manifolds.
 */
export function buildHallCoolingUnit(coolingType: CoolingType): Group {
  const kind = hallCoolingUnitKind(coolingType);
  const parts: BufferGeometry[] = [box(1.8, 0.15, 0.9, "metalDark"), box(1.8, 1.85, 0.9, kind === "cdu" ? "concreteLight" : "white", { y: 0.15 })];
  // louvres / grille on the front
  const louvres = kind === "crac" ? 7 : 4;
  for (let i = 0; i < louvres; i += 1) parts.push(box(1.3, 0.05, 0.04, "metalDark", { x: -0.15, y: 0.5 + i * 0.16, z: 0.46 }));
  parts.push(box(0.3, 0.45, 0.04, "black", { x: 0.65, y: 1.4, z: 0.46 }));
  parts.push(box(0.2, 0.08, 0.04, kind === "cdu" ? "skyDeep" : "ok", { x: 0.65, y: 1.55, z: 0.48 }));
  if (kind === "crah") {
    parts.push(cylinder(0.08, 0.08, 0.5, "skyDeep", { x: -0.6, y: 2.0 }));
    parts.push(cylinder(0.08, 0.08, 0.5, "copper", { x: -0.3, y: 2.0 }));
  }
  if (kind === "cdu") {
    parts.push(box(1.5, 0.12, 0.12, "skyDeep", { y: 2.0, z: 0.15 }));
    parts.push(box(1.5, 0.12, 0.12, "copper", { y: 2.0, z: -0.15 }));
    for (const x of [-0.6, 0, 0.6]) parts.push(cylinder(0.05, 0.05, 0.4, "skyDeep", { x, y: 2.0, z: 0.15 }, 6));
  } else {
    parts.push(cylinder(0.3, 0.3, 0.08, "metalDark", { x: -0.45, y: 2.0 }, 10));
  }
  const g = groupOf(`hall-${kind}`, meshOf(mergeParts(parts), getMaterials().palette, kind));
  g.userData = { kind, coolingType };
  return g;
}

/** Power distribution unit: dark cabinet with a display and breaker rows. `0.8 × 0.6 × 1.8` m. */
export function buildPdu(): Group {
  const parts: BufferGeometry[] = [box(0.8, 1.8, 0.6, "rackFrame"), box(0.7, 1.7, 0.04, "rackDoor", { y: 0.05, z: 0.31 })];
  parts.push(box(0.3, 0.16, 0.04, "black", { x: -0.15, y: 1.4, z: 0.34 }));
  parts.push(box(0.26, 0.1, 0.04, "ok", { x: -0.15, y: 1.43, z: 0.355 }));
  for (let i = 0; i < 4; i += 1) parts.push(box(0.5, 0.06, 0.04, i % 2 ? "warning" : "rackPanelLight", { y: 0.3 + i * 0.18, z: 0.34 }));
  parts.push(box(0.8, 0.06, 0.6, "warning", { y: 0 }));
  return groupOf("pdu", meshOf(mergeParts(parts), getMaterials().palette, "pdu"));
}

const NETWORK_SWATCH: Readonly<Record<DatacenterNetworkType, SwatchName>> = {
  cat6: "skyDeep",
  cat8: "sunWarm",
  fiber: "ledMemory",
};

/** Number of patch-panel bays shown per network type (fibre is densest). */
export const NETWORK_RACK_PANELS: Readonly<Record<DatacenterNetworkType, number>> = { cat6: 4, cat8: 6, fiber: 8 };

/**
 * Network rack (switches + patch panels + cable bundles). Looks different per network type:
 * cat6 – few blue cables, cat8 – more, thick orange cables, fiber – dense aqua/violet fibre trays on top.
 */
export function buildNetworkRack(networkType: DatacenterNetworkType): Group {
  const H = rackHeightWorld(42);
  const cable = NETWORK_SWATCH[networkType];
  const panels = NETWORK_RACK_PANELS[networkType];
  const parts: BufferGeometry[] = [
    box(0.6, 0.06, 1, "rackFrame"),
    box(0.58, H - 0.12, 0.96, "rackBody", { y: 0.06 }),
    box(0.62, 0.06, 1.02, "rackFrame", { y: H - 0.06 }),
    box(0.54, H - 0.2, 0.03, "rackDoor", { y: 0.1, z: 0.49 }),
  ];
  for (let i = 0; i < panels; i += 1) {
    const y = 0.25 + i * ((H - 0.7) / panels);
    parts.push(box(0.5, 0.1, 0.03, "metalLight", { y, z: 0.5 }));
    for (let j = 0; j < 8; j += 1) parts.push(box(0.04, 0.04, 0.03, i % 2 ? "ok" : "black", { x: -0.2 + j * 0.057, y: y + 0.03, z: 0.52 }));
    // patch cord hanging from this panel
    parts.push(box(0.03, 0.22, 0.03, cable, { x: -0.18 + (i % 4) * 0.12, y: y - 0.2, z: 0.53 }));
  }
  // overhead cable tray along +Z with the network colour
  const trayLen = networkType === "fiber" ? 1.6 : networkType === "cat8" ? 1.2 : 0.9;
  parts.push(box(0.4, 0.08, trayLen, "metalDark", { y: H + 0.12, z: -0.2 + trayLen / 2 - 0.5 }));
  parts.push(box(0.3, 0.06, trayLen - 0.1, cable, { y: H + 0.2, z: -0.2 + trayLen / 2 - 0.5 }));
  if (networkType === "fiber") parts.push(box(0.14, 0.1, 0.5, "ledCompute", { x: 0.12, y: H + 0.3, z: 0.1 }));
  const g = groupOf(`network-rack-${networkType}`, meshOf(mergeParts(parts), getMaterials().palette, "network-rack"));
  g.userData = { networkType, panels };
  return g;
}

/** One raised-floor tile (plain or perforated), `FLOOR_TILE` square, top face at y = 0. */
export function buildFloorTileGeometry(perforated: boolean): BufferGeometry {
  const t = FLOOR_TILE;
  const parts: BufferGeometry[] = [
    box(t - 0.01, 0.06, t - 0.01, "concreteLight", { y: -0.06 }),
    box(t + 0.0, 0.04, t + 0.0, "concreteDark", { y: -0.1 }),
  ];
  if (perforated) {
    const n = 4;
    const cell = (t - 0.14) / n;
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < n; j += 1) {
        parts.push(floorPlane(cell * 0.55, cell * 0.55, "black", { x: -t / 2 + 0.07 + cell * (i + 0.5), y: 0.004, z: -t / 2 + 0.07 + cell * (j + 0.5) }));
      }
    }
  } else {
    parts.push(floorPlane(t - 0.08, t - 0.08, "concrete", { y: 0.003 }));
  }
  return mergeParts(parts);
}

export interface RaisedFloorOptions {
  width: number;
  depth: number;
  /** Predicate (tile column, tile row) → perforated tile? Default: every 4th row (cold aisle). */
  perforated?: (col: number, row: number) => boolean;
}

/** Raised floor covering `width × depth`: two instanced meshes (plain + perforated) → 2 draw calls. Centred on origin. */
export function buildRaisedFloor({ width, depth, perforated = (_c, r) => r % 4 === 1 }: RaisedFloorOptions): Group {
  const cols = Math.max(1, Math.ceil(width / FLOOR_TILE));
  const rows = Math.max(1, Math.ceil(depth / FLOOR_TILE));
  const plain: { x: number; z: number }[] = [];
  const perf: { x: number; z: number }[] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const p = { x: (c - (cols - 1) / 2) * FLOOR_TILE, z: (r - (rows - 1) / 2) * FLOOR_TILE };
      (perforated(c, r) ? perf : plain).push(p);
    }
  }
  const m = getMaterials().palette;
  const g = groupOf("raised-floor");
  if (plain.length) g.add(instancesFrom(getFloorTile(false), m, plain, "floor-tiles"));
  if (perf.length) g.add(instancesFrom(getFloorTile(true), m, perf, "floor-tiles-perforated"));
  g.userData = { cols, rows, tiles: cols * rows, perforatedTiles: perf.length, width: cols * FLOOR_TILE, depth: rows * FLOOR_TILE };
  return g;
}

const tileCache: Record<string, BufferGeometry> = {};
function getFloorTile(perforated: boolean): BufferGeometry {
  const key = perforated ? "perf" : "plain";
  return (tileCache[key] ??= buildFloorTileGeometry(perforated));
}
