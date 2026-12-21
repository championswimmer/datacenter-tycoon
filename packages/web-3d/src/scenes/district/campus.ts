/**
 * Campus meshes (#131): a datacenter's shell + upgrade attachments on its lot, meadows for unused slots, and the
 * "available lot" marker. Shell and attachments are driven by the effective infrastructure (`RenderBuilding`), never
 * by blueprint spec fields.
 */
import { Group } from "three";
import { disposeObject3D } from "../../engine/disposal";
import {
  buildForest,
  buildShell,
  buildSignGeometry,
  buildUpgradeAttachments,
  coolingPlantLayout,
  getMaterials,
  shellStyleForSpec,
} from "../../render";
import { hash01 } from "../../render/random";
import { bakeGroup, box, floorPlane, groupOf, mergeParts, meshOf, cylinder } from "../../render/geo";
import type { RenderBuilding } from "../../model/types";
import type { WorldRect } from "./districtGenerator";
import { lotReservedRect, type DistrictLot, type FreeLot } from "./districtLayout";
import { hashString, shuffledBy } from "./rng";
import { attachmentParamsFor, campusExtents } from "./lotModel";
import { CAMPUS_GROUND_Y, LOW_TIER_DENSITY } from "./terrain";

const PAD_MARGIN = 3;

export interface CampusMeshes {
  group: Group;
  /** Cooling tower tops (district world coordinates) that emit steam. */
  steam: { x: number; y: number; z: number }[];
}

/** Shell + attachments for one datacenter, positioned at its lot origin. */
export function buildCampus(lot: DistrictLot, building: RenderBuilding): CampusMeshes {
  const style = shellStyleForSpec(building.specId, building.grid.rows, building.grid.positionsPerRow);
  const shell = buildShell({ style, rows: building.grid.rows, positionsPerRow: building.grid.positionsPerRow });
  const params = attachmentParamsFor(building, style);
  const attachments = buildUpgradeAttachments(params, shell);
  const m = getMaterials().palette;

  const g = groupOf(`campus-${building.datacenterId}`);
  // Lot pad (paved) under what is built now; the rest of the reserved lot stays meadow for future upgrades.
  const e = campusExtents(params, shell.bounds);
  const rel = {
    minX: Math.max(e.minX - PAD_MARGIN, lot.rect.minX - lot.origin.x + 1),
    maxX: Math.min(e.maxX + PAD_MARGIN, lot.rect.maxX - lot.origin.x - 1),
    minZ: Math.max(e.minZ - PAD_MARGIN, lot.rect.minZ - lot.origin.z + 1),
    maxZ: Math.min(e.maxZ + PAD_MARGIN, lot.rect.maxZ - lot.origin.z - 1),
  };
  const pad = box(rel.maxX - rel.minX, 0.04, rel.maxZ - rel.minZ, "concreteLight", {
    x: (rel.minX + rel.maxX) / 2,
    y: CAMPUS_GROUND_Y,
    z: (rel.minZ + rel.maxZ) / 2,
  });
  g.add(meshOf(mergeParts([pad]), m, "lot-pad"));
  const body = groupOf("campus-body", shell.group, attachments.group);
  g.add(bakeGroup(body, "campus-baked"));
  disposeObject3D(body); // the baked copy owns merged geometry; free the originals (instanced meshes were re-parented)
  g.position.set(lot.origin.x, 0, lot.origin.z);

  const steam: CampusMeshes["steam"] = [];
  const cooling = attachments.plan.find((p) => p.kind === "cooling");
  if (cooling && params.coolingType !== "air") {
    const layout = coolingPlantLayout(params.coolingType);
    const liquid = params.coolingType === "liquid";
    const step = liquid ? 9 : 6;
    const top = liquid ? 11 : 6.5;
    for (let i = 0; i < layout.towers; i += 1) {
      steam.push({ x: lot.origin.x + cooling.x - layout.width / 2 + step / 2 + i * step, y: top, z: lot.origin.z + cooling.z });
    }
  }
  return { group: g, steam };
}

/** Meadow + survey stakes + sparse woodland on free buildable lots. */
export function buildFreeLots(lots: readonly FreeLot[], seed = 0): Group {
  const g = groupOf("free-lots");
  const parts = [];
  for (const s of lots) {
    const w = s.rect.maxX - s.rect.minX - 4;
    const d = s.rect.maxZ - s.rect.minZ - 4;
    const cx = s.center.x;
    const cz = s.center.z;
    parts.push(floorPlane(w, d, "grassLight", { x: cx, y: CAMPUS_GROUND_Y + 0.03, z: cz }));
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      parts.push(box(0.3, 1.2, 0.3, "woodLight", { x: cx + (sx * w) / 2, y: CAMPUS_GROUND_Y, z: cz + (sz * d) / 2 }));
    }
    for (const sz of [-1, 1]) parts.push(box(w, 0.08, 0.15, "dirt", { x: cx, y: CAMPUS_GROUND_Y + 0.03, z: cz + (sz * d) / 2 }));
    for (const sx of [-1, 1]) parts.push(box(0.15, 0.08, d, "dirt", { x: cx + (sx * w) / 2, y: CAMPUS_GROUND_Y + 0.03, z: cz }));
  }
  if (parts.length) g.add(meshOf(mergeParts(parts), getMaterials().palette, "free-lot-meadows"));
  // Unclaimed land is woodland, cleared when a datacenter takes the lot.
  const points: { x: number; z: number }[] = [];
  for (const s of lots) {
    const w = s.rect.maxX - s.rect.minX - 8;
    const d = s.rect.maxZ - s.rect.minZ - 8;
    const count = Math.round((w * d) / FREE_LOT_TREE_AREA);
    const lotKey = s.col * 64 + s.row;
    for (let i = 0; i < count; i += 1) {
      points.push({ x: s.center.x + (hash01(seed, lotKey, i, 1) - 0.5) * w, z: s.center.z + (hash01(seed, lotKey, i, 2) - 0.5) * d });
    }
  }
  if (points.length) {
    const forest = buildForest({ seed: seed + 17, points: shuffledBy(points, seed + 17), mix: [2, 3, 1] });
    forest.position.y = CAMPUS_GROUND_Y;
    forest.userData.thin = LOW_TIER_DENSITY;
    g.add(forest);
  }
  return g;
}

/** Square metres of free lot per tree: free land is woodland, but a region has up to ~40 of them. */
const FREE_LOT_TREE_AREA = 300;

/** The "BUILD HERE" signpost is drawn this much bigger than life: it has to read on a 128 m × 80 m lot from the whole-grid view. */
const SIGN_SCALE = 3;

/** Marker for the default free lot: a glowing outline, a big signpost reading "BUILD HERE" and a floating arrow. */
export function buildAvailableMarker(lot: FreeLot): Group {
  const g = groupOf("available-lot");
  const w = lot.rect.maxX - lot.rect.minX - 6;
  const d = lot.rect.maxZ - lot.rect.minZ - 6;
  const edge = 1.1;
  const outline = [];
  for (const sz of [-1, 1]) outline.push(box(w, 0.1, edge, "sun", { y: CAMPUS_GROUND_Y + 0.05, z: (sz * d) / 2 }));
  for (const sx of [-1, 1]) outline.push(box(edge, 0.1, d, "sun", { x: (sx * w) / 2, y: CAMPUS_GROUND_Y + 0.05 }));
  const outlineMesh = meshOf(mergeParts(outline), getMaterials().emissive, "available-outline");
  g.add(outlineMesh);

  const post = [
    cylinder(0.18, 0.18, 4.2, "woodDark", { x: -2.6, y: CAMPUS_GROUND_Y }, 6),
    cylinder(0.18, 0.18, 4.2, "woodDark", { x: 2.6, y: CAMPUS_GROUND_Y }, 6),
    buildSignGeometry({ text: "BUILD HERE", pixel: 0.2, board: "ok", ink: "white" }).translate(0, 2.6, 0.2),
    // arrow pointing down at the plot
    box(0.7, 2.2, 0.7, "sun", { y: 7.2, z: 1 }),
  ];
  const sign = meshOf(mergeParts(post), getMaterials().palette, "available-sign");
  sign.scale.setScalar(SIGN_SCALE);
  g.add(sign);
  // The sign stands inside the lot, at its road side; the outline is centred on the lot.
  sign.position.set(0, 0, d / 2 - 6 - SIGN_SCALE);
  g.position.set(lot.center.x, 0, lot.center.z);
  return g;
}

/**
 * Cosmetic yard around every datacenter. The lot is far bigger than a garage or a warehouse (a lot holds the largest
 * campus at maximum upgrades), so the datacenter gets a *plot*: the ground it reserves for its upgrades plus a margin,
 * edged with a low hedge, with a car park in front and a driveway through the woodland to the road. Trees fill the rest
 * of the lot, never inside the reserved ground (`lotReservedRect`), so an upgrade never lands on a tree, and never on
 * the plot, the car park or the driveway. A hyperscale campus reserves nearly the whole lot, so its plot has no hedge.
 * Deterministic: `hash(seed, lot, i)`.
 */
export function buildYards(lots: readonly DistrictLot[], seed: number): Group {
  const g = groupOf("yards");
  const parts = [];
  const points: { x: number; z: number }[] = [];
  const y = CAMPUS_GROUND_Y;
  for (const lot of lots) {
    const reserved = lotReservedRect(lot.style, lot.origin);
    const key = hashString(lot.lotId);
    const inner = { minX: lot.rect.minX + YARD_EDGE, maxX: lot.rect.maxX - YARD_EDGE, minZ: lot.rect.minZ + YARD_EDGE, maxZ: lot.rect.maxZ - YARD_EDGE };
    const centreX = (lot.rect.minX + lot.rect.maxX) / 2; // where the road-side frontage (and so the driveway) is
    // Car park: in front of the campus (the road side) when the lot has room, else beside it, along the road-side edge.
    const park = { w: PARK_BAYS * PARK_BAY_W + 1, d: PARK_DEPTH };
    const frontRoom = inner.maxZ - reserved.maxZ - YARD_GAP;
    const sideRoom = (side: 1 | -1): number => (side === 1 ? inner.maxX - reserved.maxX : reserved.minX - inner.minX) - YARD_GAP;
    const side: 1 | -1 = sideRoom(1) >= sideRoom(-1) ? 1 : -1;
    let parking: WorldRect | null = null;
    let inFront = false;
    if (frontRoom >= park.d) {
      inFront = true;
      const cz = reserved.maxZ + YARD_GAP + park.d / 2;
      parking = { minX: centreX - park.w / 2, maxX: centreX + park.w / 2, minZ: cz - park.d / 2, maxZ: cz + park.d / 2 };
    } else if (sideRoom(side) >= park.w) {
      const cx = side === 1 ? inner.maxX - park.w / 2 - 2 : inner.minX + park.w / 2 + 2;
      const cz = inner.maxZ - park.d / 2 - 2;
      parking = { minX: cx - park.w / 2, maxX: cx + park.w / 2, minZ: cz - park.d / 2, maxZ: cz + park.d / 2 };
    }
    // The plot: reserved ground + margin (+ the car park), clamped to the lot.
    const plot = {
      minX: Math.max(inner.minX, reserved.minX - PLOT_MARGIN),
      maxX: Math.min(inner.maxX, reserved.maxX + PLOT_MARGIN),
      minZ: Math.max(inner.minZ, reserved.minZ - PLOT_MARGIN),
      maxZ: Math.min(inner.maxZ, (inFront && parking ? parking.maxZ : reserved.maxZ) + PLOT_MARGIN),
    };
    let driveX: number | null = null;
    if (parking) {
      const cx = (parking.minX + parking.maxX) / 2;
      const cz = (parking.minZ + parking.maxZ) / 2;
      parts.push(box(park.w, ASPHALT_H, park.d, "asphalt", { x: cx, y, z: cz }));
      const row = (park.d - PARK_AISLE) / 2;
      for (let i = 0; i <= PARK_BAYS; i += 1) {
        const x = cx - (PARK_BAYS * PARK_BAY_W) / 2 + i * PARK_BAY_W;
        parts.push(floorPlane(0.25, row, "roadMarking", { x, y: y + MARKING_Y, z: parking.minZ + row / 2 }));
        parts.push(floorPlane(0.25, row, "roadMarking", { x, y: y + MARKING_Y, z: parking.maxZ - row / 2 }));
      }
      // Driveway: from the car park to the road, ramping up the kerb at the lot edge.
      driveX = cx;
      const flatEnd = lot.rect.maxZ - DRIVE_RAMP;
      if (flatEnd > parking.maxZ) parts.push(box(DRIVE_W, ASPHALT_H, flatEnd - parking.maxZ, "asphalt", { x: cx, y, z: (parking.maxZ + flatEnd) / 2 }));
      const rise = -y; // the lot is sunk below the road: the ramp climbs from the lot ground to road level
      const run = DRIVE_RAMP + 0.5;
      parts.push(box(DRIVE_W, ASPHALT_H, Math.hypot(run, rise), "asphalt", { x: cx, y: y + rise / 2, z: flatEnd + run / 2, rx: -Math.atan2(rise, run) }));
    }
    // Hedge round the plot on the sides that do not run into the lot edge, with a gate gap at the driveway.
    const free = (a: number, b: number): boolean => Math.abs(a - b) > 1;
    const hedge = (w: number, d: number, x: number, z: number): void => void parts.push(box(w, HEDGE_H, d, "leafDark", { x, y, z }));
    if (free(plot.minZ, inner.minZ)) hedge(plot.maxX - plot.minX, HEDGE_W, (plot.minX + plot.maxX) / 2, plot.minZ);
    if (free(plot.minX, inner.minX)) hedge(HEDGE_W, plot.maxZ - plot.minZ, plot.minX, (plot.minZ + plot.maxZ) / 2);
    if (free(plot.maxX, inner.maxX)) hedge(HEDGE_W, plot.maxZ - plot.minZ, plot.maxX, (plot.minZ + plot.maxZ) / 2);
    if (free(plot.maxZ, inner.maxZ)) {
      const gate = driveX === null ? null : { minX: driveX - DRIVE_W / 2 - 1, maxX: driveX + DRIVE_W / 2 + 1 };
      const spans = gate ? [[plot.minX, gate.minX], [gate.maxX, plot.maxX]] : [[plot.minX, plot.maxX]];
      for (const [a, b] of spans as [number, number][]) if (b - a > 0.5) hedge(b - a, HEDGE_W, (a + b) / 2, plot.maxZ);
    }
    const clear = (x: number, z: number, r: WorldRect, pad: number): boolean => x < r.minX - pad || x > r.maxX + pad || z < r.minZ - pad || z > r.maxZ + pad;
    for (let x = inner.minX + YARD_TREE_STEP / 2, i = 0; x < inner.maxX; x += YARD_TREE_STEP) {
      for (let z = inner.minZ + YARD_TREE_STEP / 2; z < inner.maxZ; z += YARD_TREE_STEP, i += 1) {
        const px = x + (hash01(seed, key, i, 1) - 0.5) * YARD_TREE_STEP * 0.7;
        const pz = z + (hash01(seed, key, i, 2) - 0.5) * YARD_TREE_STEP * 0.7;
        if (hash01(seed, key, i, 3) < 0.25) continue;
        if (!clear(px, pz, reserved, YARD_GAP) || !clear(px, pz, plot, 1.5)) continue;
        if (parking && !clear(px, pz, parking, 3)) continue;
        if (driveX !== null && Math.abs(px - driveX) < DRIVE_W / 2 + 3 && pz > (parking?.maxZ ?? 0) - 3) continue;
        points.push({ x: px, z: pz });
      }
    }
  }
  if (parts.length) g.add(meshOf(mergeParts(parts), getMaterials().palette, "yard-parking"));
  if (points.length) {
    const forest = buildForest({ seed: seed + 29, points: shuffledBy(points, seed + 29), mix: [3, 2, 2] });
    forest.position.y = CAMPUS_GROUND_Y;
    forest.userData.thin = LOW_TIER_DENSITY;
    g.add(forest);
  }
  return g;
}

const YARD_EDGE = 5;
const YARD_GAP = 4;
const YARD_TREE_STEP = 14;
/** Ground kept clear around a datacenter's reserved (maximum-upgrade) area: its plot. */
const PLOT_MARGIN = 8;
const PARK_BAYS = 8;
const PARK_BAY_W = 2.6;
const PARK_DEPTH = 10;
const PARK_AISLE = 1;
const DRIVE_W = 6;
/** Length of the kerb ramp at the lot edge. */
const DRIVE_RAMP = 2.5;
const ASPHALT_H = 0.08;
/** Paint sits just above the asphalt's top face. */
const MARKING_Y = 0.1;
const HEDGE_H = 1;
const HEDGE_W = 1.2;
