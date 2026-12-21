/**
 * Liquid-cooling plumbing of the hall (under the raised floor): supply (blue) and return (copper) pipes, the grating that
 * opens the floor above the trunks, and the fittings at every rack slot.
 *
 * Builders are pure and take plain data (`CoolantNetworkSpec` comes from `scenes/hall/hallCoolantPipes.ts`, which owns the
 * layout and reads the EFFECTIVE cooling type); nothing here reads datacenter specs. One merged mesh carries every pipe,
 * flange and the trench liner (1 draw call whatever the rack count); the fittings are two small shared geometries the
 * hall instances per slot (connected / capped).
 *
 * Conventions: 1 unit = 1 m, +Y up. `y` of a segment is the pipe's centre line, in the same world space as the hall floor
 * (raised-floor top at `HALL_FLOOR_Y` = 0.02, tile underside at about -0.08). The shell's floor slab fills y = -0.2 … 0, so the hall cuts it open over the
 * trenches (`buildFloorSlabGeometry`); the pipes lie in the cut, on the ground whose top is at y = -0.24.
 */
import { CylinderGeometry, type BufferGeometry, type Group } from "three";
import { box, floorPlane, groupOf, instancesFrom, mergeParts, meshOf, part } from "./geo";
import { getMaterials } from "./materials";
import { FLOOR_TILE } from "./dimensions";
import type { SwatchName } from "./palette";

export type CoolantLine = "supply" | "return";
export type CoolantSegmentKind = "trunk" | "branch" | "riser";

export interface CoolantSegment {
  kind: CoolantSegmentKind;
  line: CoolantLine;
  /** Direction the pipe runs in. */
  axis: "x" | "y" | "z";
  /** Centre of the segment. */
  x: number;
  y: number;
  z: number;
  length: number;
  radius: number;
}

/** A flange / tee collar around a pipe. */
export interface CoolantJoint {
  line: CoolantLine;
  x: number;
  y: number;
  z: number;
  /** Edge length of the collar. */
  size: number;
}

/** Axis-aligned rectangle on the floor, world space. */
export interface CoolantRect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export interface CoolantNetworkSpec {
  segments: readonly CoolantSegment[];
  joints: readonly CoolantJoint[];
  /** Dark liner laid at the bottom of the open trenches (under the grating), so the pipes read against it. */
  trench: readonly CoolantRect[];
}

export const COOLANT_SWATCH: Readonly<Record<CoolantLine, SwatchName>> = { supply: "skyDeep", return: "copper" };
/**
 * Centre-line heights. Trunks sit right under the grating (readable from above); the branches to the slots run lower, so a
 * branch passes under the other line's trunk; the supply header is lower still, so the return trunks cross over it.
 */
export const COOLANT_Y = { trunk: -0.115, branch: -0.2, header: -0.195 } as const;
export const COOLANT_TRUNK_RADIUS = 0.045;
export const COOLANT_BRANCH_RADIUS = 0.032;
/** Height (world) the slot risers reach above the raised floor. */
export const COOLANT_RISER_TOP_Y = 0.12;
/** Trench liner height: a hair above the ground (top at -0.24) that shows at the bottom of the slab cut. */
export const COOLANT_TRENCH_Y = -0.235;

const TRUNK_SEGMENTS = 8;
const RISER_SEGMENTS = 6;

function cylinderAlong(segment: CoolantSegment, radialSegments: number): BufferGeometry {
  const g = new CylinderGeometry(segment.radius, segment.radius, segment.length, radialSegments);
  const t = { x: segment.x, y: segment.y, z: segment.z };
  const swatch = COOLANT_SWATCH[segment.line];
  if (segment.axis === "x") return part(g, swatch, { ...t, rz: Math.PI / 2 });
  if (segment.axis === "z") return part(g, swatch, { ...t, rx: Math.PI / 2 });
  return part(g, swatch, t);
}

function boxAlong(segment: CoolantSegment): BufferGeometry {
  const { axis, radius: r, length: l, x, y, z } = segment;
  const swatch = COOLANT_SWATCH[segment.line];
  if (axis === "x") return box(l, 2 * r, 2 * r, swatch, { x, y: y - r, z });
  if (axis === "z") return box(2 * r, 2 * r, l, swatch, { x, y: y - r, z });
  return box(2 * r, l, 2 * r, swatch, { x, y: y - l / 2, z });
}

/**
 * Every pipe, flange and trench liner of one hall as ONE merged geometry (one draw call). Trunks are round (8 sides);
 * branches under the floor are boxes (cheap, unseen); the risers that stand above the floor are 6-sided cylinders.
 */
export function buildCoolantNetworkGeometry(spec: CoolantNetworkSpec): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (const segment of spec.segments) {
    if (segment.length <= 1e-4) continue;
    if (segment.kind === "trunk") parts.push(cylinderAlong(segment, TRUNK_SEGMENTS));
    else if (segment.kind === "riser") parts.push(cylinderAlong(segment, RISER_SEGMENTS));
    else parts.push(boxAlong(segment));
  }
  for (const joint of spec.joints) {
    parts.push(box(joint.size, joint.size, joint.size, "metalLight", { x: joint.x, y: joint.y - joint.size / 2, z: joint.z }));
  }
  for (const rect of spec.trench) {
    parts.push(
      floorPlane(rect.x1 - rect.x0, rect.z1 - rect.z0, "rackFrame", { x: (rect.x0 + rect.x1) / 2, y: COOLANT_TRENCH_Y, z: (rect.z0 + rect.z1) / 2 }),
    );
  }
  return mergeParts(parts);
}

/**
 * Open grating tile that replaces a floor tile above a trench: a dark frame and cross bars, top face at y = 0 (the hall
 * instances it at the raised-floor top, like `buildFloorTileGeometry`). `FLOOR_TILE` square. The bars run along Z so the
 * pipes read through the gaps; it is tinted per instance, so the info overlays recolour it like the tiles around it.
 */
export function buildGrateTileGeometry(): BufferGeometry {
  const t = FLOOR_TILE;
  const frame = 0.03;
  const depth = 0.03;
  const parts: BufferGeometry[] = [
    box(t, depth, frame, "metalDark", { y: -depth, z: -t / 2 + frame / 2 }),
    box(t, depth, frame, "metalDark", { y: -depth, z: t / 2 - frame / 2 }),
    box(frame, depth, t - 2 * frame, "metalDark", { x: -t / 2 + frame / 2, y: -depth }),
    box(frame, depth, t - 2 * frame, "metalDark", { x: t / 2 - frame / 2, y: -depth }),
  ];
  const bars = 3;
  const inner = t - 2 * frame;
  for (let i = 0; i < bars; i += 1) {
    parts.push(box(0.02, depth, inner, "metalLight", { x: -inner / 2 + (inner * (i + 1)) / (bars + 1), y: -depth }));
  }
  return mergeParts(parts);
}

export type CoolantFittingKind = "connected" | "capped";

/** Where the two risers of a slot stand, relative to the slot centre with the rack front toward +Z. */
export const COOLANT_FITTING_LAYOUT = { riserOffsetX: 0.15, riserOffsetZ: 0.63, rackFrontZ: 0.5 } as const;

/**
 * Fitting on top of the two slot risers, local to the slot centre on the floor (front toward +Z; symmetric in X).
 * `connected`: a quick-disconnect collar with a hose into the rack's base and a pale-blue flow light (not green, so it cannot be read as a health overlay). `capped`: a closed valve
 * (dark cap and a yellow lever). Heights are relative to the raised-floor top.
 */
export function buildCoolantFittingGeometry(kind: CoolantFittingKind): BufferGeometry {
  const { riserOffsetX: dx, riserOffsetZ: dz, rackFrontZ } = COOLANT_FITTING_LAYOUT;
  const top = COOLANT_RISER_TOP_Y - 0.02; // risers are in world y; the instance sits on the floor top (0.02)
  const parts: BufferGeometry[] = [];
  for (const sx of [-dx, dx]) {
    if (kind === "connected") {
      parts.push(box(0.1, 0.045, 0.1, "metalLight", { x: sx, y: top - 0.01, z: dz }));
      const hoseLength = dz - rackFrontZ - 0.03;
      parts.push(box(0.045, 0.045, hoseLength, "metalDark", { x: sx, y: top, z: rackFrontZ + hoseLength / 2 + 0.02 }));
      parts.push(box(0.03, 0.02, 0.03, "skyLight", { x: sx, y: top + 0.035, z: dz }));
    } else {
      parts.push(part(new CylinderGeometry(0.048, 0.048, 0.045, 6).translate(0, 0.0225, 0), "metalDark", { x: sx, y: top - 0.01, z: dz }));
      parts.push(box(0.12, 0.018, 0.026, "warning", { x: sx, y: top + 0.04, z: dz }));
    }
  }
  return mergeParts(parts);
}

/**
 * Small showcase of the plumbing for the gallery: one open trench with a supply and a return trunk, `slots` branches to
 * risers (alternately connected and capped) and the grating tiles above the trunks.
 */
export function buildCoolantSample(slots = 4): Group {
  const pitch = 1;
  const TRUNK_SAMPLE_OFFSET = 0.13;
  const x0 = -0.3;
  const x1 = (slots - 1) * pitch + 0.6;
  const zSupply = -TRUNK_SAMPLE_OFFSET;
  const zReturn = TRUNK_SAMPLE_OFFSET;
  const segments: CoolantSegment[] = [
    { kind: "trunk", line: "supply", axis: "x", x: (x0 + x1) / 2, y: COOLANT_Y.trunk, z: zSupply, length: x1 - x0, radius: COOLANT_TRUNK_RADIUS },
    { kind: "trunk", line: "return", axis: "x", x: (x0 + x1) / 2, y: COOLANT_Y.trunk, z: zReturn, length: x1 - x0, radius: COOLANT_TRUNK_RADIUS },
  ];
  const joints: CoolantJoint[] = [];
  for (let i = 0; i < slots; i += 1) {
    for (const line of ["supply", "return"] as const) {
      const x = i * pitch + (line === "supply" ? -0.15 : 0.15);
      const y = COOLANT_Y.branch;
      const from = line === "supply" ? zSupply : zReturn;
      const to = 0.63 + 0.9;
      segments.push({ kind: "branch", line, axis: "z", x, y, z: (from + to) / 2, length: Math.abs(to - from), radius: COOLANT_BRANCH_RADIUS });
      segments.push({ kind: "riser", line, axis: "y", x, y: (y + COOLANT_RISER_TOP_Y) / 2, z: to, length: COOLANT_RISER_TOP_Y - y, radius: COOLANT_BRANCH_RADIUS });
      joints.push({ line, x, y, z: from, size: COOLANT_TRUNK_RADIUS * 2 + 0.03 });
    }
  }
  const trench: CoolantRect[] = [{ x0, x1, z0: -FLOOR_TILE / 2, z1: FLOOR_TILE / 2 }];
  const material = getMaterials().palette;
  const group = groupOf("coolant-sample", meshOf(buildCoolantNetworkGeometry({ segments, joints, trench }), material, "coolant-pipes"));
  const tiles: { x: number; y: number; z: number }[] = [];
  for (let x = 0; x <= x1 - FLOOR_TILE / 2; x += FLOOR_TILE) tiles.push({ x: x + FLOOR_TILE / 2 - 0.3, y: 0.02, z: 0 });
  group.add(instancesFrom(buildGrateTileGeometry(), material, tiles, "floor-grates"));
  // the slot centre is `riser z - 0.63`, so the sample's slots stand 0.9 m from the trunk line
  for (const kind of ["connected", "capped"] as const) {
    const placements = Array.from({ length: slots }, (_, i) => ({ x: i * pitch, y: 0.02, z: 0.9, i })).filter((p) => (p.i % 2 === 0) === (kind === "connected"));
    group.add(instancesFrom(buildCoolantFittingGeometry(kind), material, placements, `coolant-fittings-${kind}`));
  }
  return group;
}
