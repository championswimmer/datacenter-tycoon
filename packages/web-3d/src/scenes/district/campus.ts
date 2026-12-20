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
import type { AvailableLot, DistrictLot, FreeSlot } from "./districtLayout";
import { attachmentParamsFor, campusExtents } from "./lotModel";
import { CAMPUS_GROUND_Y } from "./terrain";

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

/** Meadow + survey stakes on unused campus slots. */
export function buildFreeSlots(slots: readonly FreeSlot[], seed = 0): Group {
  const g = groupOf("free-slots");
  const parts = [];
  for (const s of slots) {
    const w = s.rect.maxX - s.rect.minX - 4;
    const d = s.rect.maxZ - s.rect.minZ - 4;
    const cx = (s.rect.minX + s.rect.maxX) / 2;
    const cz = (s.rect.minZ + s.rect.maxZ) / 2;
    parts.push(floorPlane(w, d, "grassLight", { x: cx, y: CAMPUS_GROUND_Y + 0.03, z: cz }));
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      parts.push(box(0.3, 1.2, 0.3, "woodLight", { x: cx + (sx * w) / 2, y: CAMPUS_GROUND_Y, z: cz + (sz * d) / 2 }));
    }
    for (const sz of [-1, 1]) parts.push(box(w, 0.08, 0.15, "dirt", { x: cx, y: CAMPUS_GROUND_Y + 0.03, z: cz + (sz * d) / 2 }));
    for (const sx of [-1, 1]) parts.push(box(0.15, 0.08, d, "dirt", { x: cx + (sx * w) / 2, y: CAMPUS_GROUND_Y + 0.03, z: cz }));
  }
  if (parts.length) g.add(meshOf(mergeParts(parts), getMaterials().palette, "free-slot-meadows"));
  // Unclaimed land is woodland, cleared when a datacenter takes the slot.
  const points: { x: number; z: number }[] = [];
  for (const s of slots) {
    const w = s.rect.maxX - s.rect.minX - 8;
    const d = s.rect.maxZ - s.rect.minZ - 8;
    const count = Math.round((w * d) / 90);
    for (let i = 0; i < count; i += 1) {
      points.push({
        x: (s.rect.minX + s.rect.maxX) / 2 + (hash01(seed, s.slotIndex, i, 1) - 0.5) * w,
        z: (s.rect.minZ + s.rect.maxZ) / 2 + (hash01(seed, s.slotIndex, i, 2) - 0.5) * d,
      });
    }
  }
  if (points.length) {
    const forest = buildForest({ seed: seed + 17, points, mix: [2, 3, 1] });
    forest.position.y = CAMPUS_GROUND_Y;
    g.add(forest);
  }
  return g;
}

/** Marker for the next datacenter: a glowing outline, a signpost reading "BUILD HERE" and a floating arrow. */
export function buildAvailableMarker(lot: AvailableLot): Group {
  const g = groupOf("available-lot");
  const w = lot.rect.maxX - lot.rect.minX - 6;
  const d = lot.rect.maxZ - lot.rect.minZ - 6;
  const outline = [];
  for (const sz of [-1, 1]) outline.push(box(w, 0.1, 0.5, "sun", { y: CAMPUS_GROUND_Y + 0.05, z: (sz * d) / 2 }));
  for (const sx of [-1, 1]) outline.push(box(0.5, 0.1, d, "sun", { x: (sx * w) / 2, y: CAMPUS_GROUND_Y + 0.05 }));
  g.add(meshOf(mergeParts(outline), getMaterials().emissive, "available-outline"));

  const post = [
    cylinder(0.18, 0.18, 4.2, "woodDark", { x: -2.6, y: CAMPUS_GROUND_Y }, 6),
    cylinder(0.18, 0.18, 4.2, "woodDark", { x: 2.6, y: CAMPUS_GROUND_Y }, 6),
    buildSignGeometry({ text: "BUILD HERE", pixel: 0.2, board: "ok", ink: "white" }).translate(0, 2.6, 0.2),
    // arrow pointing down at the plot
    box(0.7, 2.2, 0.7, "sun", { y: 7.2, z: 1 }),
  ];
  g.add(meshOf(mergeParts(post), getMaterials().palette, "available-sign"));
  g.position.set(lot.center.x, 0, lot.center.z + d / 2 - 4);
  // outline is centred on the lot, not on the sign
  g.children[0]!.position.set(0, 0, -(d / 2 - 4));
  return g;
}

/** Grass apron and asphalt service strips for lots that overflow south of the district grid. */
export function buildOverflowGround(roads: readonly WorldRect[], extent: WorldRect, gridMaxZ: number): Group {
  const g = groupOf("overflow-ground");
  if (roads.length === 0) return g;
  const parts = [
    floorPlane(extent.maxX - extent.minX, extent.maxZ - gridMaxZ, "grass", {
      x: (extent.minX + extent.maxX) / 2,
      y: CAMPUS_GROUND_Y + 0.01,
      z: (extent.maxZ + gridMaxZ) / 2,
    }),
  ];
  for (const r of roads) {
    parts.push(box(r.maxX - r.minX, 0.1, r.maxZ - r.minZ, "asphalt", { x: (r.minX + r.maxX) / 2, y: CAMPUS_GROUND_Y, z: (r.minZ + r.maxZ) / 2 }));
    parts.push(floorPlane(r.maxX - r.minX - 4, 0.3, "roadMarkingYellow", { x: (r.minX + r.maxX) / 2, y: CAMPUS_GROUND_Y + 0.11, z: (r.minZ + r.maxZ) / 2 }));
  }
  g.add(meshOf(mergeParts(parts), getMaterials().palette, "overflow-ground"));
  return g;
}
