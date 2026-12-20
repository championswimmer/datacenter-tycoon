/**
 * Maintenance staff in the hall (#138) and the technicians at repairing racks (#136).
 *
 * The walking crew is the datacenter's hired maintenance staff: exactly `RenderDatacenter.staffing.maintenanceStaff`
 * (from `selectDatacenterMaintenanceStaffingViewFromState`) workers, each patrolling a stretch of an aisle with the walk
 * cycle running in the vertex shader. Technicians (one per repairing rack) stand at the rack and are counted separately.
 * Placement is cosmetic and deterministic: `hash(datacenter, worker index)`.
 */
import type { Group } from "three";
import { hash01 } from "../../render/random";
import { createWorkerCrowd, type WorkerCrowd, type WorkerSpec } from "../../render/workers";
import { SLOT_PITCH_Z } from "../../render/dimensions";
import { HALL_FLOOR_Y, hallDimensions, type HallGridSource } from "./hallLayout";

/** Upper bound on drawn walkers (a big staff would otherwise crowd the aisles). */
export const MAX_WALKING_STAFF = 60;
const WALK_SPEED_MPS = 0.9;

/** FNV-1a of a string → 32-bit seed for the cosmetic hash. */
export function seedOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Z of aisle `k` (0 = between the north wall and row 0 … `rows` = between the last row and the south wall). */
export function aisleZ(rows: number, k: number): number {
  return (k - rows / 2) * SLOT_PITCH_Z;
}

/** Walker specs for `count` staff: deterministic per datacenter, each patrolling along one aisle. */
export function planWalkingStaff(dc: HallGridSource, datacenterId: string, count: number): WorkerSpec[] {
  const n = Math.max(0, Math.min(MAX_WALKING_STAFF, Math.floor(count)));
  const seed = seedOf(datacenterId);
  const { width, bankWidth } = hallDimensions(dc);
  const reach = width / 2 - 1;
  return Array.from({ length: n }, (_, i) => {
    const aisle = Math.min(dc.grid.rows, Math.floor(hash01(seed, i, 1) * (dc.grid.rows + 1)));
    const length = Math.max(1.5, Math.min(bankWidth * 0.8, 12));
    const centreX = (hash01(seed, i, 2) - 0.5) * 2 * Math.max(0, reach - length / 2);
    return {
      x: centreX,
      z: aisleZ(dc.grid.rows, aisle),
      y: HALL_FLOOR_Y,
      patrolX: length,
      patrolZ: 0,
      speed: WALK_SPEED_MPS / (2 * length),
      phase: hash01(seed, i, 3),
      variant: hash01(seed, i, 4) < 0.35 ? ("vest" as const) : ("shirt" as const),
    };
  });
}

/** The instanced crew (walkers + technicians). Rebuilt only when the specs change. */
export class HallCrew {
  readonly object: Group;
  private crowd: WorkerCrowd;
  private key = "";
  walkerCount = 0;
  technicianCount = 0;

  constructor() {
    this.crowd = createWorkerCrowd([]);
    this.object = this.crowd.group;
    this.object.name = "hall-crew";
  }

  get count(): number {
    return this.crowd.count;
  }

  get drawCalls(): number {
    return this.crowd.meshes.length;
  }

  /** Replaces the crew. Returns `true` when it actually changed. */
  set(walkers: readonly WorkerSpec[], technicians: readonly WorkerSpec[]): boolean {
    const key = JSON.stringify([walkers, technicians]);
    if (key === this.key) return false;
    this.key = key;
    this.walkerCount = walkers.length;
    this.technicianCount = technicians.length;
    this.disposeCrowd();
    this.crowd = createWorkerCrowd([...walkers, ...technicians]);
    // The crowd's group is rebuilt; keep our stable parent by moving its meshes over.
    for (const mesh of [...this.crowd.group.children]) this.object.add(mesh);
    return true;
  }

  dispose(): void {
    this.disposeCrowd();
    this.object.clear();
  }

  private disposeCrowd(): void {
    for (const mesh of this.crowd.meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.dispose();
    }
  }
}
