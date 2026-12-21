/**
 * Visual-test gallery (#158 prep): lays out every procedural builder in labelled rows so a Playwright/visual test or a
 * dev page can screenshot them all at once. Pure: no renderer, no app wiring.
 */
import { Box3, Color, Group, Mesh, Matrix4, Object3D, Vector3 } from "three";
import { DATACENTER_CATALOG } from "@datacenter-tycoon/game-logic";
import { buildTextGeometry } from "./signText";
import { getMaterials } from "./materials";
import { groupOf, meshOf } from "./geo";
import { RACK_HEIGHT_CLASSES, RACK_WIDTH_BY_CLASS, rackHeightWorld } from "./rackFormFactor";
import { createRackInstancedMesh, rackLedColor, setRackInstance } from "./rack";
import { buildSolarArray } from "./solar";
import { buildCoolingPlant } from "./cooling";
import { buildGeneratorYard, buildSubstation } from "./power";
import { buildPowerLine } from "./powerLines";
import { assembleRoadGrid, buildFence, buildParkingLot, getRoadTileGeometry, type RoadTileKind } from "./roads";
import { buildCoolantSample } from "./coolantPipes";
import { buildHallCoolingUnit, buildNetworkRack, buildPdu, buildRaisedFloor } from "./hallEquipment";
import { buildShell, type ShellStyle } from "./shells";
import { buildUpgradeAttachments } from "./attachments";
import { TREE_VARIANTS, getTreeGeometry } from "./trees";
import { CITY_BUILDING_KINDS, buildCityBuilding } from "./cityBuildings";
import { VEHICLE_KINDS, createRoadSpline, createVehicleFleet, getVehicleGeometry, planFleet } from "./vehicles";
import { createWorkerCrowd, planWorkers } from "./workers";
import { instancesFrom } from "./geo";
import { INFRASTRUCTURE_LOT_KINDS, INFRASTRUCTURE_LOT_LABELS, buildInfrastructureLot } from "./infrastructureLots";

export interface GalleryItem {
  name: string;
  section: string;
  object: Object3D;
  position: Vector3;
}

export interface Gallery {
  group: Group;
  items: GalleryItem[];
  sections: string[];
}

export interface GalleryOptions {
  /** Include the big building shells (default true). */
  includeShells?: boolean;
  /** Maximum row width before wrapping to the next row (metres). */
  rowWidth?: number;
}

const LABEL_PIXEL = 0.09;

function label(text: string): Mesh {
  // labels use the unlit palette material so they stay readable in every light
  const geo = buildTextGeometry(text, LABEL_PIXEL, "black");
  geo.rotateX(-Math.PI / 2);
  return meshOf(geo, getMaterials().emissive, `label-${text}`);
}

function footprintOf(obj: Object3D): Box3 {
  obj.updateMatrixWorld(true);
  const b = new Box3().setFromObject(obj, true);
  return b.isEmpty() ? new Box3(new Vector3(-1, 0, -1), new Vector3(1, 0, 1)) : b;
}

/** Build the gallery. Deterministic. */
export function buildGallery({ includeShells = true, rowWidth = 90 }: GalleryOptions = {}): Gallery {
  const group = groupOf("gallery");
  const items: GalleryItem[] = [];
  const sections: string[] = [];
  let cursorX = 0;
  let rowZ = 0;
  let rowDepth = 0;
  let currentSection = "";

  const startSection = (name: string): void => {
    currentSection = name;
    sections.push(name);
    rowZ += rowDepth + 10;
    cursorX = 0;
    rowDepth = 0;
    const l = label(name.toUpperCase());
    l.position.set(0, 0.05, rowZ - 4);
    // left-align the heading
    l.geometry.computeBoundingBox();
    l.position.x = -l.geometry.boundingBox!.min.x;
    group.add(l);
  };

  const place = (name: string, object: Object3D): void => {
    const fp = footprintOf(object);
    const size = fp.getSize(new Vector3());
    const cap = label(name);
    cap.geometry.computeBoundingBox();
    const labelW = cap.geometry.boundingBox!.max.x - cap.geometry.boundingBox!.min.x;
    const slotW = Math.max(size.x, labelW);
    if (cursorX > 0 && cursorX + slotW > rowWidth) {
      rowZ += rowDepth + 6;
      cursorX = 0;
      rowDepth = 0;
    }
    // align the object's min corner to the cursor on the XZ plane, ground stays at its own y
    object.position.set(cursorX + (slotW - size.x) / 2 - fp.min.x, 0, rowZ - fp.min.z);
    cap.position.set(cursorX + slotW / 2, 0.05, rowZ + size.z + 1.2);
    group.add(object, cap);
    items.push({ name, section: currentSection, object, position: object.position.clone() });
    cursorX += slotW + 4;
    rowDepth = Math.max(rowDepth, size.z + 3);
  };

  // --- racks: every height class × kind (one InstancedMesh per height class, as SceneSync will use them)
  startSection("racks");
  const kinds = ["compute", "memory", "storage", "gpu"] as const;
  for (const u of RACK_HEIGHT_CLASSES) {
    const mesh = createRackInstancedMesh(u, kinds.length + 2);
    mesh.count = kinds.length + 2;
    const pitch = RACK_WIDTH_BY_CLASS.standard + 0.5;
    kinds.forEach((k, i) => {
      mesh.setMatrixAt(i, new Matrix4().makeTranslation(i * pitch, 0, 0));
      setRackInstance(mesh, i, { led: rackLedColor(k, 2), phase: i * 0.21 });
    });
    mesh.setMatrixAt(4, new Matrix4().makeTranslation(4 * pitch, 0, 0));
    setRackInstance(mesh, 4, { led: rackLedColor("compute", 2), repairing: true });
    mesh.setMatrixAt(5, new Matrix4().makeTranslation(5 * pitch, 0, 0));
    setRackInstance(mesh, 5, { led: rackLedColor("storage", 2), overlayColor: new Color("#ff7a00"), overlayMix: 0.6 });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
    const holder = groupOf(`racks-${u}U`, mesh);
    place(`${u}U (${rackHeightWorld(u).toFixed(1)}m)`, holder);
  }

  // --- infrastructure props
  startSection("infrastructure");
  place("solar 80kW", buildSolarArray(80));
  place("solar 400kW", buildSolarArray(400));
  for (const c of ["air", "hybrid", "liquid"] as const) place(`cooling ${c}`, buildCoolingPlant(c));
  place("generators 160kW", buildGeneratorYard(160));
  place("substation 2500kW", buildSubstation(2500));
  for (const kind of INFRASTRUCTURE_LOT_KINDS) {
    const prop = buildInfrastructureLot(kind, { width: 24, depth: 24, seed: 1 });
    place(`lot ${INFRASTRUCTURE_LOT_LABELS[kind].toLowerCase()}`, groupOf(`lot-${kind}`, meshOf(prop.geometry, getMaterials().palette, `lot-${kind}`)));
  }
  place(
    "power line",
    buildPowerLine({ path: [{ x: 0, z: 0 }, { x: 50, z: 0 }, { x: 50, z: 30 }], poleSpacing: 16 }),
  );

  // --- roads
  startSection("roads");
  for (const k of ["straight", "corner", "t", "cross", "end"] as RoadTileKind[]) {
    place(`road ${k}`, groupOf(`road-${k}`, instancesFrom(getRoadTileGeometry(k), getMaterials().palette, [{ x: 0, z: 0 }])));
  }
  place(
    "road grid",
    assembleRoadGrid([
      [false, true, false, false],
      [true, true, true, true],
      [false, true, false, true],
      [false, true, true, true],
    ]),
  );
  place("parking", buildParkingLot(5));
  place("fence", buildFence(12));

  // --- hall equipment
  startSection("hall equipment");
  for (const c of ["air", "hybrid", "liquid"] as const) place(`hall cooling ${c}`, buildHallCoolingUnit(c));
  place("pdu", buildPdu());
  for (const n of ["cat6", "cat8", "fiber"] as const) place(`network ${n}`, buildNetworkRack(n));
  place("raised floor", buildRaisedFloor({ width: 6, depth: 4.2 }));
  place("coolant pipes", buildCoolantSample(4));

  // --- nature, city, people, vehicles
  startSection("world");
  for (const v of TREE_VARIANTS) place(`tree ${v}`, groupOf(`tree-${v}`, instancesFrom(getTreeGeometry(v), getMaterials().palette, [{ x: 0, z: 0 }])));
  CITY_BUILDING_KINDS.forEach((k, i) => {
    place(`building ${k}`, groupOf(`building-${k}`, instancesFrom(
      // distinct variants so all colours are visible
      buildCityBuilding(k, { variant: i + 1 }),
      getMaterials().palette,
      [{ x: 0, z: 0 }],
    )));
  });
  for (const kind of VEHICLE_KINDS) place(kind.id, groupOf(kind.id, instancesFrom(getVehicleGeometry(kind), getMaterials().palette, [{ x: 0, z: 0 }])));
  const crowd = createWorkerCrowd(
    planWorkers(1, 12, 6, 6).map((w, i) => ({ ...w, x: (i % 4) * 1.5, z: Math.floor(i / 4) * 1.5, patrolX: 0, patrolZ: i % 2 ? 1.5 : 0, variant: i % 3 === 0 ? ("vest" as const) : ("shirt" as const) })),
  );
  place("workers", crowd.group);
  const fleet = createVehicleFleet([createRoadSpline([{ x: 0, z: 0 }, { x: 30, z: 0 }, { x: 30, z: 20 }, { x: 0, z: 20 }])], planFleet(2, 8, 1));
  place("vehicle fleet", fleet.group);

  // --- shells (+ attachments around the biggest)
  if (includeShells) {
    startSection("buildings");
    for (const style of ["garage", "warehouse", "hyperscale"] as ShellStyle[]) {
      const spec = DATACENTER_CATALOG[style]!;
      const shell = buildShell({ style, rows: spec.rows, positionsPerRow: spec.positionsPerRow });
      const holder = groupOf(`shell-${style}`, shell.group);
      if (style !== "hyperscale") {
        const att = buildUpgradeAttachments(
          { coolingType: style === "garage" ? "air" : "hybrid", onsiteGenerationKw: style === "garage" ? 25 : 160, gridImportKw: style === "garage" ? 60 : 800, networkType: style === "garage" ? "cat6" : "cat8" },
          shell,
        );
        holder.add(att.group);
      }
      place(style, holder);
    }
  }

  return { group, items, sections };
}

