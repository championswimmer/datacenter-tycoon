/**
 * Support equipment along the hall walls (#113 / #135): cooling units (CRAC / CRAH / CDU by the EFFECTIVE cooling type),
 * PDUs and network racks (cat6 / cat8 / fibre by the EFFECTIVE network type, more of them per network upgrade level).
 *
 * `planHallEquipment` is pure and reads only `RenderDatacenter.infrastructure` / `.upgrades` (canonical resolvers via the
 * RenderModel), never `datacenter.spec.*`. The units stand against the north and west walls (the walls that face away
 * from the default camera), facing into the hall.
 */
import { Group, type BufferGeometry, type Mesh } from "three";
import type { CoolingType, DatacenterNetworkType } from "@datacenter-tycoon/game-logic";
import { buildHallCoolingUnit, buildNetworkRack, buildPdu, hallCoolingUnitKind } from "../../render/hallEquipment";
import { instancesFrom } from "../../render/geo";
import { getMaterials } from "../../render/materials";
import type { RenderDatacenter } from "../../model/types";
import { HALL_FLOOR_Y, hallDimensions } from "./hallLayout";

export type HallEquipmentKind = "cooling" | "pdu" | "network";

export interface HallEquipmentItem {
  kind: HallEquipmentKind;
  x: number;
  z: number;
  /** Yaw so the unit's front (+Z in the model) faces into the hall. */
  ry: number;
}

export interface HallEquipmentPlan {
  coolingType: CoolingType;
  networkType: DatacenterNetworkType;
  items: readonly HallEquipmentItem[];
}

type EquipmentSource = Pick<RenderDatacenter, "grid" | "infrastructure" | "upgrades">;

const COOLING_SPACING = 3.4;
const WALL_GAP = 0.08;

/** Cosmetic equipment counts: scale with the floor size and the network upgrade level. */
export function planHallEquipment(dc: EquipmentSource): HallEquipmentPlan {
  const { width, depth } = hallDimensions(dc);
  const items: HallEquipmentItem[] = [];

  // Cooling along the north wall, front facing +Z.
  const coolingCount = Math.max(1, Math.min(6, Math.floor((width - 2.4) / COOLING_SPACING)));
  for (let i = 0; i < coolingCount; i += 1) {
    items.push({ kind: "cooling", x: ((i + 0.5) / coolingCount - 0.5) * (width - 2.6), z: -depth / 2 + 0.45 + WALL_GAP, ry: 0 });
  }

  // PDUs and network racks along the west wall, front facing +X.
  const networkLevel = dc.upgrades.networkType?.level ?? 0;
  const networkCount = Math.min(3, 1 + networkLevel);
  const pduCount = Math.max(1, Math.min(6, Math.ceil(dc.grid.rows / 2)));
  const west: HallEquipmentKind[] = [];
  for (let i = 0; i < networkCount; i += 1) west.push("network");
  for (let i = 0; i < pduCount; i += 1) west.push("pdu");
  const span = Math.max(1, depth - 5.2);
  west.forEach((kind, i) => {
    const t = west.length === 1 ? 0.5 : i / (west.length - 1);
    items.push({ kind, x: -width / 2 + (kind === "network" ? 0.55 : 0.4) + WALL_GAP, z: (t - 0.5) * span, ry: Math.PI / 2 });
  });

  return { coolingType: dc.infrastructure.coolingType, networkType: dc.infrastructure.networkType, items };
}

/** Number of items of a kind in a plan. */
export function countEquipment(plan: HallEquipmentPlan, kind: HallEquipmentKind): number {
  return plan.items.filter((item) => item.kind === kind).length;
}

function firstMeshGeometry(group: Group): BufferGeometry {
  let geometry: BufferGeometry | undefined;
  group.traverse((o) => {
    const mesh = o as Mesh;
    if (!geometry && mesh.isMesh) geometry = mesh.geometry;
  });
  if (!geometry) throw new Error("hall equipment builder returned no mesh");
  return geometry;
}

/** Builds the equipment as three instanced meshes (cooling, PDU, network): at most 3 draw calls. */
export function buildHallEquipment(plan: HallEquipmentPlan): Group {
  const root = new Group();
  root.name = "hall-equipment";
  root.userData = { coolingKind: hallCoolingUnitKind(plan.coolingType), networkType: plan.networkType };
  const material = getMaterials().palette;
  const builders: Record<HallEquipmentKind, () => Group> = {
    cooling: () => buildHallCoolingUnit(plan.coolingType),
    pdu: () => buildPdu(),
    network: () => buildNetworkRack(plan.networkType),
  };
  for (const kind of ["cooling", "pdu", "network"] as const) {
    const placements = plan.items.filter((item) => item.kind === kind).map((item) => ({ x: item.x, y: HALL_FLOOR_Y, z: item.z, ry: item.ry }));
    if (placements.length === 0) continue;
    const template = builders[kind]();
    const geometry = firstMeshGeometry(template);
    root.add(instancesFrom(geometry, material, placements, `equipment-${kind}`));
  }
  return root;
}
