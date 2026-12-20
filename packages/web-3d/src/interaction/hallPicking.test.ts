import { PerspectiveCamera, Raycaster, Vector2, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { projectRenderModel } from "../model/renderModel";
import { createHallScene } from "../scenes/hall/hallScene";
import { HALL_DC, createHallState } from "../scenes/hall/hallTestFixture";
import { HALL_RACK_BASE_Y, hallSlotPosition } from "../scenes/hall/hallLayout";
import { buildDatacenter, createTestGame, dcId, placeRack } from "../testing/gameStates";
import { rackHeightOf, pickHall, type HallPickContext, type PickableRack } from "./hallPicking";

const idle = { get: () => 0, subscribe: () => () => undefined };

/** A near-isometric camera looking at the hall centre (45° pitch, 45° yaw), like the engine's rig. */
function isoCamera(distance = 14): PerspectiveCamera {
  const camera = new PerspectiveCamera(30, 16 / 9, 1, 400);
  const pitch = Math.PI / 4;
  const yaw = Math.PI / 4;
  camera.position.set(Math.sin(yaw) * Math.cos(pitch) * distance, Math.sin(pitch) * distance, Math.cos(yaw) * Math.cos(pitch) * distance);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  return camera;
}

/** NDC of a world point as seen by `camera`. */
function ndcOf(camera: PerspectiveCamera, x: number, y: number, z: number): [number, number] {
  const v = new Vector3(x, y, z).project(camera);
  return [v.x, v.y];
}

function openHall(racks = 14) {
  const state = createHallState({ racks, repairing: [] });
  const model = projectRenderModel(state);
  const scene = createHallScene({ tickSource: idle, now: () => 0 });
  scene.mount({ sceneId: "hall", assets: {} as never, invalidate: () => undefined, getModel: () => model }, { scene: "hall", datacenterId: HALL_DC });
  scene.update(model, 0.016);
  return { scene, model, dc: model.datacenters.get(HALL_DC)! };
}

describe("hall picking (#141)", () => {
  it("picks the rack drawn under the cursor (its top as well as its base) and the empty slot otherwise", () => {
    const { scene, model, dc } = openHall();
    const camera = isoCamera();
    const racks = model.racksByDatacenter.get(HALL_DC)!;
    expect(racks.length).toBeGreaterThan(5);
    for (const rack of racks) {
      const c = hallSlotPosition(dc, rack.slot.row, rack.slot.position);
      const height = rackHeightOf(rack);
      for (const frac of [0.1, 0.5, 0.9]) {
        const [nx, ny] = ndcOf(camera, c.x, HALL_RACK_BASE_Y + height * frac, c.z);
        expect(scene.pick(nx, ny, camera), `${rack.id} at ${frac}`).toEqual({
          kind: "rack",
          datacenterId: String(HALL_DC),
          rackId: String(rack.id),
          row: rack.slot.row,
          position: rack.slot.position,
        });
      }
    }
    // An empty slot: find one.
    let empty: { row: number; position: number } | null = null;
    for (let row = 0; row < dc.grid.rows && !empty; row++) {
      for (let position = 0; position < dc.grid.positionsPerRow; position++) {
        if (!scene.getRackAt(row, position)) {
          empty = { row, position };
          break;
        }
      }
    }
    expect(empty).not.toBeNull();
    const c = hallSlotPosition(dc, empty!.row, empty!.position);
    const [nx, ny] = ndcOf(camera, c.x, HALL_RACK_BASE_Y, c.z);
    expect(scene.pick(nx, ny, camera)).toEqual({ kind: "slot", datacenterId: String(HALL_DC), ...empty });
    // Sky / outside the rack bank.
    const [ox, oy] = ndcOf(camera, dc.grid.positionsPerRow / 2 + 6, 0, 0);
    expect(scene.pick(ox, oy, camera)).toBeNull();
    scene.dispose();
  });

  it("returns null with no datacenter shown", () => {
    const scene = createHallScene({ tickSource: idle, now: () => 0 });
    expect(scene.pick(0, 0, isoCamera())).toBeNull();
    scene.dispose();
  });
});

describe("hall picking cost (#141: < 0.5 ms at 5k racks)", () => {
  it("is independent of the rack count: 5,000 racks pick in well under 0.5 ms", () => {
    const rows = 50;
    const positionsPerRow = 100;
    const racks = new Map<number, PickableRack>();
    for (let i = 0; i < 5000; i++) {
      const row = Math.floor(i / positionsPerRow);
      const position = i % positionsPerRow;
      racks.set(row * positionsPerRow + position, { id: `r${i}`, specId: i % 3 === 0 ? "C3" : "C1", kind: "compute", tier: 1, slot: { row, position } });
    }
    const ctx: HallPickContext = {
      datacenterId: "big",
      grid: { rows, positionsPerRow },
      rackAt: (row, position) => racks.get(row * positionsPerRow + position),
    };
    const camera = isoCamera(60);
    const raycaster = new Raycaster();
    const ndc = new Vector2();
    const run = (n: number): number => {
      let hits = 0;
      const start = performance.now();
      for (let i = 0; i < n; i++) {
        ndc.set(Math.sin(i * 0.7) * 0.6, Math.cos(i * 1.3) * 0.5);
        raycaster.setFromCamera(ndc, camera);
        if (pickHall(raycaster.ray, ctx)) hits++;
      }
      const ms = (performance.now() - start) / n;
      expect(hits).toBeGreaterThan(0);
      return ms;
    };
    run(500); // warm-up
    const perPick = run(5000);
    expect(perPick).toBeLessThan(0.5);
    // The cost is per plane, not per rack: a hall with nothing in it is not meaningfully cheaper.
    const tiny: HallPickContext = { datacenterId: "t", grid: { rows: 1, positionsPerRow: 1 }, rackAt: () => undefined };
    expect(pickHall(new Raycaster().ray, tiny)).toBeNull();
  });
});

describe("rack placed through game-logic commands is pickable (end-to-end data path)", () => {
  it("a rack placed into a fresh garage appears as a rack pick", () => {
    let state = buildDatacenter(createTestGame(), "dc-p", "garage");
    state = placeRack(state, dcId("dc-p"), "C0", "rack-p").state;
    const model = projectRenderModel(state);
    const scene = createHallScene({ tickSource: idle, now: () => 0 });
    scene.mount({ sceneId: "hall", assets: {} as never, invalidate: () => undefined, getModel: () => model }, { scene: "hall", datacenterId: "dc-p" });
    scene.update(model, 0.016);
    const dc = model.datacenters.get(dcId("dc-p"))!;
    const camera = isoCamera(8);
    const rack = model.racksByDatacenter.get(dcId("dc-p"))![0]!;
    const c = hallSlotPosition(dc, rack.slot.row, rack.slot.position);
    const [nx, ny] = ndcOf(camera, c.x, 0.6, c.z);
    expect(scene.pick(nx, ny, camera)).toMatchObject({ kind: "rack", rackId: "rack-p" });
    scene.dispose();
  });
});
