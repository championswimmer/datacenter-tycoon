/**
 * Raised floor of the hall (#135): 0.6 m floor tiles (perforated in cold aisles) plus one pad per grid slot, so empty
 * slots read as floor tiles and occupied ones as a mat under the rack.
 *
 * Everything is instanced (3 draw calls: plain tiles, perforated tiles, slot pads) and tinted through `instanceColor`
 * only. The info overlays (#139) recolour the floor by rewriting those colours: no geometry rebuild, no new draw calls.
 *
 * Liquid-cooled halls open the floor above the coolant trunks: `setGrates` swaps the tiles in the given strips for open
 * grating (one more instanced mesh, tinted like the tiles it replaces) so the pipes show; `setGrates([])` puts them back.
 * Nothing is rebuilt, so an upgrade to liquid mid-game takes effect at once.
 */
import { Color, Group, InstancedMesh, Matrix4, type BufferGeometry } from "three";
import { box, mergeParts } from "../../render/geo";
import { buildGrateTileGeometry } from "../../render/coolantPipes";
import { buildFloorTileGeometry } from "../../render/hallEquipment";
import { FLOOR_TILE, SLOT_PITCH_X, SLOT_PITCH_Z } from "../../render/dimensions";
import { getMaterials } from "../../render/materials";
import { RACK_DEPTH } from "../../render/rackFormFactor";
import { HALL_FLOOR_Y, HALL_PAD_HEIGHT, hallDimensions, hallFloorZone, hallSlotPosition, type HallFloorZone, type HallGridSource } from "./hallLayout";

export interface FloorTile {
  x: number;
  z: number;
  zone: Exclude<HallFloorZone, "rack">;
  /** Row whose aisle the tile belongs to (nearest row). */
  row: number;
  /** Index into the plain / perforated instanced mesh. */
  mesh: "plain" | "perforated";
  index: number;
}

let plainGeometry: BufferGeometry | null = null;
let perforatedGeometry: BufferGeometry | null = null;
let padGeometry: BufferGeometry | null = null;
let grateGeometry: BufferGeometry | null = null;

function shared(geometry: BufferGeometry): BufferGeometry {
  geometry.userData.shared = true; // module-level cache reused by every hall visit
  return geometry;
}

function tileGeometry(perforated: boolean): BufferGeometry {
  if (perforated) return (perforatedGeometry ??= shared(buildFloorTileGeometry(true)));
  return (plainGeometry ??= shared(buildFloorTileGeometry(false)));
}

/** Strip of floor tiles (every tile whose centre is inside the rectangle, world space) that becomes open grating. */
export interface FloorOpening {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** Open grating tile over a coolant trench (shared geometry). */
function gratingGeometry(): BufferGeometry {
  return (grateGeometry ??= shared(buildGrateTileGeometry()));
}

/** Pad under a rack: slightly larger than the rack footprint so a coloured rim shows around it. */
function slotPadGeometry(): BufferGeometry {
  return (padGeometry ??= shared(
    mergeParts([box(SLOT_PITCH_X - 0.07, HALL_PAD_HEIGHT, RACK_DEPTH + 0.16, "white", { y: HALL_FLOOR_Y })]),
  ));
}

/** Neutral colours of the floor when no overlay is active. */
export const FLOOR_BASE = {
  cold: new Color("#d6eaff"),
  hot: new Color("#ffeedd"),
  walkway: new Color("#ffffff"),
  padEmpty: new Color("#e9edf2"),
  padOccupied: new Color("#9aa7b5"),
};

export class HallFloor {
  readonly object = new Group();
  readonly tiles: readonly FloorTile[];
  readonly plain: InstancedMesh;
  readonly perforated: InstancedMesh;
  readonly pads: InstancedMesh;
  /** Grating over the coolant trenches (`null` while the floor is closed). */
  grates: InstancedMesh | null = null;
  private readonly grateIndex = new Map<FloorTile, number>();
  private readonly positionsPerRow: number;
  private readonly scratch = new Color();

  constructor(private readonly dc: HallGridSource) {
    this.object.name = "hall-floor";
    const { rows, positionsPerRow } = dc.grid;
    this.positionsPerRow = positionsPerRow;
    const { width, depth } = hallDimensions(dc);
    const cols = Math.max(1, Math.ceil(width / FLOOR_TILE));
    const tileRows = Math.max(1, Math.ceil(depth / FLOOR_TILE));

    const tiles: FloorTile[] = [];
    let plainCount = 0;
    let perfCount = 0;
    for (let tr = 0; tr < tileRows; tr += 1) {
      for (let tc = 0; tc < cols; tc += 1) {
        const x = (tc - (cols - 1) / 2) * FLOOR_TILE;
        const z = (tr - (tileRows - 1) / 2) * FLOOR_TILE;
        const zone = hallFloorZone(dc, x, z);
        if (zone === "rack") continue; // covered by the slot pads
        const row = Math.min(rows - 1, Math.max(0, Math.round(z / SLOT_PITCH_Z + (rows - 1) / 2)));
        const perforated = zone === "cold" && (tc + tr) % 2 === 0; // checkerboard: readable, not a wall of holes
        tiles.push({ x, z, zone, row, mesh: perforated ? "perforated" : "plain", index: perforated ? perfCount++ : plainCount++ });
      }
    }
    this.tiles = tiles;

    const material = getMaterials().palette;
    this.plain = this.instanced(tileGeometry(false), material, plainCount, "floor-tiles");
    this.perforated = this.instanced(tileGeometry(true), material, perfCount, "floor-tiles-perforated");
    this.pads = this.instanced(slotPadGeometry(), material, rows * positionsPerRow, "slot-pads");

    const m = new Matrix4();
    for (const t of tiles) {
      const mesh = t.mesh === "plain" ? this.plain : this.perforated;
      mesh.setMatrixAt(t.index, m.makeTranslation(t.x, HALL_FLOOR_Y, t.z));
    }
    const pos = { x: 0, y: 0, z: 0 };
    for (let r = 0; r < rows; r += 1) {
      for (let p = 0; p < positionsPerRow; p += 1) {
        hallSlotPosition(dc, r, p, pos);
        this.pads.setMatrixAt(this.padIndex(r, p), m.makeTranslation(pos.x, 0, pos.z));
      }
    }
    for (const mesh of [this.plain, this.perforated, this.pads]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
    }
    this.paintBase(() => false);
  }

  padIndex(row: number, position: number): number {
    return row * this.positionsPerRow + position;
  }

  /** Restores the neutral floor colours; `occupied(row, position)` picks the pad colour. */
  paintBase(occupied: (row: number, position: number) => boolean): void {
    this.paintTiles((tile, target) => target.copy(FLOOR_BASE[tile.zone]));
    this.paintPads((row, position, target) => target.copy(occupied(row, position) ? FLOOR_BASE.padOccupied : FLOOR_BASE.padEmpty));
  }

  /** Writes a colour for every aisle / walkway tile through `instanceColor` only. */
  paintTiles(colorOf: (tile: FloorTile, target: Color) => void): void {
    for (const tile of this.tiles) {
      colorOf(tile, this.scratch);
      const grate = this.grates ? this.grateIndex.get(tile) : undefined;
      if (grate !== undefined) this.grates!.setColorAt(grate, this.scratch);
      else (tile.mesh === "plain" ? this.plain : this.perforated).setColorAt(tile.index, this.scratch);
    }
    this.flagColors(this.plain);
    this.flagColors(this.perforated);
    if (this.grates) this.flagColors(this.grates);
  }

  /**
   * Replaces the tiles inside `openings` with open grating (and restores the tiles of an earlier call). Returns the number
   * of grating tiles. The grating keeps the colour its tile had, so an active overlay stays consistent.
   */
  setGrates(openings: readonly FloorOpening[]): number {
    const m = new Matrix4();
    const colour = new Color();
    for (const tile of this.grateIndex.keys()) {
      const mesh = tile.mesh === "plain" ? this.plain : this.perforated;
      mesh.setMatrixAt(tile.index, m.makeTranslation(tile.x, HALL_FLOOR_Y, tile.z));
      this.grates?.getColorAt(this.grateIndex.get(tile)!, colour);
      mesh.setColorAt(tile.index, colour);
    }
    if (this.grates) {
      this.grates.removeFromParent();
      this.grates.dispose();
      this.grates = null;
    }
    this.grateIndex.clear();

    const eps = 0.01;
    const selected = this.tiles.filter((tile) =>
      openings.some((o) => tile.x >= o.x0 - eps && tile.x <= o.x1 + eps && tile.z >= o.z0 - eps && tile.z <= o.z1 + eps),
    );
    if (selected.length > 0) {
      const grates = this.instanced(gratingGeometry(), getMaterials().palette, selected.length, "floor-grates");
      selected.forEach((tile, i) => {
        const mesh = tile.mesh === "plain" ? this.plain : this.perforated;
        mesh.getColorAt(tile.index, colour);
        grates.setColorAt(i, colour);
        grates.setMatrixAt(i, m.makeTranslation(tile.x, HALL_FLOOR_Y, tile.z));
        mesh.setMatrixAt(tile.index, m.makeScale(0, 0, 0)); // hidden: the grating takes its place
        this.grateIndex.set(tile, i);
      });
      grates.instanceMatrix.needsUpdate = true;
      if (grates.instanceColor) grates.instanceColor.needsUpdate = true;
      grates.computeBoundingBox();
      grates.computeBoundingSphere();
      this.grates = grates;
    }
    for (const mesh of [this.plain, this.perforated]) {
      mesh.instanceMatrix.needsUpdate = true;
      this.flagColors(mesh);
    }
    return selected.length;
  }

  /** Writes a colour for every slot pad through `instanceColor` only. */
  paintPads(colorOf: (row: number, position: number, target: Color) => void): void {
    const { rows, positionsPerRow } = this.dc.grid;
    for (let r = 0; r < rows; r += 1) {
      for (let p = 0; p < positionsPerRow; p += 1) {
        colorOf(r, p, this.scratch);
        this.pads.setColorAt(this.padIndex(r, p), this.scratch);
      }
    }
    this.flagColors(this.pads);
  }

  /** The colour currently on slot pad (`row`, `position`) (tests / debugging). */
  padColor(row: number, position: number, target = new Color()): Color {
    this.pads.getColorAt(this.padIndex(row, position), target);
    return target;
  }

  dispose(): void {
    // Geometries are module-level shared caches; only the instance buffers are ours.
    for (const mesh of [this.plain, this.perforated, this.pads, this.grates]) mesh?.dispose();
    this.grates = null;
    this.grateIndex.clear();
    this.object.clear();
  }

  private instanced(geometry: BufferGeometry, material: InstancedMesh["material"], count: number, name: string): InstancedMesh {
    const mesh = new InstancedMesh(geometry, material, Math.max(1, count));
    mesh.count = count;
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.setColorAt(0, FLOOR_BASE.walkway); // allocate instanceColor so the colour variant of the program is used from the start
    this.object.add(mesh);
    return mesh;
  }

  private flagColors(mesh: InstancedMesh): void {
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
}
