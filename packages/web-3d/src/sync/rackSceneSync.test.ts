import { BoxGeometry, Color, MeshBasicMaterial, type Material } from "three";
import { reduce, type GameState, type RackKind } from "@datacenter-tycoon/game-logic";
import {
  PERFORMANCE_FIXTURE_PROFILES,
  createCustomPerformanceFixture,
} from "@datacenter-tycoon/game-logic/perf/fixtures";
import { afterEach, describe, expect, it } from "vitest";
import { projectRenderModel } from "../model/renderModel.js";
import type { RenderModel, RenderRack } from "../model/types.js";
import { createPopulatedGame, dcId, placeRack, rackId, removeRack } from "../testing/gameStates.js";
import { ResourceTracker } from "./resourceTracker.js";
import { RackSceneSync, type RackSceneSyncOptions } from "./rackSceneSync.js";

const KIND_COLOURS: Record<RackKind, Color> = {
  compute: new Color(0.2, 0.6, 1),
  memory: new Color(0.6, 0.3, 0.9),
  storage: new Color(0.3, 0.8, 0.4),
  gpu: new Color(1, 0.5, 0.1),
};

/** Placeholder "height class" by tier, standing in for the rack form-factor table owned by another module. */
const heightClass = (rack: RenderRack) => `h${rack.tier}`;

function createOptions(overrides: Partial<RackSceneSyncOptions> = {}): RackSceneSyncOptions {
  return {
    classify: heightClass,
    createGeometry: (key) => new BoxGeometry(1, 1 + Number(key.slice(1)), 1),
    createMaterial: () => new MeshBasicMaterial(),
    placement: (rack, target) => {
      target.makeTranslation(rack.slot.position * 2, 0, rack.slot.row * 2 + Number(rack.datacenterId.length));
    },
    color: (rack, target) => {
      const base = KIND_COLOURS[rack.kind];
      target.copy(base);
      if (rack.status === "repairing") target.multiplyScalar(0.25);
    },
    ...overrides,
  };
}

let sync: RackSceneSync | undefined;
afterEach(() => {
  sync?.dispose();
  sync = undefined;
});

function colourOf(sync: RackSceneSync, rack: RenderRack): Color {
  return sync.classSync(heightClass(rack))!.getColor(rack.id)!;
}

describe("RackSceneSync", () => {
  it("adds every rack of the model into per-class instanced meshes", () => {
    sync = new RackSceneSync(createOptions({ chunkSize: 16 }));
    const model = projectRenderModel(createPopulatedGame({ datacenters: 2, racksEach: 12 }));
    expect(sync.apply(model)).toBe(true);
    const stats = sync.stats();
    expect(stats.instances).toBe(24);
    expect(stats.drawCalls).toBe(stats.meshes);
    expect(stats.meshes).toBeLessThanOrEqual(4);
    expect(sync.trackedRackCount).toBe(24);
    for (const rack of model.racks.values()) {
      expect(sync.classKeyOf(rack.id)).toBe(heightClass(rack));
      const matrix = sync.classSync(heightClass(rack))!.getMatrix(rack.id)!;
      expect(matrix.elements[12]).toBe(rack.slot.position * 2);
      expect(colourOf(sync, rack).r).toBeCloseTo(KIND_COLOURS[rack.kind].r, 6);
    }
  });

  it("is a no-op when applied to an identical or reference-equal model", () => {
    sync = new RackSceneSync(createOptions());
    const state = createPopulatedGame({ datacenters: 2, racksEach: 6 });
    const model = projectRenderModel(state);
    sync.apply(model);
    expect(sync.apply(model)).toBe(false);
    expect(sync.apply(projectRenderModel(state, model))).toBe(false);
  });

  it("adds, removes and recolours incrementally, touching only the changed buffers", () => {
    sync = new RackSceneSync(createOptions({ chunkSize: 32 }));
    const state = createPopulatedGame({ datacenters: 2, racksEach: 8 });
    let model = projectRenderModel(state);
    sync.apply(model);

    // add
    const added = placeRack(state, dcId("dc-1"), "G0", "rack-new");
    const afterAdd = projectRenderModel(added.state, model);
    expect(sync.apply(afterAdd)).toBe(true);
    expect(sync.trackedRackCount).toBe(17);
    expect(sync.classSync("h0")!.has(rackId("rack-new"))).toBe(true);
    model = afterAdd;

    // remove (swap-with-last must keep the survivors intact)
    const victim = rackId("rack-3");
    const removed = removeRack(added.state, dcId("dc-0"), victim);
    const afterRemove = projectRenderModel(removed, model);
    expect(sync.apply(afterRemove)).toBe(true);
    expect(sync.trackedRackCount).toBe(16);
    expect(sync.classKeyOf(victim)).toBeUndefined();
    for (const rack of afterRemove.racks.values()) {
      const instanceSync = sync.classSync(heightClass(rack))!;
      expect(instanceSync.getMatrix(rack.id)!.elements[12]).toBe(rack.slot.position * 2);
      expect(colourOf(sync, rack).r).toBeCloseTo(KIND_COLOURS[rack.kind].r, 6);
    }
    model = afterRemove;

    // recolour: a failing rack dims its colour; matrices are untouched
    let failing: GameState = removed;
    let withRepair: RenderModel | undefined;
    for (let day = 0; day < 400 && !withRepair; day += 1) {
      failing = reduce(failing, { type: "Subtick" });
      const next = projectRenderModel(failing, model);
      if ([...next.racks.values()].some((rack) => rack.status === "repairing")) withRepair = next;
      else model = next;
    }
    expect(withRepair).toBeDefined();
    sync.apply(model); // settle on the last pre-repair model
    const classKeys = ["h0", "h1", "h2", "h3"].filter((key) => sync!.classSync(key));
    const matrixVersions = classKeys.map((key) => sync!.classSync(key)!.mesh.instanceMatrix.version);
    const colourVersions = classKeys.map((key) => sync!.classSync(key)!.mesh.instanceColor!.version);

    expect(sync.apply(withRepair!)).toBe(true);
    const repairing = [...withRepair!.racks.values()].filter((rack) => rack.status === "repairing");
    expect(repairing.length).toBeGreaterThan(0);
    for (const rack of repairing) {
      expect(colourOf(sync, rack).r).toBeCloseTo(KIND_COLOURS[rack.kind].r * 0.25, 6);
    }
    expect(classKeys.map((key) => sync!.classSync(key)!.mesh.instanceMatrix.version)).toEqual(matrixVersions);
    const bumped = classKeys.filter((key, index) => sync!.classSync(key)!.mesh.instanceColor!.version > colourVersions[index]!);
    expect(bumped.length).toBeGreaterThan(0);
  });

  it("moves a rack between datacenters without duplicating or dropping it", () => {
    sync = new RackSceneSync(createOptions());
    let state = createPopulatedGame({ datacenters: 2, racksEach: 4 });
    const before = projectRenderModel(state);
    sync.apply(before);
    const source = state.datacenters[0]!;
    const rack = source.placements[0]!;
    state = reduce(state, {
      type: "MoveRack",
      dcId: source.id,
      placementId: rack.id,
      targetDcId: state.datacenters[1]!.id,
      row: 3,
      position: 9,
    });
    const after = projectRenderModel(state, before);
    expect(sync.apply(after)).toBe(true);
    expect(sync.trackedRackCount).toBe(8);
    expect(sync.stats().instances).toBe(8);
    const moved = after.racks.get(rack.id)!;
    expect(sync.classSync(heightClass(moved))!.getMatrix(rack.id)!.elements[12]).toBe(18);
  });

  it("moves a rack between meshes when its class changes", () => {
    const classByRow = (rack: RenderRack) => `h${rack.slot.row % 2}`;
    sync = new RackSceneSync(createOptions({ classify: classByRow }));
    let state = createPopulatedGame({ datacenters: 2, racksEach: 3 });
    const before = projectRenderModel(state);
    sync.apply(before);
    const source = state.datacenters[0]!;
    const rack = source.placements[0]!;
    const originalClass = sync.classKeyOf(rack.id)!;
    state = reduce(state, {
      type: "MoveRack",
      dcId: source.id,
      placementId: rack.id,
      targetDcId: state.datacenters[1]!.id,
      row: 1,
      position: 9,
    });
    sync.apply(projectRenderModel(state, before));
    const newClass = sync.classKeyOf(rack.id)!;
    expect(newClass).not.toBe(originalClass);
    expect(sync.classSync(originalClass)!.has(rack.id)).toBe(false);
    expect(sync.classSync(newClass)!.has(rack.id)).toBe(true);
    expect(sync.stats().instances).toBe(6);
  });

  it("drops racks of datacenters that left the model and honours scope", () => {
    sync = new RackSceneSync(createOptions());
    const state = createPopulatedGame({ datacenters: 3, racksEach: 5 });
    const model = projectRenderModel(state);
    sync.apply(model);
    expect(sync.stats().instances).toBe(15);

    const smaller: GameState = { ...state, datacenters: state.datacenters.slice(0, 2) };
    expect(sync.apply(projectRenderModel(smaller, model))).toBe(true);
    expect(sync.stats().instances).toBe(10);

    sync.setScope(new Set([dcId("dc-1")]));
    expect(sync.stats().instances).toBe(0);
    sync.apply(model);
    expect(sync.stats().instances).toBe(5);
    expect(sync.trackedRackCount).toBe(5);
    sync.setScope(null);
    sync.apply(model);
    expect(sync.stats().instances).toBe(15);
  });

  it("writes custom overlay attributes from the render model", () => {
    sync = new RackSceneSync(
      createOptions({
        attributes: { aOverlay: 2 },
        writeAttributes: (rack, overlay) => ({ aOverlay: [overlay?.power ?? 0, rack.tier / 3] }),
      }),
    );
    const model = projectRenderModel(createPopulatedGame({ datacenters: 1, racksEach: 6 }));
    sync.apply(model);
    for (const rack of model.racks.values()) {
      const values = sync.classSync(heightClass(rack))!.getAttribute(rack.id, "aOverlay")!;
      expect(values[0]).toBeCloseTo(model.overlays.racks.get(rack.id)!.power, 6);
      expect(values[1]).toBeCloseTo(rack.tier / 3, 6);
    }
  });

  it("supports uncoloured racks, mesh configuration and use-after-dispose errors", () => {
    const configured: string[] = [];
    sync = new RackSceneSync(
      createOptions({
        color: undefined,
        configureMesh: (mesh, key) => {
          mesh.receiveShadow = true;
          configured.push(key);
        },
      }),
    );
    const model = projectRenderModel(createPopulatedGame({ datacenters: 1, racksEach: 4 }));
    sync.apply(model);
    expect(configured.length).toBeGreaterThan(0);
    expect([...model.racks.values()].every((rack) => sync!.classSync(heightClass(rack))!.mesh.receiveShadow)).toBe(true);
    sync.dispose();
    sync.dispose();
    expect(() => sync!.apply(model)).toThrow(/disposed/);
    expect(sync.stats().meshes).toBe(0);
    sync = undefined;
  });

  it("renders 5,000 racks across a few height classes in at most 20 draw calls", () => {
    sync = new RackSceneSync(createOptions());
    const fixture = createCustomPerformanceFixture({
      ...PERFORMANCE_FIXTURE_PROFILES.stress,
      regionCount: 8,
      datacentersPerRegion: 5,
      racksPerDatacenter: 125,
    });
    const model = projectRenderModel(fixture.state);
    expect(model.racks.size).toBe(5000);
    sync.apply(model);
    const stats = sync.stats();
    expect(stats.instances).toBe(5000);
    expect(stats.drawCalls).toBeLessThanOrEqual(20);
    expect(stats.drawCalls).toBe(4);
    expect(sync.object.children).toHaveLength(4);

    // Re-applying an unchanged model (and the next idle subtick) uploads nothing.
    const matrixVersions = () =>
      ["h0", "h1", "h2", "h3"].map((key) => sync!.classSync(key)?.mesh.instanceMatrix.version);
    const versions = matrixVersions();
    expect(sync.apply(projectRenderModel(fixture.state, model))).toBe(false);
    expect(matrixVersions()).toEqual(versions);
  });

  it("disposes geometries, materials and meshes it created", () => {
    const tracker = new ResourceTracker();
    const materials: Material[] = [];
    sync = new RackSceneSync(
      createOptions({
        tracker,
        createMaterial: () => {
          const material = new MeshBasicMaterial();
          materials.push(material);
          return material;
        },
      }),
    );
    sync.apply(projectRenderModel(createPopulatedGame({ datacenters: 1, racksEach: 8 })));
    expect(tracker.orphans(sync.object, sync.ownedResources())).toEqual({ geometries: 0, materials: 0, textures: 0, meshes: 0 });
    expect(tracker.snapshot().live.meshes).toBeGreaterThan(0);
    sync.dispose();
    sync = undefined;
    expect(tracker.snapshot().live).toEqual({ geometries: 0, materials: 0, textures: 0, meshes: 0 });
  });
});
