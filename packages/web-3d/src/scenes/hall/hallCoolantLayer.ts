/**
 * The coolant plumbing of a liquid-cooled hall as scene objects: ONE merged mesh with every pipe, flange and trench liner
 * (static for a given grid), plus two instanced fitting meshes (connected / capped) whose instances follow which slots hold
 * a rack. Two or three draw calls whatever the rack count (a fitting mesh with no instances is hidden); the grating that opens the floor is `HallFloor.setGrates`.
 */
import { Group, InstancedMesh, Matrix4, Mesh, Quaternion, Vector3, type BufferGeometry } from "three";
import { buildCoolantFittingGeometry, buildCoolantNetworkGeometry, type CoolantFittingKind } from "../../render/coolantPipes";
import { meshOf } from "../../render/geo";
import { getMaterials } from "../../render/materials";
import { HALL_FLOOR_Y } from "./hallLayout";
import type { CoolantPlan } from "./hallCoolantPipes";

const fittingGeometries: Partial<Record<CoolantFittingKind, BufferGeometry>> = {};

function fittingGeometry(kind: CoolantFittingKind): BufferGeometry {
  const geometry = (fittingGeometries[kind] ??= buildCoolantFittingGeometry(kind));
  geometry.userData.shared = true; // module-level cache reused by every hall visit
  return geometry;
}

export class HallCoolantLayer {
  readonly object = new Group();
  readonly network: Mesh;
  readonly connected: InstancedMesh;
  readonly capped: InstancedMesh;

  constructor(readonly plan: CoolantPlan) {
    this.object.name = "hall-coolant";
    this.object.userData = { coolingType: plan.coolingType, branches: plan.slots.length };
    const material = getMaterials().palette;
    this.network = meshOf(buildCoolantNetworkGeometry(plan.network), material, "coolant-pipes");
    // Under the floor and out of the sun: no cast, and the riser stubs are too small to be worth receiving shadows.
    this.network.userData.look = { cast: false, receive: false };
    this.connected = this.fittings("connected", material);
    this.capped = this.fittings("capped", material);
    this.object.add(this.network, this.connected, this.capped);
    this.setOccupancy(() => false);
  }

  /** Slot (`row * positionsPerRow + position`) → rack present? Rewrites the instance matrices of the two fitting meshes. */
  setOccupancy(occupied: (slotIndex: number) => boolean): void {
    const m = new Matrix4();
    const q = new Quaternion();
    const scale = new Vector3(1, 1, 1);
    const up = new Vector3(0, 1, 0);
    let connected = 0;
    let capped = 0;
    for (const slot of this.plan.slots) {
      const taken = occupied(slot.index);
      const mesh = taken ? this.connected : this.capped;
      q.setFromAxisAngle(up, slot.ry);
      m.compose(new Vector3(slot.x, HALL_FLOOR_Y, slot.z), q, scale);
      mesh.setMatrixAt(taken ? connected++ : capped++, m);
    }
    this.connected.count = connected;
    this.capped.count = capped;
    for (const mesh of [this.connected, this.capped]) {
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
    }
  }

  dispose(): void {
    this.object.removeFromParent();
    this.network.geometry.dispose();
    this.connected.dispose();
    this.capped.dispose();
    this.object.clear();
  }

  private fittings(kind: CoolantFittingKind, material: ReturnType<typeof getMaterials>["palette"]): InstancedMesh {
    const mesh = new InstancedMesh(fittingGeometry(kind), material, Math.max(1, this.plan.slots.length));
    mesh.name = `coolant-fittings-${kind}`;
    mesh.userData.look = { cast: false };
    return mesh;
  }
}
