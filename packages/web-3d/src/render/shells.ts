/**
 * Datacenter building shells per tier (#114 #115 #116 #117). Assembled from the wall / roof / corner modules in
 * `shellModules.ts`. Every shell:
 *
 * - takes the grid dimensions (`rows × positionsPerRow`) and sizes its interior floor to fit them (`hallInterior`);
 * - exposes the roof as its own child group (`roof`) so the cutaway can fade it;
 * - splits walls per side (`walls.north|east|south|west`, each with `userData.side`) so camera-facing walls can be clipped.
 *
 * Orientation: +Z = south = the front (camera-facing, door side for garage); X runs along a row; Z across rows. The
 * interior is centred on the origin so `slotCenter()` positions land on the floor.
 */
import { Box3, Group, Vector3, type BufferGeometry, type Mesh } from "three";
import { bakeGroup, box, cylinder, floorPlane, groupOf, instancesFrom, mergeParts, meshOf } from "./geo";
import { getMaterials } from "./materials";
import { WALL_THICKNESS, hallInterior } from "./dimensions";
import { buildSignGeometry } from "./signText";
import {
  buildCornerPost,
  buildFlatRoofGeometry,
  buildGableRoofGeometry,
  buildRooftopUnit,
  buildWallGeometries,
  type WallOpening,
  type WallOptions,
} from "./shellModules";
import { buildFence, buildParkingLot } from "./roads";
import { buildSolarArray } from "./solar";
import type { SwatchName } from "./palette";

export type ShellStyle = "garage" | "warehouse" | "hyperscale";
export type ShellSide = "north" | "east" | "south" | "west";
export const SHELL_SIDES: readonly ShellSide[] = ["north", "east", "south", "west"];

/** Map a datacenter spec id (`garage` / `warehouse` / `hyperscale`) to a style; unknown ids pick by grid size. */
export function shellStyleForSpec(specId: string, rows = 0, positionsPerRow = 0): ShellStyle {
  if (specId === "garage" || specId === "warehouse" || specId === "hyperscale") return specId;
  const slots = rows * positionsPerRow;
  return slots <= 12 ? "garage" : slots <= 80 ? "warehouse" : "hyperscale";
}

export interface ShellOptions {
  style: ShellStyle;
  rows: number;
  positionsPerRow: number;
}

export interface Shell {
  style: ShellStyle;
  group: Group;
  /** Main-hall roof only (cutaway target). Extra campus buildings keep their own roofs inside `extras`. */
  roof: Group;
  walls: Record<ShellSide, Group>;
  /** Always-visible structure: floor slab, corner posts. */
  frame: Group;
  /** The floor slab mesh (in `frame`); the hall swaps its geometry for a cut one over the coolant trenches. */
  floor: Mesh;
  floorSwatch: SwatchName;
  /** Yard, wings, office block, props. `null` for garage/warehouse without extras. */
  extras: Group | null;
  interior: { width: number; depth: number };
  /** Outer size of the main hall including walls. */
  footprint: { width: number; depth: number };
  wallHeight: number;
  doorSide: ShellSide;
  /** Axis-aligned XZ bounds of everything in the shell (used to place upgrade attachments). */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

/** Rectangle on the floor plan (world space) cut out of the slab. */
export interface SlabCut {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/**
 * Floor slab of a hall (`width × depth`, centred, 0.2 m thick, top at y = 0), optionally with rectangular `cuts` through it
 * (the open trenches of the coolant plumbing). Without cuts it is one box; with cuts it is a few boxes per z-band.
 */
export function buildFloorSlabGeometry(width: number, depth: number, swatch: SwatchName, cuts: readonly SlabCut[] = []): BufferGeometry {
  const xMin = -width / 2;
  const xMax = width / 2;
  const zMin = -depth / 2;
  const zMax = depth / 2;
  const clipped = cuts
    .map((c) => ({ x0: Math.max(xMin, c.x0), x1: Math.min(xMax, c.x1), z0: Math.max(zMin, c.z0), z1: Math.min(zMax, c.z1) }))
    .filter((c) => c.x1 - c.x0 > 1e-6 && c.z1 - c.z0 > 1e-6);
  const zs = [...new Set([zMin, zMax, ...clipped.flatMap((c) => [c.z0, c.z1])].map((z) => Math.round(z * 1e6) / 1e6))].sort((a, b) => a - b);
  const parts: BufferGeometry[] = [];
  for (let i = 0; i + 1 < zs.length; i += 1) {
    const za = zs[i]!;
    const zb = zs[i + 1]!;
    if (zb - za < 1e-6) continue;
    const mid = (za + zb) / 2;
    const holes = clipped.filter((c) => c.z0 <= mid && c.z1 >= mid).sort((a, b) => a.x0 - b.x0);
    let cursor = xMin;
    const solid: Array<[number, number]> = [];
    for (const hole of holes) {
      if (hole.x0 > cursor) solid.push([cursor, hole.x0]);
      cursor = Math.max(cursor, hole.x1);
    }
    if (cursor < xMax) solid.push([cursor, xMax]);
    for (const [xa, xb] of solid) parts.push(box(xb - xa, 0.2, zb - za, swatch, { x: (xa + xb) / 2, y: -0.2, z: mid }));
  }
  return mergeParts(parts);
}

interface HallConfig {
  interior: { width: number; depth: number };
  height: number;
  wall: Pick<WallOptions, "swatch" | "baseSwatch" | "baseHeight" | "plankSwatch" | "plankHeight">;
  cornerSwatch: SwatchName;
  floorSwatch: SwatchName;
  openings: (side: ShellSide, length: number) => WallOpening[];
  roof: () => Group;
  /** Extra meshes parented to a wall (doors, signs, docks). */
  wallExtras?: (side: ShellSide, length: number) => BufferGeometry[];
  doorSide: ShellSide;
}

const T = WALL_THICKNESS;

function glazingOpenings(length: number, y0: number, y1: number, skipAt: number[] = []): WallOpening[] {
  const n = Math.max(1, Math.floor((length - 0.6) / 2.4));
  const pitch = (length - 0.6) / n;
  const out: WallOpening[] = [];
  for (let i = 0; i < n; i += 1) {
    const x = -length / 2 + 0.3 + pitch * (i + 0.5);
    if (skipAt.some((s) => Math.abs(s - x) < pitch / 2)) continue;
    out.push({ x, width: pitch - 0.3, y0, y1, glass: true });
  }
  return out;
}

function buildHall(cfg: HallConfig, name: string): Omit<Shell, "style" | "extras" | "bounds" | "footprint" | "interior"> & { interior: { width: number; depth: number } } {
  const { width: W, depth: D } = cfg.interior;
  const m = getMaterials();
  const group = groupOf(name);
  const frame = groupOf("frame");
  const walls = {} as Record<ShellSide, Group>;
  const placement: Record<ShellSide, { x: number; z: number; ry: number; length: number }> = {
    south: { x: 0, z: D / 2 + T / 2, ry: 0, length: W + 2 * T },
    north: { x: 0, z: -(D / 2 + T / 2), ry: Math.PI, length: W + 2 * T },
    east: { x: W / 2 + T / 2, z: 0, ry: Math.PI / 2, length: D },
    west: { x: -(W / 2 + T / 2), z: 0, ry: -Math.PI / 2, length: D },
  };
  for (const side of SHELL_SIDES) {
    const p = placement[side];
    const { solid, glass } = buildWallGeometries({ ...cfg.wall, length: p.length, height: cfg.height, openings: cfg.openings(side, p.length) });
    const extra = cfg.wallExtras?.(side, p.length) ?? [];
    const g = groupOf(`wall-${side}`, meshOf(mergeParts([solid, ...extra]), m.palette, "wall-solid"));
    if (glass) g.add(meshOf(glass, m.glass, "wall-glass"));
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.ry;
    g.userData = { side, outward: new Vector3(Math.sin(p.ry), 0, Math.cos(p.ry)).toArray() };
    walls[side] = g;
    group.add(g);
  }
  // floor slab + corner posts
  const floor = meshOf(buildFloorSlabGeometry(W + 2 * T, D + 2 * T, cfg.floorSwatch), m.palette, "floor");
  frame.add(floor);
  const posts: BufferGeometry[] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) posts.push(buildCornerPost(cfg.height, cfg.cornerSwatch).translate(sx * (W / 2 + T / 2), 0, sz * (D / 2 + T / 2)));
  frame.add(meshOf(mergeParts(posts), m.palette, "corner-posts"));
  group.add(frame);
  const roof = cfg.roof();
  roof.name = "roof";
  roof.position.y = cfg.height;
  group.add(roof);
  return { group, roof, walls, frame, floor, floorSwatch: cfg.floorSwatch, interior: cfg.interior, wallHeight: cfg.height, doorSide: cfg.doorSide };
}

const FLAT_BOUNDS = (w: number, d: number): Shell["bounds"] => ({ minX: -w / 2, maxX: w / 2, minZ: -d / 2, maxZ: d / 2 });

/** Garage: wooden planks, open roll-up door on the south side, gable roof, "GARAGE" sign, crates and barrel (#115). */
function buildGarage(rows: number, positionsPerRow: number): Shell {
  const interior = hallInterior(rows, positionsPerRow);
  const { width: W, depth: D } = interior;
  const doorW = Math.min(4.2, W - 1.6);
  const hall = buildHall(
    {
      interior,
      height: 3.8,
      wall: { swatch: "wood", plankSwatch: "woodDark", plankHeight: 0.4 },
      cornerSwatch: "woodDark",
      floorSwatch: "concrete",
      doorSide: "south",
      openings: (side, length) => {
        if (side === "south") return [{ x: 0, width: doorW, y0: 0, y1: 2.7, glass: false }];
        const wx = Math.max(1, Math.floor(length / 4));
        return Array.from({ length: wx }, (_, i) => ({ x: -length / 2 + (length * (i + 0.5)) / wx, width: 1.3, y0: 1.2, y1: 2.3, glass: true }));
      },
      wallExtras: (side) =>
        side === "south"
          ? [
              // rolled-up door drum above the opening + sign
              cylinder(0.14, 0.14, doorW - 0.1, "metal", { y: 2.55, z: -0.02, rz: Math.PI / 2, x: (doorW - 0.1) / 2 }, 8),
              buildSignGeometry({ text: "GARAGE", pixel: 0.07, board: "woodLight", ink: "woodDark" }).translate(0, 2.95, T / 2 + 0.06),
            ]
          : [],
      roof: () => groupOf("roof", meshOf(buildGableRoofGeometry(W + 1.4, D + 1.4, 1.9, "roofGrey"), getMaterials().palette, "roof-gable")),
    },
    "garage",
  );
  // yard props: dirt apron, crates, barrel
  const yard = groupOf("yard");
  const props = [
    floorPlane(W + 5, 6, "dirt", { y: 0.01, z: D / 2 + 3.4 }),
    box(0.9, 0.7, 0.9, "wood", { x: W / 2 + 0.9, z: D / 2 + 0.9 }),
    box(0.7, 0.55, 0.7, "woodLight", { x: W / 2 + 1.1, y: 0.7, z: D / 2 + 0.85 }),
    cylinder(0.32, 0.32, 0.9, "orange", { x: -W / 2 - 0.8, z: D / 2 + 1.1 }, 8),
    box(1.6, 0.18, 1.1, "woodLight", { x: -doorW / 2 - 1.2, z: D / 2 + 2.2 }),
  ];
  yard.add(meshOf(mergeParts(props), getMaterials().palette, "yard-props"));
  hall.group.add(yard);
  return {
    style: "garage",
    ...hall,
    extras: yard,
    footprint: { width: W + 2 * T, depth: D + 2 * T },
    bounds: { ...FLAT_BOUNDS(W + 2 * T + 5, D + 2 * T + 6), maxZ: D / 2 + 6.4 },
  };
}

function flatRoofGroup(W: number, D: number, units: number, name = "roof"): Group {
  const m = getMaterials().palette;
  const g = groupOf(name, meshOf(buildFlatRoofGeometry({ width: W + 2 * T, depth: D + 2 * T }), m, "roof-slab"));
  if (units > 0) {
    const geo = buildRooftopUnit();
    g.add(
      instancesFrom(
        geo,
        m,
        Array.from({ length: units }, (_, i) => ({ x: -W / 2 + ((i + 1) * W) / (units + 1), y: 0.3, z: -D / 4 })),
        "rooftop-units",
      ),
    );
  }
  return g;
}

/** Warehouse: concrete plinth + glass curtain walls, two roller-door loading bays on the east side with a dock (#116). */
function buildWarehouse(rows: number, positionsPerRow: number): Shell {
  const interior = hallInterior(rows, positionsPerRow);
  const { width: W, depth: D } = interior;
  const bayX = D > 9 ? [-D / 5, D / 5] : [0];
  const hall = buildHall(
    {
      interior,
      height: 4.4,
      wall: { swatch: "concreteLight", baseSwatch: "concrete", baseHeight: 1 },
      cornerSwatch: "concreteDark",
      floorSwatch: "concreteLight",
      doorSide: "east",
      openings: (side, length) => {
        if (side === "east") return bayX.map((x) => ({ x, width: 3, y0: 0, y1: 3.3, glass: false }));
        return glazingOpenings(length, 1, 3.8);
      },
      wallExtras: (side) =>
        side === "east"
          ? bayX.flatMap((x) => [
              // closed roller door slab (slightly inset) with ribs
              box(2.9, 3.2, 0.1, "metalLight", { x, z: -0.04 }),
              ...[0.6, 1.2, 1.8, 2.4, 3.0].map((y) => box(2.9, 0.05, 0.14, "metal", { x, y, z: -0.02 })),
              box(3.4, 0.5, 0.35, "warning", { x, y: 3.4, z: 0.1 }),
            ])
          : [],
      roof: () => flatRoofGroup(W, D, 2),
    },
    "warehouse",
  );
  // loading dock outside the east wall
  const m = getMaterials().palette;
  const dock = groupOf("loading-bay");
  const dockParts: BufferGeometry[] = [box(1.8, 1.1, D - 1.6, "concreteDark", { x: W / 2 + T + 0.9 }), box(0.2, 0.5, D - 1.6, "black", { x: W / 2 + T + 1.85, y: 0.3 })];
  for (const x of bayX) dockParts.push(box(0.3, 0.3, 0.8, "black", { x: W / 2 + T + 0.2, y: 0.9, z: x }));
  dockParts.push(floorPlane(6, D - 1, "asphalt", { x: W / 2 + T + 5.2, y: 0.02 }));
  dock.add(meshOf(mergeParts(dockParts), m, "dock"));
  hall.group.add(dock);
  return {
    style: "warehouse",
    ...hall,
    extras: dock,
    footprint: { width: W + 2 * T, depth: D + 2 * T },
    bounds: { minX: -W / 2 - T, maxX: W / 2 + T + 8.2, minZ: -D / 2 - T, maxZ: D / 2 + T },
  };
}

/** Office block with a "CLOUD FACILITY" sign and a solar roof. Centred on the origin of the returned group. */
function buildOfficeBlock(): Group {
  const w = 10;
  const d = 8;
  const floors = 3;
  const floorH = 3.4;
  const H = floors * floorH;
  const m = getMaterials();
  const g = groupOf("office-block");
  const wallsGeo: BufferGeometry[] = [];
  const glassGeo: BufferGeometry[] = [];
  for (const side of SHELL_SIDES) {
    const length = side === "north" || side === "south" ? w : d;
    const openings: WallOpening[] = [];
    for (let f = 0; f < floors; f += 1) {
      const xs = [-length / 3, 0, length / 3];
      for (const x of xs) {
        if (side === "south" && f === 0 && x === 0) openings.push({ x, width: 2.2, y0: 0, y1: 2.6, glass: false });
        else openings.push({ x, width: length / 3 - 0.5, y0: f * floorH + 0.9, y1: f * floorH + 2.7, glass: true });
      }
    }
    const { solid, glass } = buildWallGeometries({ length, height: H, swatch: "plasterWhite", baseSwatch: "concrete", baseHeight: 0.6, openings });
    const rot = { south: 0, north: Math.PI, east: Math.PI / 2, west: -Math.PI / 2 }[side];
    const pos = { south: [0, d / 2], north: [0, -d / 2], east: [w / 2, 0], west: [-w / 2, 0] }[side];
    solid.rotateY(rot).translate(pos[0]!, 0, pos[1]!);
    wallsGeo.push(solid);
    if (glass) glassGeo.push(glass.rotateY(rot).translate(pos[0]!, 0, pos[1]!));
  }
  const sign = buildSignGeometry({ text: "CLOUD FACILITY", pixel: 0.1, board: "skyDeep", ink: "signText" }).translate(0, 3.05, d / 2 + T / 2 + 0.06);
  g.add(meshOf(mergeParts([...wallsGeo, sign, buildFlatRoofGeometry({ width: w, depth: d, parapetHeight: 0.4 }).translate(0, H, 0)]), m.palette, "office-solid"));
  if (glassGeo.length) g.add(meshOf(mergeParts(glassGeo), m.glass, "office-glass"));
  const solar = buildSolarArray(32);
  solar.position.set(0, H + 0.3, 0);
  solar.scale.setScalar(0.8);
  g.add(solar);
  g.userData = { width: w, depth: d, height: H };
  return g;
}

/** Hyperscale campus: main hall (fits the grid), two further halls, an office block, a fenced yard with parking (#117). */
function buildHyperscale(rows: number, positionsPerRow: number): Shell {
  const interior = hallInterior(rows, positionsPerRow);
  const { width: W, depth: D } = interior;
  const m = getMaterials();
  const hall = buildHall(
    {
      interior,
      height: 5.2,
      wall: { swatch: "concreteLight", baseSwatch: "concrete", baseHeight: 1.1 },
      cornerSwatch: "concreteDark",
      floorSwatch: "concreteLight",
      doorSide: "south",
      openings: (side, length) => (side === "south" ? [...glazingOpenings(length, 1.1, 4.6, [0]), { x: 0, width: 3.2, y0: 0, y1: 3.2, glass: false }] : glazingOpenings(length, 1.1, 4.6)),
      roof: () => flatRoofGroup(W, D, Math.max(2, Math.round(W / 6))),
    },
    "hyperscale",
  );
  const extras = groupOf("campus");
  // extra halls (decorative; their own roofs stay on)
  const wingSpecs: { name: string; w: number; d: number; x: number; z: number }[] = [
    { name: "hall-west", w: 14, d: Math.max(10, D * 0.7), x: -(W / 2 + T + 9.5), z: -D * 0.1 },
    { name: "hall-north", w: Math.max(16, W * 0.6), d: 10, x: -W * 0.1, z: -(D / 2 + T + 7) },
  ];
  for (const s of wingSpecs) {
    const wing = buildHall(
      {
        interior: { width: s.w, depth: s.d },
        height: 4.4,
        wall: { swatch: "concreteLight", baseSwatch: "concrete", baseHeight: 1 },
        cornerSwatch: "concreteDark",
        floorSwatch: "concreteLight",
        doorSide: "south",
        openings: (side, length) => glazingOpenings(length, 1, 3.8),
        roof: () => flatRoofGroup(s.w, s.d, 2),
      },
      s.name,
    );
    const baked = bakeGroup(wing.group, s.name);
    baked.position.set(s.x, 0, s.z);
    extras.add(baked);
  }
  const office = buildOfficeBlock();
  office.position.set(W / 2 + T + 8, 0, -D / 2 + 4);
  extras.add(office);
  // yard: apron, perimeter fence, parking lot, entrance walkway
  const bounds = { minX: -W / 2 - 24, maxX: W / 2 + 15, minZ: -D / 2 - 14, maxZ: D / 2 + 14 };
  const bw = bounds.maxX - bounds.minX;
  const bd = bounds.maxZ - bounds.minZ;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const apron = [
    box(bw, 0.1, bd, "concrete", { x: cx, y: -0.32, z: cz }),
    box(3.6, 0.04, 8, "sidewalk", { z: D / 2 + T + 4, y: -0.22 }),
  ];
  extras.add(meshOf(mergeParts(apron), m.palette, "yard-apron"));
  const perimeter = groupOf("yard-perimeter");
  const fenceDefs: [number, number, number][] = [
    [bw, cx, bounds.maxZ],
    [bw, cx, bounds.minZ],
  ];
  for (const [len, x, z] of fenceDefs) {
    const f = buildFence(len);
    f.position.set(x, -0.22, z);
    perimeter.add(f);
  }
  for (const x of [bounds.minX, bounds.maxX]) {
    const f = buildFence(bd);
    f.rotation.y = Math.PI / 2;
    f.position.set(x, -0.22, cz);
    perimeter.add(f);
  }
  const lot = buildParkingLot(5);
  lot.position.set(W / 2 + 6, -0.22, D / 2 + 9);
  perimeter.add(lot);
  extras.add(bakeGroup(perimeter, "yard-perimeter"));
  hall.group.add(extras);
  return {
    style: "hyperscale",
    ...hall,
    extras,
    footprint: { width: W + 2 * T, depth: D + 2 * T },
    bounds,
  };
}

/** Build the shell for a datacenter tier sized to a `rows × positionsPerRow` grid. Pure; shares the palette materials. */
export function buildShell({ style, rows, positionsPerRow }: ShellOptions): Shell {
  switch (style) {
    case "garage":
      return buildGarage(rows, positionsPerRow);
    case "warehouse":
      return buildWarehouse(rows, positionsPerRow);
    case "hyperscale":
      return buildHyperscale(rows, positionsPerRow);
  }
}

/** World bounds of a built shell's group (test/layout helper). */
export function shellBox(shell: Shell): Box3 {
  shell.group.updateMatrixWorld(true);
  return new Box3().setFromObject(shell.group, true);
}
