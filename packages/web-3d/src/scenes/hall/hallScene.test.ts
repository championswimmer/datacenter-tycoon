import { PerspectiveCamera } from "three";
import { hallCutawayUniforms } from "./hallCutaway";
import { setReducedMotionOverride } from "../../engine/motionPrefs";
import { Color, Matrix4, Quaternion, Vector3, type InstancedMesh } from "three";
import { FLOOR_BASE } from "./hallFloor";
import {
  RACK_CATALOG,
  selectDatacenterMaintenanceStaffingViewFromState,
  selectDatacenterRackPowerSummaryFromState,
  type GameState,
} from "@datacenter-tycoon/game-logic";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SceneContext } from "../../engine/sceneModule";
import { projectRenderModel } from "../../model/renderModel";
import type { RenderModel } from "../../model/types";
import { countDrawCallsByMaterial } from "../../render/materials";
import { getRackFormFactor, rackHeightWorld } from "../../render/rackFormFactor";
import { rackLedColor } from "../../render/rack";
import { placeRack, removeRack, upgradeCooling } from "../../testing/gameStates";
import { createHallScene, type HallSceneModule } from "./hallScene";
import { HALL_RACK_BASE_Y, hallRackYaw, hallSlotPosition } from "./hallLayout";
import { HALL_OVERLAY_MODES, OVERLAY_MIX, overlayRampColor } from "./hallOverlay";
import { setHallOverlayMode } from "./hallOverlayStore";
import { HALL_DC, createHallState } from "./hallTestFixture";
import { DROP_IN_HEIGHT, DROP_IN_SECONDS, rackClassKey } from "./hallRacks";

const idleSource = { get: () => 0, subscribe: () => () => undefined };

function context(model: RenderModel): SceneContext & { wake: ReturnType<typeof vi.fn> } {
  return { sceneId: "hall", assets: {} as never, invalidate: vi.fn(), getModel: () => model, wake: vi.fn() };
}

let scene: HallSceneModule | undefined;
afterEach(() => {
  scene?.unmount?.();
  scene?.dispose();
  scene = undefined;
  setHallOverlayMode("none");
});

function open(state: GameState): { scene: HallSceneModule; model: RenderModel; ctx: ReturnType<typeof context> } {
  const model = projectRenderModel(state);
  const ctx = context(model);
  scene = createHallScene({ tickSource: idleSource, now: () => 0 });
  scene.mount(ctx, { scene: "hall", datacenterId: HALL_DC });
  scene.update(model, 0.016);
  return { scene, model, ctx };
}

describe("zoom-out exit target", () => {
  it("leads to the region of the shown datacenter", () => {
    const state = createHallState();
    const dc = state.datacenters.find((candidate) => String(candidate.id) === HALL_DC)!;
    const { scene: opened } = open(state);
    expect(opened.parentRoute?.()).toEqual({ scene: "district", regionId: String(dc.regionId) });
  });
});

describe("roof fade follows the aspect-dependent zoom-out limit", () => {
  it("a portrait phone keeps the roof hidden at its (further) default distance", () => {
    const model = projectRenderModel(createHallState());
    const camera = new PerspectiveCamera(30, 390 / 844);
    const ctx = { ...context(model), getCamera: () => camera };
    scene = createHallScene({ tickSource: idleSource, now: () => 0 });
    scene.mount(ctx, { scene: "hall", datacenterId: HALL_DC });
    scene.update(model, 0.016);
    const portraitHideBelow = hallCutawayUniforms.uRoofFade.value.x;
    expect(portraitHideBelow).toBeGreaterThan(scene.bounds.maxDistance * 0.78); // resolved max is further than the landscape one
    camera.aspect = 1.6;
    scene.frame?.(0.016);
    expect(hallCutawayUniforms.uRoofFade.value.x).toBeCloseTo(scene.bounds.maxDistance * 0.78, 6);
  });
});

const position = (matrix: Matrix4): Vector3 => new Vector3().setFromMatrixPosition(matrix);

describe("hall scene (#134)", () => {
  let state: GameState;
  beforeEach(() => {
    state = createHallState();
  });

  it("fits the camera bounds to the datacenter before the engine reads them", () => {
    const { scene: s, model } = open(state);
    const dc = model.datacenters.get(HALL_DC)!;
    expect(dc.grid.rows).toBe(4);
    expect(s.bounds.maxX).toBeGreaterThan((dc.grid.positionsPerRow + 3.2) / 2);
    expect(s.bounds.defaultDistance).toBeGreaterThan(s.bounds.minDistance);
    expect(s.bounds.maxDistance).toBeGreaterThan(s.bounds.defaultDistance);
  });

  it("builds the hall: shell without the district yard, floor, equipment, racks", () => {
    const { scene: s } = open(state);
    expect(s.state.shell).not.toBeNull();
    expect(s.state.shell!.extras?.parent ?? null).toBeNull();
    const names: string[] = [];
    s.root.traverse((o) => names.push(o.name));
    for (const name of ["hall-floor", "hall-equipment", "hall-racks", "hall-crew", "roof"]) expect(names).toContain(name);
    expect(names).not.toContain("campus");
  });
});

describe("racks match the 2D floor slot for slot (#136)", () => {
  it("places every game-logic placement at its hall slot, facing by row, with LED colour by kind", () => {
    const state = createHallState({ racks: 20 });
    const { scene: s, model } = open(state);
    const dc = model.datacenters.get(HALL_DC)!;
    const layer = s.state.racks!;
    const placements = state.datacenters[0]!.placements;
    expect(placements.length).toBe(20);
    expect(layer.rackSync.trackedRackCount).toBe(placements.length);
    for (const placement of placements) {
      const key = layer.rackSync.classKeyOf(placement.id)!;
      expect(key).toBeDefined();
      const sync = layer.rackSync.classSync(key)!;
      const matrix = sync.getMatrix(placement.id)!;
      const expected = hallSlotPosition(dc, placement.row, placement.position);
      const p = position(matrix);
      expect(p.x).toBeCloseTo(expected.x, 5);
      expect(p.z).toBeCloseTo(expected.z, 5);
      expect(p.y).toBeCloseTo(HALL_RACK_BASE_Y, 5);
      const q = new Quaternion().setFromRotationMatrix(matrix);
      const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), hallRackYaw(placement.row));
      expect(Math.abs(q.dot(yaw))).toBeCloseTo(1, 5);
      expect(sync.getColor(placement.id)!.getHex()).toBe(rackLedColor(placement.kind, RACK_CATALOG[placement.specId]!.tier, new Color()).getHex());
    }
  });

  it("uses the form-factor height class for every rack (one draw call per class)", () => {
    const state = createHallState({ racks: 14 });
    const { scene: s } = open(state);
    const layer = s.state.racks!;
    const classes = new Set<string>();
    for (const placement of state.datacenters[0]!.placements) {
      const form = getRackFormFactor(placement.specId);
      const key = `${form.heightU}:${form.widthClass}`;
      expect(layer.rackSync.classKeyOf(placement.id)).toBe(key);
      classes.add(key);
      const mesh = layer.rackSync.classSync(key)!.mesh as InstancedMesh;
      mesh.geometry.computeBoundingBox();
      expect(mesh.geometry.boundingBox!.max.y).toBeCloseTo(rackHeightWorld(form.heightU), 2);
    }
    expect(classes.size).toBeGreaterThan(2);
    expect(layer.stats.drawCalls).toBe(classes.size);
    expect(rackClassKey({ specId: "G3" as never, kind: "gpu", tier: 3 })).toBe("48:wide");
  });

  it("shares the cached rack geometry and material across scenes (marked shared, survives disposal)", () => {
    const { scene: s } = open(createHallState());
    const layer = s.state.racks!;
    const resources = layer.rackSync.ownedResources() as { userData: Record<string, unknown> }[];
    expect(resources.length).toBeGreaterThan(0);
    for (const resource of resources) expect(resource.userData.shared).toBe(true);
  });

  it("shows a warning beacon and a technician for each repairing rack", () => {
    const state = createHallState({ racks: 12, repairing: [1, 4, 7] });
    const { scene: s, model } = open(state);
    const repairing = [...model.racks.values()].filter((rack) => rack.health === "repairing");
    expect(repairing).toHaveLength(3);
    expect(s.state.racks!.beaconCount).toBe(3);
    expect(s.state.crew.technicianCount).toBe(3);
    const layer = s.state.racks!;
    for (const rack of repairing) {
      const sync = layer.rackSync.classSync(layer.rackSync.classKeyOf(rack.id)!)!;
      expect(sync.getAttribute(rack.id, "rackHealth")).toEqual([1]);
    }
    const healthy = [...model.racks.values()].find((rack) => rack.health === "healthy")!;
    expect(layer.rackSync.classSync(layer.rackSync.classKeyOf(healthy.id)!)!.getAttribute(healthy.id, "rackHealth")).toEqual([0]);
  });

  it("drops newly installed racks in, but never animates the first snapshot", () => {
    const state = createHallState({ racks: 6 });
    const { scene: s } = open(state);
    const layer = s.state.racks!;
    expect(layer.dropCount).toBe(0);

    const next = placeRack(state, HALL_DC, "C1", "hall-new").state;
    const nextModel = projectRenderModel(next, projectRenderModel(state));
    expect(s.update(nextModel, 0.016)).toBe(true);
    expect(layer.dropCount).toBe(1);
    const id = nextModel.racks.get("hall-new" as never)!.id;
    const sync = layer.rackSync.classSync(layer.rackSync.classKeyOf(id)!)!;
    expect(position(sync.getMatrix(id)!).y).toBeGreaterThan(HALL_RACK_BASE_Y + 0.5);
    expect(position(sync.getMatrix(id)!).y).toBeLessThanOrEqual(HALL_RACK_BASE_Y + DROP_IN_HEIGHT + 1e-6);

    let busy = true;
    for (let i = 0; i < 100 && busy; i += 1) busy = s.update(nextModel, DROP_IN_SECONDS / 20) === true;
    expect(busy).toBe(false);
    expect(layer.dropCount).toBe(0);
    expect(position(sync.getMatrix(id)!).y).toBeCloseTo(HALL_RACK_BASE_Y, 5);
  });
});

describe("maintenance staff (#138)", () => {
  it("draws exactly the staffing view's staff count as walkers", () => {
    for (const staff of [0, 1, 5, 12]) {
      const state = createHallState({ racks: 8, staff, repairing: [] });
      const view = selectDatacenterMaintenanceStaffingViewFromState(state, HALL_DC);
      const { scene: s, model } = open(state);
      expect(s.state.crew.walkerCount).toBe(view.currentStaff);
      expect(s.state.crew.walkerCount).toBe(model.datacenters.get(HALL_DC)!.staffing.maintenanceStaff);
      expect(s.state.crew.technicianCount).toBe(0);
      expect(s.state.crew.count).toBe(view.currentStaff); // the sim clamps the hire request
      expect(s.state.crew.drawCalls).toBeLessThanOrEqual(2);
      scene?.dispose();
      scene = undefined;
    }
  });

  it("keeps the crew when only unrelated state changes", () => {
    const state = createHallState();
    const { scene: s, model } = open(state);
    const crew = s.state.crew.object.children.slice();
    s.update(projectRenderModel(state, model), 0.016);
    expect(s.state.crew.object.children).toEqual(crew);
  });
});

describe("info overlays (#139)", () => {
  it("recolours racks through instance attributes with values from the canonical views", () => {
    const state = createHallState({ racks: 14 });
    const { scene: s, model } = open(state);
    const layer = s.state.racks!;
    const dc = model.datacenters.get(HALL_DC)!;

    // The same total the 2D PowerView prints.
    const summary = selectDatacenterRackPowerSummaryFromState(state, HALL_DC);
    const racks = model.racksByDatacenter.get(HALL_DC)!;
    expect(racks.reduce((sum, rack) => sum + rack.billedPowerKw, 0)).toBeCloseTo(summary.billedPowerKw, 6);
    expect(dc.power).toEqual(summary);

    for (const mode of HALL_OVERLAY_MODES) {
      setHallOverlayMode(mode);
      s.update(model, 0.016);
      for (const rack of racks) {
        const sync = layer.rackSync.classSync(layer.rackSync.classKeyOf(rack.id)!)!;
        const mix = sync.getAttribute(rack.id, "overlayMix")![0]!;
        const color = sync.getAttribute(rack.id, "overlayColor")!;
        if (mode === "none") {
          expect(mix).toBe(0);
          continue;
        }
        expect(mix).toBeCloseTo(OVERLAY_MIX, 6);
        const value = model.overlays.racks.get(rack.id)![mode];
        const expected = overlayRampColor(mode, value);
        expect(color[0]).toBeCloseTo(expected.r, 5);
        expect(color[1]).toBeCloseTo(expected.g, 5);
        expect(color[2]).toBeCloseTo(expected.b, 5);
      }
    }
  });

  it("recolours the floor tiles and slot pads, and wakes the host when the mode changes", () => {
    const state = createHallState();
    const { scene: s, model, ctx } = open(state);
    const floor = s.state.floor!;
    const emptyBefore = floor.padColor(3, 9).getHex();
    const occupied = [...model.racks.values()][0]!;
    const before = floor.padColor(occupied.slot.row, occupied.slot.position).getHex();
    setHallOverlayMode("health");
    expect(ctx.wake).toHaveBeenCalled();
    s.update(model, 0.016);
    const after = floor.padColor(occupied.slot.row, occupied.slot.position).getHex();
    expect(after).not.toBe(before);
    const expected = overlayRampColor("health", model.overlays.racks.get(occupied.id)!.health);
    expect(after).toBe(expected.getHex());
    expect(floor.padColor(3, 9).getHex()).not.toBe(emptyBefore); // empty slots dim, never take a rack colour
  });

  it("adds no draw calls and no geometry when switching modes", () => {
    const { scene: s, model } = open(createHallState({ racks: 20 }));
    const baseline = countDrawCallsByMaterial(s.root).total;
    let geometries = 0;
    s.root.traverse((o) => {
      if ((o as { geometry?: unknown }).geometry) geometries += 1;
    });
    for (const mode of HALL_OVERLAY_MODES) {
      setHallOverlayMode(mode);
      s.update(model, 0.016);
      expect(countDrawCallsByMaterial(s.root).total).toBe(baseline);
    }
    let after = 0;
    s.root.traverse((o) => {
      if ((o as { geometry?: unknown }).geometry) after += 1;
    });
    expect(after).toBe(geometries);
  });
});

describe("animation clock", () => {
  it("animates only while the sim is ticking and pauses afterwards", () => {
    let now = 0;
    let notify: () => void = () => undefined;
    const source = { get: () => 0.3, subscribe: (listener: () => void) => ((notify = listener), () => undefined) };
    const model = projectRenderModel(createHallState());
    const ctx = context(model);
    scene = createHallScene({ tickSource: source, now: () => now, pausedAfterMs: 500 });
    scene.mount(ctx, { scene: "hall", datacenterId: HALL_DC });
    expect(scene.update(model, 0.016)).toBe(false); // paused: render goes idle
    now = 1000;
    notify();
    expect(ctx.wake).toHaveBeenCalled();
    expect(scene.update(model, 0.016)).toBe(true); // ticking: keep rendering (workers walk, LEDs blink)
    now = 1700;
    expect(scene.update(model, 0.016)).toBe(false); // no tick for > 500 ms: paused again
  });

  it("places new racks instantly under prefers-reduced-motion (#160)", () => {
    setReducedMotionOverride(true);
    try {
      const state = createHallState({ racks: 6 });
      const { scene: s } = open(state);
      const layer = s.state.racks!;
      const next = placeRack(state, HALL_DC, "C1", "hall-new").state;
      const nextModel = projectRenderModel(next, projectRenderModel(state));
      s.update(nextModel, 0.016);
      expect(layer.dropCount).toBe(0);
      const id = nextModel.racks.get("hall-new" as never)!.id;
      const sync = layer.rackSync.classSync(layer.rackSync.classKeyOf(id)!)!;
      expect(position(sync.getMatrix(id)!).y).toBeCloseTo(HALL_RACK_BASE_Y, 5);
    } finally {
      setReducedMotionOverride(null);
    }
  });
});

describe("liquid cooling pipes", () => {
  const names = (s: HallSceneModule): string[] => {
    const found: string[] = [];
    s.root.traverse((o) => found.push(o.name));
    return found;
  };

  it("shows no pipes and no grating in air and hybrid halls", () => {
    const air = createHallState({ racks: 8 });
    const { scene: s } = open(air);
    expect(s.state.coolant).toBeNull();
    expect(s.state.floor!.grates).toBeNull();
    expect(names(s)).not.toContain("hall-coolant");
    s.update(projectRenderModel(upgradeCooling(air, HALL_DC, "hybrid"), projectRenderModel(air)), 0.016);
    expect(s.state.coolant).toBeNull();
    expect(names(s)).not.toContain("floor-grates");
  });

  it("adds the pipes (three draw calls) and the grating live when the cooling upgrade reaches liquid", () => {
    const air = createHallState({ racks: 14 });
    const hybrid = upgradeCooling(air, HALL_DC, "hybrid");
    const { scene: s, model } = open(hybrid);
    expect(model.datacenters.get(HALL_DC)!.infrastructure.coolingType).toBe("hybrid");
    const before = countDrawCallsByMaterial(s.root).total;
    const floor = s.state.floor!;
    const plainBefore = floor.plain.count;

    const liquid = upgradeCooling(hybrid, HALL_DC, "liquid");
    const liquidModel = projectRenderModel(liquid, model);
    expect(liquidModel.datacenters.get(HALL_DC)!.infrastructure.coolingType).toBe("liquid");
    s.update(liquidModel, 0.016);

    const coolant = s.state.coolant!;
    expect(coolant).not.toBeNull();
    expect(floor.plain.count).toBe(plainBefore); // the tile instances stay, the opened ones are hidden
    expect(floor.grates!.count).toBeGreaterThan(10);
    expect(coolant.object.parent).toBe(s.root);
    expect(countDrawCallsByMaterial(coolant.object).total).toBe(3);
    // pipes (3) + grating (1) on top of the same hall; the equipment group keeps its three draw calls
    expect(countDrawCallsByMaterial(s.root).total - before).toBe(4);
    expect(coolant.plan.slots).toHaveLength(40);
    // the slab is open over the trenches: more boxes than the single uncut slab
    expect(s.state.shell!.floor.geometry.getAttribute("position").count).toBeGreaterThan(24);
    expect(coolant.connected.count).toBe(14);
    expect(coolant.capped.count).toBe(40 - 14);
  });

  it("keeps one connected fitting per rack as racks come and go, without rebuilding the pipes", () => {
    const base = upgradeCooling(createHallState({ racks: 6 }), HALL_DC, "liquid");
    const { scene: s, model } = open(base);
    const coolant = s.state.coolant!;
    const network = coolant.network;
    expect(coolant.connected.count).toBe(6);
    const added = placeRack(base, HALL_DC, "C1", "hall-extra").state;
    const addedModel = projectRenderModel(added, model);
    s.update(addedModel, 0.016);
    expect(s.state.coolant).toBe(coolant);
    expect(coolant.network).toBe(network);
    expect(coolant.connected.count).toBe(7);
    const removed = removeRack(added, HALL_DC, "hall-extra" as never);
    s.update(projectRenderModel(removed, addedModel), 0.016);
    expect(coolant.connected.count).toBe(6);
    expect(coolant.capped.count).toBe(34);
  });

  it("tints the grating like the tiles around it under the thermal overlay", () => {
    const { scene: s, model } = open(upgradeCooling(createHallState({ racks: 10 }), HALL_DC, "liquid"));
    setHallOverlayMode("thermal");
    s.update(model, 0.016);
    const floor = s.state.floor!;
    const grates = floor.grates!;
    const hidden = (tile: (typeof floor.tiles)[number]): boolean =>
      (tile.mesh === "plain" ? floor.plain : floor.perforated).getMatrixAt(tile.index, new Matrix4()).elements[0] === 0;
    const grated = floor.tiles.filter(hidden);
    expect(grated.length).toBe(grates.count);
    const openTile = grated.find((tile) => tile.zone === "cold")!;
    const closed = floor.tiles.find((tile) => tile.zone === "cold" && tile.row === openTile.row && tile.mesh === "plain" && !hidden(tile))!;
    const grateColor = grates.getColorAt(grated.indexOf(openTile), new Color());
    const tileColor = floor.plain.getColorAt(closed.index, new Color());
    expect(grateColor.b).toBeGreaterThan(grateColor.r); // the cold aisle goes blue in thermal, grating included
    expect(tileColor.b).toBeGreaterThan(tileColor.r);
    expect(grateColor.getHex()).toBe(tileColor.getHex());
    setHallOverlayMode("none");
    s.update(model, 0.016);
    expect(grates.getColorAt(grated.indexOf(openTile), new Color()).getHex()).toBe(new Color(FLOOR_BASE.cold).getHex());
  });

  it("shows the pipes in a hyperscale hall from the start, with a branch to every slot", () => {
    const state = createHallState({ racks: 20, spec: "hyperscale" });
    const { scene: s, model } = open(state);
    const dc = model.datacenters.get(HALL_DC)!;
    expect(dc.infrastructure.coolingType).toBe("liquid");
    const coolant = s.state.coolant!;
    expect(coolant.plan.slots).toHaveLength(dc.grid.rows * dc.grid.positionsPerRow);
    expect(coolant.connected.count).toBe(20);
    expect(countDrawCallsByMaterial(coolant.object).total).toBe(3);
    expect(names(s)).toContain("floor-grates");
  });
});
