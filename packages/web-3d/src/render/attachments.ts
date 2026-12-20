/**
 * Upgrade visuals (#118): a pure mapping from a plain params object (fed by canonical infrastructure / upgrade views —
 * NEVER raw `spec` reads) to visible attachments around a shell: cooling plant, solar field, generator yard, substation
 * and a fibre hut. The plan is computed by `planAttachments` (pure data); `buildUpgradeAttachments` turns it into meshes.
 */
import { Group } from "three";
import type { CoolingType, DatacenterNetworkType } from "@datacenter-tycoon/game-logic";
import { box, cylinder, groupOf, meshOf, mergeParts } from "./geo";
import { getMaterials } from "./materials";
import { buildCoolingPlant, coolingPlantLayout } from "./cooling";
import { buildGeneratorYard, buildSubstation, generatorYardLayout, substationLayout } from "./power";
import { buildSolarArray, solarLayout } from "./solar";
import { buildSignGeometry } from "./signText";
import type { Shell } from "./shells";

export interface UpgradeAttachmentParams {
  /** Effective cooling type (from the canonical infrastructure/upgrade view). */
  coolingType: CoolingType;
  /** Effective on-site generation capacity in kW. */
  onsiteGenerationKw: number;
  /** Effective grid import capacity in kW. */
  gridImportKw: number;
  /** Effective network type. */
  networkType: DatacenterNetworkType;
  /** Optional explicit solar capacity (kW). Defaults to half of on-site generation (a visual convention). */
  solarKw?: number;
  /** Optional multiplier for large campuses (cooling plant copies, solar field). */
  scale?: number;
}

export type AttachmentKind = "cooling" | "solar" | "generators" | "substation" | "fiberHut";

export interface AttachmentPlanItem {
  kind: AttachmentKind;
  x: number;
  z: number;
  /** Rotation about Y (radians). */
  ry: number;
  detail: Record<string, number | string>;
}

export interface AttachmentBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export const SOLAR_SHARE_OF_ONSITE = 0.5;
const GAP = 3;

/**
 * Where each attachment goes and how big it is, from params + shell bounds. Pure and total: any params (including 0 kW)
 * return a valid plan. Layout: cooling north, generators east, substation south-east, solar field west, fibre hut
 * south-west.
 */
export function planAttachments(params: UpgradeAttachmentParams, bounds: AttachmentBounds): AttachmentPlanItem[] {
  const items: AttachmentPlanItem[] = [];
  const scale = Math.max(1, Math.round(params.scale ?? 1));
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;

  const cool = coolingPlantLayout(params.coolingType, scale);
  items.push({ kind: "cooling", x: cx, z: bounds.minZ - GAP - cool.depth / 2, ry: 0, detail: { coolingType: params.coolingType, towers: cool.towers, dryCoolers: cool.dryCoolers, chillers: cool.chillers } });

  const gen = generatorYardLayout(params.onsiteGenerationKw);
  if (gen.count > 0) items.push({ kind: "generators", x: bounds.maxX + GAP + gen.width / 2, z: cz - gen.depth / 2, ry: 0, detail: { count: gen.count } });

  const sub = substationLayout(params.gridImportKw);
  items.push({ kind: "substation", x: bounds.maxX + GAP + sub.width / 2, z: bounds.maxZ + GAP * 0.5 + sub.depth / 2, ry: 0, detail: { transformers: sub.transformers } });

  const solarKw = params.solarKw ?? params.onsiteGenerationKw * SOLAR_SHARE_OF_ONSITE;
  const solar = solarLayout(solarKw);
  if (solar.count > 0) items.push({ kind: "solar", x: bounds.minX - GAP - solar.width / 2, z: cz, ry: 0, detail: { tables: solar.count } });

  if (params.networkType === "fiber") items.push({ kind: "fiberHut", x: bounds.minX - GAP - 2, z: bounds.maxZ + GAP, ry: 0, detail: { networkType: params.networkType } });
  return items;
}

/** Small fibre hut: brick cabin with a flat roof, a dish and a "FIBER" sign. 4 × 3 footprint. */
export function buildFiberHut(): Group {
  const m = getMaterials().palette;
  const geo = mergeParts([
    box(4, 2.6, 3, "brick"),
    box(4.3, 0.2, 3.3, "concreteDark", { y: 2.6 }),
    box(1, 1.9, 0.1, "metalDark", { x: 0.9, z: 1.52 }),
    cylinder(0.04, 0.04, 1.2, "metal", { x: -1.2, y: 2.8, z: -0.8 }),
    box(0.9, 0.06, 0.9, "white", { x: -1.2, y: 3.9, z: -0.8, rx: 0.5 }),
    box(1.6, 0.5, 0.08, "ledMemory", { x: -0.6, y: 1.6, z: 1.52 }),
    buildSignGeometry({ text: "FIBER", pixel: 0.05, board: "metalDark", ink: "ledStorage" }).translate(-0.6, 1.8, 1.55),
    box(0.1, 0.1, 6, "black", { x: -1.8, y: 0.05, z: 4.5 }),
  ]);
  const g = groupOf("fiber-hut", meshOf(geo, m, "fiber-hut"));
  return g;
}

export interface UpgradeAttachments {
  group: Group;
  plan: AttachmentPlanItem[];
  /** Child groups by kind (absent when the plan has none, e.g. no generators at 0 kW). */
  parts: Partial<Record<AttachmentKind, Group>>;
}

/** Build the attachments around a shell (or any bounds). Everything uses the shared palette material. */
export function buildUpgradeAttachments(params: UpgradeAttachmentParams, shellOrBounds: Pick<Shell, "bounds"> | AttachmentBounds): UpgradeAttachments {
  const bounds = "bounds" in shellOrBounds ? shellOrBounds.bounds : shellOrBounds;
  const plan = planAttachments(params, bounds);
  const group = groupOf("upgrade-attachments");
  const parts: UpgradeAttachments["parts"] = {};
  for (const item of plan) {
    let g: Group;
    switch (item.kind) {
      case "cooling":
        g = buildCoolingPlant(params.coolingType, Math.max(1, Math.round(params.scale ?? 1)));
        break;
      case "generators":
        g = buildGeneratorYard(params.onsiteGenerationKw);
        break;
      case "substation":
        g = buildSubstation(params.gridImportKw);
        break;
      case "solar":
        g = buildSolarArray(params.solarKw ?? params.onsiteGenerationKw * SOLAR_SHARE_OF_ONSITE);
        break;
      case "fiberHut":
        g = buildFiberHut();
        break;
    }
    g.position.set(item.x, 0, item.z);
    g.rotation.y = item.ry;
    g.name = `attachment-${item.kind}`;
    group.add(g);
    parts[item.kind] = g;
  }
  return { group, plan, parts };
}
