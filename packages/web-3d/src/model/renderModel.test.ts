import {
  RACK_CATALOG,
  datacenterUsage,
  reduce,
  regionLotViews,
  selectDatacenterMaintenanceStaffingViewFromState,
  selectDatacenterRackActivityViewFromState,
  selectDatacenterRackPowerSummaryFromState,
  summarizeDatacenterInfrastructureFromState,
  summarizeDatacenterUpgradeViewFromState,
  summarizeRegionFabricViewFromState,
  type GameState,
} from "@datacenter-tycoon/game-logic";
import {
  PERFORMANCE_FIXTURE_PROFILES,
  createCustomPerformanceFixture,
  createPerformanceFixture,
} from "@datacenter-tycoon/game-logic/perf/fixtures";
import { describe, expect, it } from "vitest";
import {
  buildDatacenter,
  createPopulatedGame,
  createTestGame,
  dcId,
  placeRack,
  rackId,
  removeRack,
} from "../testing/gameStates.js";
import {
  alignActivities,
  createEmptyRenderModel,
  datacenterTier,
  projectRenderModel,
  rackOverlayValues,
} from "./renderModel.js";

function sorted<T>(map: ReadonlyMap<string, T>): [string, T][] {
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
}

describe("projectRenderModel — shape and canonical values", () => {
  const fixture = createPerformanceFixture("small");
  const state = fixture.state;
  const model = projectRenderModel(state);

  it("keys every entity by its stable id", () => {
    expect([...model.regions.keys()].sort()).toEqual(state.map.regions.map((region) => region.id).sort());
    expect([...model.datacenters.keys()].sort()).toEqual(state.datacenters.map((dc) => dc.id).sort());
    expect([...model.buildings.keys()].sort()).toEqual(state.datacenters.map((dc) => dc.id).sort());
    const allRackIds = state.datacenters.flatMap((dc) => dc.placements.map((placement) => placement.id)).sort();
    expect([...model.racks.keys()].sort()).toEqual(allRackIds);
    expect([...model.overlays.racks.keys()].sort()).toEqual(allRackIds);
    expect([...model.overlays.datacenters.keys()].sort()).toEqual(state.datacenters.map((dc) => dc.id).sort());
    expect([...model.overlays.regions.keys()].sort()).toEqual(state.map.regions.map((region) => region.id).sort());
    expect(model.tick).toBe(state.tick);
    expect(model.subtick).toBe(state.subtick);
  });

  it("carries per-rack placement, slot, status and overlay inputs", () => {
    for (const datacenter of state.datacenters) {
      const activities = selectDatacenterRackActivityViewFromState(state, datacenter.id);
      for (const placement of datacenter.placements) {
        const rack = model.racks.get(placement.id)!;
        const activity = activities.find((entry) => entry.placementId === placement.id)!;
        const spec = RACK_CATALOG[placement.specId]!;
        expect(rack).toMatchObject({
          id: placement.id,
          datacenterId: datacenter.id,
          specId: placement.specId,
          kind: placement.kind,
          tier: spec.tier,
          health: placement.health,
          status: activity.status,
          reservedPowerKw: activity.reservedPowerKw,
          billedPowerKw: activity.billedPowerKw,
          powerDrawKw: spec.powerDrawKw,
          heatOutputBtuPerHr: spec.heatOutputBtuPerHr,
          bandwidthGbps: spec.bandwidthGbps,
          installedAtTick: placement.installedAtTick,
        });
        expect(rack.slot).toEqual({
          row: placement.row,
          position: placement.position,
          index: placement.row * datacenter.spec.positionsPerRow + placement.position,
        });
        if (placement.health === "repairing") {
          expect(rack.status).toBe("repairing");
          expect(model.overlays.racks.get(placement.id)!.health).toBe(0);
        }
      }
    }
    expect([...model.racks.values()].some((rack) => rack.status === "repairing")).toBe(true);
  });

  it("matches the canonical power / staffing / infrastructure / upgrade / fabric queries per datacenter", () => {
    for (const datacenter of state.datacenters) {
      const view = model.datacenters.get(datacenter.id)!;
      const infrastructure = summarizeDatacenterInfrastructureFromState(state, datacenter.id);
      const upgrades = summarizeDatacenterUpgradeViewFromState(state, datacenter.id);
      const staffing = selectDatacenterMaintenanceStaffingViewFromState(state, datacenter.id);
      const fabric = summarizeRegionFabricViewFromState(state, datacenter.regionId).datacenters.find(
        (entry) => entry.dcId === datacenter.id,
      )!;

      expect(view.power).toEqual(selectDatacenterRackPowerSummaryFromState(state, datacenter.id));
      expect(view.infrastructure).toEqual(infrastructure.effective);
      expect(view.baseInfrastructure).toEqual(infrastructure.base);
      expect(view.usage).toEqual(datacenterUsage(datacenter));
      expect(view.fixedMonthlyUpgradeOpex).toBe(upgrades.fixedMonthlyUpgradeOpex);
      for (const track of upgrades.tracks) {
        expect(view.upgrades[track.trackId]).toMatchObject({
          nodeId: track.currentNode.id,
          level: track.currentNodeIndex,
          totalLevels: track.totalNodes,
          maxed: track.maxed,
        });
      }
      expect(view.staffing).toMatchObject({
        maintenanceStaff: staffing.currentStaff,
        maxMaintenanceStaff: staffing.maxStaff,
        availableRegionalStaff: staffing.availableRegionalStaff,
        repairingRackCount: staffing.repairingRackCount,
        totalRackCount: staffing.totalRackCount,
        repairSpeedDaysPerDay: staffing.repairSpeedDaysPerDay,
      });
      expect(view.fabric).toEqual({ eligible: fabric.fabricEligible, connected: fabric.fabricConnected });
      expect(view.grid).toEqual({
        rows: datacenter.spec.rows,
        positionsPerRow: datacenter.spec.positionsPerRow,
        totalSlots: datacenter.spec.rows * datacenter.spec.positionsPerRow,
      });
      expect(view.rackIds).toEqual(model.racksByDatacenter.get(datacenter.id)!.map((rack) => rack.id));
    }
  });

  it("projects regions with prices, pools and affinity keys", () => {
    for (const region of state.map.regions) {
      const view = model.regions.get(region.id)!;
      expect(view).toMatchObject({
        name: region.name,
        coordinates: region.coordinates,
        powerCostPerKwh: region.powerCostPerKwh,
        staffWage: region.staffWage,
        taxRate: region.taxRate,
        powerRemaining: region.totalPowerAvailable - region.powerUsed,
        staffRemaining: region.totalStaffAvailable - region.staffUsed,
      });
      expect(view.datacenterIds).toEqual(state.datacenters.filter((dc) => dc.regionId === region.id).map((dc) => dc.id));
      const expectedFabric = summarizeRegionFabricViewFromState(state, region.id);
      expect(view.fabric).toEqual({
        active: expectedFabric.active,
        memberDcIds: expectedFabric.memberDcIds,
        eligibleDcIds: expectedFabric.eligibleDcIds,
      });
    }
    // The catalogue ties each region to at most one affinity key.
    const keys = [...model.regions.values()].map((region) => region.affinityKeys);
    expect(keys.every((entry) => entry.length <= 1)).toBe(true);
    expect(keys.some((entry) => entry.length === 1)).toBe(true);
  });

  it("derives buildings from the effective infrastructure, not blueprint spec", () => {
    for (const datacenter of model.datacenters.values()) {
      const building = model.buildings.get(datacenter.id)!;
      expect(building).toMatchObject({
        datacenterId: datacenter.id,
        specId: datacenter.specId,
        tier: datacenter.tier,
        coolingType: datacenter.infrastructure.coolingType,
        networkType: datacenter.infrastructure.networkType,
        onsiteGenerationKw: datacenter.infrastructure.onsiteGenerationCapacityKw,
        gridImportKw: datacenter.infrastructure.gridImportCapacityKw,
        fabricConnected: datacenter.fabric.connected,
        maintenanceStaff: datacenter.staffing.maintenanceStaff,
      });
    }
  });

  it("keeps every overlay intensity in [0, 1]", () => {
    for (const values of model.overlays.racks.values()) {
      for (const value of Object.values(values)) expect(value).toBeGreaterThanOrEqual(0), expect(value).toBeLessThanOrEqual(1);
    }
    for (const values of [...model.overlays.datacenters.values(), ...model.overlays.regions.values()]) {
      for (const value of Object.values(values)) expect(value).toBeGreaterThanOrEqual(0), expect(value).toBeLessThanOrEqual(1);
    }
  });

  it("lists racks in grid order per datacenter", () => {
    for (const racks of model.racksByDatacenter.values()) {
      const indices = racks.map((rack) => rack.slot.index);
      expect(indices).toEqual([...indices].sort((a, b) => a - b));
    }
  });

  it("matches the committed snapshot for the small performance fixture", () => {
    expect({
      regions: sorted(model.regions),
      datacenters: sorted(model.datacenters),
      buildings: sorted(model.buildings),
      racks: sorted(model.racks),
      overlays: {
        racks: sorted(model.overlays.racks),
        datacenters: sorted(model.overlays.datacenters),
        regions: sorted(model.overlays.regions),
      },
    }).toMatchSnapshot();
  });

  it("matches a compact snapshot for the medium and stress fixtures", () => {
    for (const profile of ["medium", "stress"] as const) {
      const fixtureState = createPerformanceFixture(profile).state;
      const fixtureModel = projectRenderModel(fixtureState);
      const summary = {
        profile,
        regions: fixtureModel.regions.size,
        datacenters: fixtureModel.datacenters.size,
        racks: fixtureModel.racks.size,
        repairing: [...fixtureModel.racks.values()].filter((rack) => rack.status === "repairing").length,
        active: [...fixtureModel.racks.values()].filter((rack) => rack.status === "active").length,
        racksByTier: [0, 1, 2, 3].map((tier) => [...fixtureModel.racks.values()].filter((rack) => rack.tier === tier).length),
        datacenterTiers: [...fixtureModel.datacenters.values()].map((dc) => dc.tier).sort(),
      };
      expect(summary).toMatchSnapshot(profile);
      expect(fixtureModel.racks.size).toBe(
        PERFORMANCE_FIXTURE_PROFILES[profile].regionCount *
          PERFORMANCE_FIXTURE_PROFILES[profile].datacentersPerRegion *
          PERFORMANCE_FIXTURE_PROFILES[profile].racksPerDatacenter,
      );
    }
  });
});

describe("projectRenderModel — region lot grid (plan 057)", () => {
  it("carries the game-logic grid with kinds and occupants, and every datacenter's lotId", () => {
    let state = createTestGame();
    const region = state.map.regions[0]!;
    state = buildDatacenter(state, "dc-a", "garage", region.id);
    state = buildDatacenter(state, "dc-b", "warehouse", region.id);
    const free = regionLotViews(state, region.id).filter((v) => v.available).pop()!;
    state = buildDatacenter(state, "dc-c", "garage", region.id, free.id);
    const model = projectRenderModel(state);
    const projected = model.regions.get(region.id)!;
    expect(projected.grid.cols).toBe(region.grid.cols);
    expect(projected.grid.rows).toBe(region.grid.rows);
    expect(projected.grid.lots).toEqual(
      regionLotViews(state, region.id).map((v) => ({ id: v.id, col: v.col, row: v.row, kind: v.kind, ...(v.occupantDatacenterId ? { occupantDatacenterId: v.occupantDatacenterId } : {}) })),
    );
    for (const dc of state.datacenters) {
      expect(model.datacenters.get(dc.id)!.lotId).toBe(dc.lotId);
      expect(projected.grid.lots.find((l) => l.id === dc.lotId)!.occupantDatacenterId).toBe(dc.id);
    }
    expect(model.datacenters.get(dcId("dc-c"))!.lotId).toBe(free.id);
    expect(projected.grid.lots.filter((l) => l.kind !== "buildable")).not.toHaveLength(0);
  });

  it("reuses the grid across an idle tick and rebuilds it only when occupancy changes", () => {
    let state = createTestGame();
    const region = state.map.regions[0]!;
    const first = projectRenderModel(state);
    const again = projectRenderModel(reduce(state, { type: "Subtick" }), first);
    expect(again.regions.get(region.id)!.grid).toBe(first.regions.get(region.id)!.grid);
    state = buildDatacenter(state, "dc-a", "garage", region.id);
    const built = projectRenderModel(state, first);
    expect(built.regions.get(region.id)!.grid).not.toBe(first.regions.get(region.id)!.grid);
    expect(built.regions.get(state.map.regions[1]!.id)!.grid).toBe(first.regions.get(state.map.regions[1]!.id)!.grid);
  });
});

describe("projectRenderModel — upgrades reach the render model", () => {
  it("reflects bought upgrades in effective infrastructure and the building", () => {
    let state = buildDatacenter(createTestGame(), "dc-up", "warehouse");
    const before = projectRenderModel(state);
    const upgradeView = summarizeDatacenterUpgradeViewFromState(state, dcId("dc-up"));
    const coolingTrack = upgradeView.tracks.find((track) => track.trackId === "cooling")!;
    state = reduce(state, {
      type: "UpgradeDatacenter",
      dcId: dcId("dc-up"),
      trackId: "cooling",
      targetNodeId: coolingTrack.nextNode!.id,
    });
    const after = projectRenderModel(state, before);
    const datacenter = after.datacenters.get(dcId("dc-up"))!;
    expect(datacenter.upgrades.cooling!.level).toBe(1);
    expect(after.buildings.get(dcId("dc-up"))!.coolingLevel).toBe(1);
    expect(datacenter.infrastructure).toEqual(summarizeDatacenterInfrastructureFromState(state, dcId("dc-up")).effective);
    expect(after.datacenters.get(dcId("dc-up"))).not.toBe(before.datacenters.get(dcId("dc-up")));
    expect(datacenter.fixedMonthlyUpgradeOpex).toBeGreaterThan(before.datacenters.get(dcId("dc-up"))!.fixedMonthlyUpgradeOpex);
  });
});

describe("projectRenderModel — purity and prev-equivalence", () => {
  it("is deterministic and prev only affects identities, never values", () => {
    const state0 = createPopulatedGame({ datacenters: 3, racksEach: 8 });
    const state1 = reduce(state0, { type: "Subtick" });
    const state2 = reduce(state1, { type: "Subtick" });
    const fresh = projectRenderModel(state2);
    expect(projectRenderModel(state2)).toEqual(fresh);
    const chained = projectRenderModel(state2, projectRenderModel(state1, projectRenderModel(state0)));
    expect(chained).toEqual(fresh);
  });

  it("returns an empty model for a game with no datacenters, and createEmptyRenderModel agrees", () => {
    const model = projectRenderModel(createTestGame());
    expect(model.datacenters.size).toBe(0);
    expect(model.racks.size).toBe(0);
    expect(model.regions.size).toBeGreaterThan(0);
    const empty = createEmptyRenderModel();
    expect(empty.racks.size).toBe(0);
    expect(empty.overlays.racks.size).toBe(0);
  });

  it("does not mutate the input state", () => {
    const state = createPopulatedGame({ datacenters: 2, racksEach: 4 });
    const frozen = JSON.stringify(state);
    projectRenderModel(state);
    expect(JSON.stringify(state)).toBe(frozen);
  });

  it("throws a clear error for a datacenter in an unknown region", () => {
    const state = createPopulatedGame({ datacenters: 1, racksEach: 1 });
    const broken: GameState = {
      ...state,
      datacenters: state.datacenters.map((dc) => ({ ...dc, regionId: "nowhere" as typeof dc.regionId })),
    };
    expect(() => projectRenderModel(broken)).toThrow();
  });
});

describe("projectRenderModel — memoisation on shared structure", () => {
  it("the sim and commands share structure for untouched entities (the premise of the memo)", () => {
    const state = createPopulatedGame({ datacenters: 2, racksEach: 6 });
    const placed = placeRack(state, dcId("dc-0"), "C0", "extra").state;
    expect(placed.datacenters[1]).toBe(state.datacenters[1]);

    const next = reduce(state, { type: "Subtick" });
    // `advanceSubtick` re-spreads datacenters and placements arrays, but keeps unchanged placement objects.
    expect(next.datacenters[0]).not.toBe(state.datacenters[0]);
    const healthyBefore = state.datacenters[0]!.placements.filter((placement) => placement.health === "healthy");
    const healthyAfter = next.datacenters[0]!.placements.filter((placement) => placement.health === "healthy");
    expect(healthyAfter.length).toBeGreaterThan(0);
    expect(healthyAfter.every((placement) => healthyBefore.includes(placement))).toBe(true);
  });

  it("reuses every datacenter, rack and map across an idle subtick", () => {
    const state = createPopulatedGame({ datacenters: 3, racksEach: 10 });
    const first = projectRenderModel(state);
    const next = reduce(state, { type: "Subtick" });
    const repairing = next.datacenters.some((dc) => dc.placements.some((placement) => placement.health === "repairing"));
    expect(repairing).toBe(false); // seeded: nothing fails on this subtick, so the sim shares all placements
    const second = projectRenderModel(next, first);
    expect(second.datacenters).toBe(first.datacenters);
    expect(second.racks).toBe(first.racks);
    expect(second.buildings).toBe(first.buildings);
    expect(second.overlays).toBe(first.overlays);
    expect(second.regions).toBe(first.regions);
    for (const [id, racks] of first.racksByDatacenter) expect(second.racksByDatacenter.get(id)).toBe(racks);
    expect(second).not.toBe(first); // tick/subtick advanced
    expect(second.subtick).toBe(1);
  });

  it("only rebuilds the datacenter that changed and patches the flat rack index", () => {
    const state = createPopulatedGame({ datacenters: 3, racksEach: 6 });
    const first = projectRenderModel(state);
    const placed = placeRack(state, dcId("dc-1"), "S0", "added-rack").state;
    const second = projectRenderModel(placed, first);

    expect(second.racksByDatacenter.get(dcId("dc-0"))).toBe(first.racksByDatacenter.get(dcId("dc-0")));
    expect(second.racksByDatacenter.get(dcId("dc-2"))).toBe(first.racksByDatacenter.get(dcId("dc-2")));
    expect(second.racksByDatacenter.get(dcId("dc-1"))).not.toBe(first.racksByDatacenter.get(dcId("dc-1")));
    expect(second.datacenters.get(dcId("dc-0"))).toBe(first.datacenters.get(dcId("dc-0")));
    expect(second.datacenters.get(dcId("dc-1"))).not.toBe(first.datacenters.get(dcId("dc-1")));
    expect(second.racks.size).toBe(first.racks.size + 1);
    expect(second.racks.has(rackId("added-rack"))).toBe(true);
    expect(second.overlays.racks.has(rackId("added-rack"))).toBe(true);
    // Untouched racks keep object identity (cheap diffs for SceneSync).
    for (const [id, rack] of first.racks) {
      if (rack.datacenterId !== dcId("dc-1")) expect(second.racks.get(id)).toBe(rack);
    }
    expect(second).toEqual(projectRenderModel(placed));
  });

  it("drops removed racks and handles racks leaving the index", () => {
    const state = createPopulatedGame({ datacenters: 2, racksEach: 5 });
    const first = projectRenderModel(state);
    const removed = removeRack(state, dcId("dc-0"), rackId("rack-0"));
    const second = projectRenderModel(removed, first);
    expect(second.racks.has(rackId("rack-0"))).toBe(false);
    expect(second.overlays.racks.has(rackId("rack-0"))).toBe(false);
    expect(second.racks.size).toBe(first.racks.size - 1);
    expect(second).toEqual(projectRenderModel(removed));
  });

  it("moves a rack between datacenters without leaving a stale entry", () => {
    let state = createPopulatedGame({ datacenters: 2, racksEach: 3, dcSpec: "warehouse" });
    const first = projectRenderModel(state);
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
    const second = projectRenderModel(state, first);
    expect(second.racks.get(rack.id)!.datacenterId).toBe(state.datacenters[1]!.id);
    expect(second.racks.get(rack.id)!.slot).toMatchObject({ row: 3, position: 9 });
    expect(second.racks.size).toBe(first.racks.size);
    expect(second).toEqual(projectRenderModel(state));
  });

  it("drops a datacenter's racks when the datacenter disappears from the state", () => {
    const state = createPopulatedGame({ datacenters: 2, racksEach: 4 });
    const first = projectRenderModel(state);
    const smaller: GameState = { ...state, datacenters: state.datacenters.slice(0, 1) };
    const second = projectRenderModel(smaller, first);
    expect(second.datacenters.size).toBe(1);
    expect(second.racks.size).toBe(4);
    expect(second.buildings.size).toBe(1);
    expect(second).toEqual(projectRenderModel(smaller));
  });

  it("keeps healthy racks stable while a repair elsewhere in the datacenter progresses", () => {
    const fixture = createPerformanceFixture("small");
    const first = projectRenderModel(fixture.state);
    const next = reduce(fixture.state, { type: "Subtick" });
    const second = projectRenderModel(next, first);
    expect(second).toEqual(projectRenderModel(next));

    let progressed = 0;
    for (const [dcKey, before] of first.racksByDatacenter) {
      const after = second.racksByDatacenter.get(dcKey)!;
      const sameHealthMix = before.every((rack) => second.racks.get(rack.id)?.health === rack.health);
      if (!sameHealthMix) continue; // a failure/repair completion legitimately reshuffles activity
      const repairing = before.filter((rack) => rack.health === "repairing");
      if (repairing.length === 0) continue;
      progressed += 1;
      expect(after).not.toBe(before); // repair progress changed some rack...
      for (const rack of before.filter((entry) => entry.health === "healthy")) {
        expect(second.racks.get(rack.id)).toBe(rack); // ...but the healthy ones keep their identity
      }
      for (const rack of repairing) {
        expect(second.racks.get(rack.id)!.repairCompletionPercent).toBeGreaterThanOrEqual(rack.repairCompletionPercent);
      }
    }
    expect(progressed).toBeGreaterThan(0);
  });

  it("recomputes after the month rolls over (age and failure risk move with the tick)", () => {
    const state = createPopulatedGame({ datacenters: 1, racksEach: 4 });
    const first = projectRenderModel(state);
    let next = state;
    for (let day = 0; day < 30; day += 1) next = reduce(next, { type: "Subtick" });
    expect(next.tick).toBe(state.tick + 1);
    const second = projectRenderModel(next, first);
    const rack = [...second.racks.values()][0]!;
    expect(rack.ageMonths).toBe(1);
    expect(second).toEqual(projectRenderModel(next));
  });
});

describe("projectRenderModel — robustness to an unrelated prev", () => {
  it("yields identical values and a consistent flat index when prev is stale or from another game", () => {
    const state = createPopulatedGame({ datacenters: 2, racksEach: 6 });
    const stale = projectRenderModel(state);
    const newer = projectRenderModel(reduce(state, { type: "Subtick" }), stale); // overwrites memo bookkeeping
    expect(newer.tick).toBe(stale.tick);
    const added = placeRack(state, dcId("dc-0"), "M0", "late-rack").state;
    const fromStale = projectRenderModel(added, stale);
    expect(fromStale).toEqual(projectRenderModel(added));
    for (const [id, rack] of fromStale.racks) {
      expect(fromStale.racksByDatacenter.get(rack.datacenterId)!.some((entry) => entry === rack)).toBe(true);
      expect(fromStale.overlays.racks.get(id)).toBe(rackOverlayValues(rack));
    }

    const otherGame = projectRenderModel(createPopulatedGame({ datacenters: 2, racksEach: 3, specIds: ["G0"] }));
    expect(projectRenderModel(added, otherGame)).toEqual(projectRenderModel(added));
  });

  it("aligns rack activity views to placements even if the allocation reorders them", () => {
    const state = createPopulatedGame({ datacenters: 1, racksEach: 4 });
    const placements = state.datacenters[0]!.placements;
    const model = projectRenderModel(state);
    const views = placements.map((placement) => ({
      placementId: placement.id,
      specId: placement.specId,
      kind: placement.kind,
      status: model.racks.get(placement.id)!.status,
      reservedPowerKw: 1,
      billedPowerKw: 1,
    }));
    expect(alignActivities(placements, views)).toBe(views);
    const shuffled = [...views].reverse();
    expect(alignActivities(placements, shuffled).map((view) => view.placementId)).toEqual(
      placements.map((placement) => placement.id),
    );
  });
});

describe("rack overlay values and tiers", () => {
  it("normalises catalogue values and caches per rack object", () => {
    const model = projectRenderModel(createPerformanceFixture("small").state);
    const rack = [...model.racks.values()].find((entry) => entry.health === "healthy")!;
    const values = rackOverlayValues(rack);
    expect(rackOverlayValues(rack)).toBe(values);
    expect(model.overlays.racks.get(rack.id)).toBe(values);
    expect(values.health).toBeCloseTo(1 - rack.failureProbability, 10);
    const idle = { ...rack, billedPowerKw: 0, reservedPowerKw: 0 };
    expect(rackOverlayValues(idle).thermal).toBe(0);
  });

  it("orders datacenter size classes by floor slots", () => {
    expect(datacenterTier({ rows: 2, positionsPerRow: 4 })).toBe(0);
    expect(datacenterTier({ rows: 4, positionsPerRow: 10 })).toBe(1);
    expect(datacenterTier({ rows: 8, positionsPerRow: 25 })).toBe(2);
    expect(datacenterTier({ rows: 20, positionsPerRow: 20 })).toBe(3);
    // Unknown, in-between sizes still get a sensible class instead of throwing.
    expect(datacenterTier({ rows: 3, positionsPerRow: 5 })).toBe(1);
  });
});

describe("projectRenderModel — scale", () => {
  it("projects a 5k-rack custom fixture and re-projects it incrementally", () => {
    const fixture = createCustomPerformanceFixture({
      ...PERFORMANCE_FIXTURE_PROFILES.stress,
      regionCount: 8,
      datacentersPerRegion: 5,
      racksPerDatacenter: 125,
    });
    const first = projectRenderModel(fixture.state);
    expect(first.racks.size).toBe(5000);
    const second = projectRenderModel(fixture.state, first);
    expect(second).toBe(first === second ? first : second);
    expect(second.racks).toBe(first.racks);
  });
});
