import assert from "node:assert/strict";
import test from "node:test";

import { DATACENTER_CATALOG } from "../catalog/datacenters.js";
import { regionLotAutoPickOrder } from "../entities/region-grid.js";
import { canBuildInRegion, regionBuildBlockReason } from "../entities/region.js";
import { newGame } from "../state/newGame.js";
import { reduce } from "../state/reduce.js";
import type { DatacenterId, GameState, RegionGrid } from "../types.js";
import {
	availableRegionLots,
	datacenterLot,
	defaultLotForNewDatacenter,
	regionLotCounts,
	regionLotViews,
} from "./region-lots.js";

const dcId = (value: string): DatacenterId => value as DatacenterId;

function build(state: GameState, id: string, regionId: string, lotId?: string): GameState {
	return reduce(state, {
		type: "BuildDatacenter",
		specId: DATACENTER_CATALOG.garage.id,
		dcId: dcId(id),
		regionId: regionId as never,
		...(lotId === undefined ? {} : { lotId }),
	});
}

function withGrid(state: GameState, regionId: string, grid: RegionGrid): GameState {
	return {
		...state,
		map: { ...state.map, regions: state.map.regions.map((r) => (r.id === regionId ? { ...r, grid } : r)) },
	};
}

test("region lot queries derive occupancy from datacenters", () => {
	let state = newGame(42, { startingCash: 5_000_000 });
	const region = state.map.regions[0]!;
	const counts = regionLotCounts(state, region.id);
	assert.equal(counts.total, region.grid.lots.length);
	assert.equal(counts.occupied, 0);
	assert.equal(counts.free, counts.buildable);

	const defaultLot = defaultLotForNewDatacenter(state, region.id)!;
	assert.equal(defaultLot.id, regionLotAutoPickOrder(region.grid)[0]!.id);
	assert.equal(availableRegionLots(state, region.id)[0]!.id, defaultLot.id);

	state = build(state, "dc-a", region.id);
	assert.equal(datacenterLot(state, dcId("dc-a"))?.id, defaultLot.id);

	const views = regionLotViews(state, region.id);
	assert.equal(views.length, region.grid.lots.length);
	const occupiedView = views.find((view) => view.id === defaultLot.id)!;
	assert.equal(occupiedView.occupantDatacenterId, "dc-a");
	assert.equal(occupiedView.available, false);
	assert.equal("occupantDatacenterId" in views.find((view) => view.available)!, false);
	assert.ok(views.filter((view) => view.kind !== "buildable").every((view) => !view.available));

	const after = regionLotCounts(state, region.id);
	assert.equal(after.occupied, 1);
	assert.equal(after.free, counts.free - 1);
	assert.notEqual(defaultLotForNewDatacenter(state, region.id)?.id, defaultLot.id);
	assert.equal(availableRegionLots(state, region.id).length, after.free);
});

test("lot queries tolerate unknown regions and datacenters", () => {
	const state = newGame(42);
	assert.deepEqual(regionLotViews(state, "nowhere" as never), []);
	assert.deepEqual(availableRegionLots(state, "nowhere" as never), []);
	assert.deepEqual(regionLotCounts(state, "nowhere" as never), { total: 0, buildable: 0, occupied: 0, free: 0 });
	assert.equal(defaultLotForNewDatacenter(state, "nowhere" as never), undefined);
	assert.equal(datacenterLot(state, dcId("nope")), undefined);
});

test("canBuildInRegion and regionBuildBlockReason report a full region", () => {
	let state = newGame(42, { startingCash: 5_000_000 });
	const region = state.map.regions[0]!;
	const grid: RegionGrid = {
		cols: 2,
		rows: 1,
		lots: [
			{ id: `${region.id}:0:0`, col: 0, row: 0, kind: "power_station" },
			{ id: `${region.id}:1:0`, col: 1, row: 0, kind: "buildable" },
		],
	};
	state = withGrid(state, region.id, grid);
	const garage = DATACENTER_CATALOG.garage;
	assert.equal(canBuildInRegion(state.map.regions[0]!, garage, state.datacenters), true);
	assert.equal(regionBuildBlockReason(state.map.regions[0]!, garage, state.datacenters), null);

	state = build(state, "dc-only", region.id);
	const full = state.map.regions[0]!;
	assert.equal(canBuildInRegion(full, garage, state.datacenters), false);
	assert.equal(regionBuildBlockReason(full, garage, state.datacenters), "no_free_lots");
	assert.equal(defaultLotForNewDatacenter(state, region.id), undefined);
});
