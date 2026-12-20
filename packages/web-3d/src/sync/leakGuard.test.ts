/**
 * Leak guard (#100): 1,000 sim ticks with racks built and removed through the real store/game-logic commands, applying
 * `projectRenderModel` + `RackSceneSync` after every dispatch, asserting GPU-resource counts stay flat.
 *
 * Real headless GL is not available in CI's Node/jsdom job, so this uses the counting approach from `ResourceTracker`:
 * every geometry/material/texture/instanced mesh the sync layer (or the injected factories) creates is registered and
 * its `dispose` event observed, and the scene is walked for reachable resources. The invariants are:
 *   1. reachable geometry/material/texture/mesh counts are constant after warm-up;
 *   2. nothing is live-but-unreachable (created, not disposed, dropped from the scene) at any tick;
 *   3. no geometry/material/texture is created after warm-up (only instanced-mesh growth may recreate meshes).
 * A true `renderer.info.memory` assertion is added in the Playwright job (#158).
 */
import { createGameStore } from "@datacenter-tycoon/web/store/gameStore";
import { DataTexture, BoxGeometry, Group, MeshBasicMaterial, RGBAFormat } from "three";
import { describe, expect, it } from "vitest";
import { type RackPlacementId } from "@datacenter-tycoon/game-logic";
import { projectRenderModel } from "../model/renderModel.js";
import type { RenderModel } from "../model/types.js";
import { buildDatacenter, createTestGame, dcId, findFreeSlot, rackSpecId } from "../testing/gameStates.js";
import { RackSceneSync } from "./rackSceneSync.js";
import { ResourceTracker, countReachableResources } from "./resourceTracker.js";

const TICKS = 1_000;
/** ~3.5 s plain, ~10 s under v8 coverage instrumentation; leave generous headroom for slow CI runners. */
const LEAK_TEST_TIMEOUT_MS = 120_000;
const WARM_UP_TICKS = 60;
const SPEC_CYCLE = ["C0", "M1", "S2", "G0", "C1", "M0", "S3", "G1"] as const;

describe("leak guard — 1,000 ticks of building and removing racks", () => {
  it("keeps geometry, material, texture and mesh counts flat and leaves no orphaned resources", () => {
    let initial = createTestGame();
    for (const [index, region] of initial.map.regions.slice(0, 3).entries()) {
      initial = buildDatacenter(initial, `dc-${index}`, index === 0 ? "hyperscale" : "warehouse", region.id);
    }
    const store = createGameStore(initial);
    const tracker = new ResourceTracker();
    const root = new Group();
    const palette = tracker.trackTexture(new DataTexture(new Uint8Array(16), 2, 2, RGBAFormat));

    const sync = new RackSceneSync({
      classify: (rack) => `h${rack.tier}`,
      createGeometry: (key) => new BoxGeometry(1, 1 + Number(key.slice(1)), 1),
      createMaterial: () => new MeshBasicMaterial({ map: palette }),
      placement: (rack, target) => target.makeTranslation(rack.slot.position, 0, rack.slot.row),
      color: (rack, target) => target.setRGB(rack.tier / 3, rack.kind.length / 8, 0.5),
      attributes: { aOverlay: 2 },
      writeAttributes: (_rack, overlay) => ({ aOverlay: [overlay?.power ?? 0, overlay?.health ?? 1] }),
      chunkSize: 16,
      tracker,
    });
    root.add(sync.object);

    let model: RenderModel | undefined;
    const project = () => {
      model = projectRenderModel(store.getState(), model);
      sync.apply(model);
    };
    store.subscribe(project);
    project();

    let nextRack = 0;
    const placed: RackPlacementId[] = [];
    const build = (datacenter: string) => {
      const specId = SPEC_CYCLE[nextRack % SPEC_CYCLE.length]!;
      const id = dcId(datacenter);
      const slot = findFreeSlot(store.getState(), id, specId);
      if (!slot) return;
      const placementId = `leak-rack-${nextRack}` as RackPlacementId;
      nextRack += 1;
      store.dispatch({
        type: "PlaceRack",
        dcId: id,
        specId: rackSpecId(specId),
        row: slot.row,
        position: slot.position,
        placementId,
      });
      placed.push(placementId);
    };
    const demolish = () => {
      const victim = placed.shift();
      if (!victim) return;
      const owner = store.getState().datacenters.find((dc) => dc.placements.some((p) => p.id === victim));
      if (owner) store.dispatch({ type: "RemoveRack", dcId: owner.id, placementId: victim });
    };

    let baseline: ReturnType<typeof countReachableResources> | undefined;
    let createdAtBaseline: ReturnType<ResourceTracker["snapshot"]>["created"] | undefined;
    let peakRacks = 0;

    for (let tick = 0; tick < TICKS; tick += 1) {
      // Churn: a few builds and demolitions per tick, rotating across datacenters and rack tiers.
      for (let n = 0; n < 1 + (tick % 3); n += 1) build(`dc-${(tick + n) % 3}`);
      if (tick % 2 === 1 || placed.length > 40) {
        for (let n = 0; n < 1 + (tick % 2); n += 1) demolish();
      }
      store.dispatch({ type: "Tick" });

      const state = store.getState();
      const rackTotal = state.datacenters.reduce((sum, dc) => sum + dc.placements.length, 0);
      peakRacks = Math.max(peakRacks, rackTotal);
      expect(sync.trackedRackCount).toBe(rackTotal);
      expect(model!.racks.size).toBe(rackTotal);
      expect(sync.stats().instances).toBe(rackTotal);

      const orphans = tracker.orphans(root, sync.ownedResources());
      expect(orphans).toEqual({ geometries: 0, materials: 0, textures: 0, meshes: 0 });

      if (tick === WARM_UP_TICKS) {
        baseline = countReachableResources(root);
        createdAtBaseline = tracker.snapshot().created;
        expect(baseline.meshes).toBeGreaterThanOrEqual(3); // several height classes are live
      }
      if (baseline && createdAtBaseline) {
        expect(countReachableResources(root)).toEqual(baseline);
        const created = tracker.snapshot().created;
        expect(created.geometries).toBeGreaterThanOrEqual(createdAtBaseline.geometries);
      }
    }

    // Only instanced meshes and their derived geometries may be recreated (capacity changes); shared class geometries,
    // materials and textures are created exactly once per class.
    const final = tracker.snapshot();
    expect(final.created.textures).toBe(1);
    expect(final.live.textures).toBe(1);
    expect(final.live.materials).toBe(sync.stats().meshes);
    expect(final.live.meshes).toBe(sync.stats().meshes);
    expect(final.live.geometries).toBe(sync.stats().meshes * 2); // class geometry + derived instanced geometry
    expect(peakRacks).toBeGreaterThan(20);
    // Capacity churn actually happened (so the recreate-and-dispose path was exercised) but is bounded by hysteresis.
    const { reallocations } = sync.stats();
    expect(reallocations).toBeGreaterThan(0);
    expect(reallocations).toBeLessThan(TICKS / 4);
    expect(final.created.meshes).toBe(sync.stats().meshes + reallocations);

    sync.dispose();
    root.remove(sync.object);
    palette.dispose();
    const disposed = tracker.snapshot();
    expect(disposed.live).toEqual({ geometries: 0, materials: 0, textures: 0, meshes: 0 });
    expect(tracker.orphans(root)).toEqual({ geometries: 0, materials: 0, textures: 0, meshes: 0 });
  }, LEAK_TEST_TIMEOUT_MS);
});
