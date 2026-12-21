import assert from "node:assert/strict";
import test from "node:test";

import { DATACENTER_CATALOG } from "../catalog/datacenters.js";
import { regionLotAutoPickOrder } from "../entities/region-grid.js";
import type { DatacenterId, GameState, RegionGrid } from "../types.js";
import { newGame } from "./newGame.js";
import { reduce, type Action } from "./reduce.js";
import { ensureRegionLots } from "./region-lots.js";

const dcId = (value: string): DatacenterId => value as DatacenterId;

function buildAction(id: string, regionId: string, lotId?: string): Action {
	return {
		type: "BuildDatacenter",
		specId: DATACENTER_CATALOG.garage.id,
		dcId: dcId(id),
		regionId: regionId as never,
		...(lotId === undefined ? {} : { lotId }),
	};
}

function errorCode(action: () => unknown): string | undefined {
	try {
		action();
	} catch (error) {
		return ((error as { data?: { code?: string } }).data ?? {}).code;
	}
	return "did-not-throw";
}

const freshState = (): GameState => newGame(42, { startingCash: 50_000_000 });

test("BuildDatacenter without lotId auto-picks lots in order, one per datacenter", () => {
	let state = freshState();
	const region = state.map.regions[0]!;
	const order = regionLotAutoPickOrder(region.grid);
	for (let index = 0; index < 5; index += 1) {
		state = reduce(state, buildAction(`dc-${index}`, region.id));
		assert.equal(state.datacenters[index]!.lotId, order[index]!.id);
	}
	// Different region: independent order, independent occupancy.
	const other = state.map.regions[1]!;
	state = reduce(state, buildAction("dc-other", other.id));
	assert.equal(state.datacenters.at(-1)!.lotId, regionLotAutoPickOrder(other.grid)[0]!.id);
});

test("BuildDatacenter honours an explicit lotId and never writes lotId: undefined", () => {
	const state = freshState();
	const region = state.map.regions[0]!;
	const order = regionLotAutoPickOrder(region.grid);
	const chosen = order[order.length - 1]!;
	const built = reduce(state, buildAction("dc-pick", region.id, chosen.id));
	assert.equal(built.datacenters[0]!.lotId, chosen.id);
	assert.ok(Object.values(built.datacenters[0]!).every((value) => value !== undefined));
	// The default pick is unaffected by an out-of-order manual pick.
	const next = reduce(built, buildAction("dc-next", region.id));
	assert.equal(next.datacenters[1]!.lotId, order[0]!.id);
	// An explicit `lotId: undefined` behaves like omission and is not persisted as undefined.
	const viaUndefined = reduce(state, { ...buildAction("dc-u", region.id), lotId: undefined });
	assert.equal(viaUndefined.datacenters[0]!.lotId, order[0]!.id);
});

test("BuildDatacenter rejects bad lots with stable error codes and leaves state untouched", () => {
	let state = freshState();
	const region = state.map.regions[0]!;
	const other = state.map.regions[1]!;
	const infrastructure = region.grid.lots.find((lot) => lot.kind === "power_station")!;
	const free = regionLotAutoPickOrder(region.grid)[0]!;
	state = reduce(state, buildAction("dc-1", region.id, free.id));

	assert.equal(errorCode(() => reduce(state, buildAction("dc-2", region.id, "us_east:99:99"))), "lot_not_found");
	// A lot of another region is "not found" in this one.
	assert.equal(
		errorCode(() => reduce(state, buildAction("dc-2", region.id, regionLotAutoPickOrder(other.grid)[0]!.id))),
		"lot_not_found",
	);
	assert.equal(errorCode(() => reduce(state, buildAction("dc-2", region.id, infrastructure.id))), "lot_not_buildable");
	assert.equal(errorCode(() => reduce(state, buildAction("dc-2", region.id, free.id))), "lot_occupied");

	const error = (() => {
		try {
			reduce(state, buildAction("dc-2", region.id, free.id));
		} catch (caught) {
			return caught as Error & { data: Record<string, unknown> };
		}
		throw new Error("expected throw");
	})();
	assert.deepEqual(error.data, { code: "lot_occupied", regionId: region.id, lotId: free.id });
	assert.equal(state.datacenters.length, 1);
	assert.equal(state.player.cash, 50_000_000 - DATACENTER_CATALOG.garage.capexCost);
});

test("BuildDatacenter throws region_full once every buildable lot is taken", () => {
	let state = freshState();
	const region = state.map.regions[0]!;
	const grid: RegionGrid = {
		cols: 3,
		rows: 1,
		lots: [
			{ id: `${region.id}:0:0`, col: 0, row: 0, kind: "power_station" },
			{ id: `${region.id}:1:0`, col: 1, row: 0, kind: "buildable" },
			{ id: `${region.id}:2:0`, col: 2, row: 0, kind: "buildable" },
		],
	};
	state = { ...state, map: { ...state.map, regions: state.map.regions.map((r, i) => (i === 0 ? { ...r, grid } : r)) } };
	state = reduce(state, buildAction("dc-1", region.id));
	state = reduce(state, buildAction("dc-2", region.id));
	assert.deepEqual(
		state.datacenters.map((dc) => dc.lotId),
		[`${region.id}:1:0`, `${region.id}:2:0`],
	);
	assert.equal(errorCode(() => reduce(state, buildAction("dc-3", region.id))), "region_full");
	assert.equal(errorCode(() => reduce(state, buildAction("dc-3", region.id, `${region.id}:1:0`))), "lot_occupied");
});

test("lot errors do not mask the existing power/staff and duplicate-id errors", () => {
	const state = freshState();
	const region = state.map.regions[0]!;
	const built = reduce(state, buildAction("dc-1", region.id));
	assert.throws(() => reduce(built, buildAction("dc-1", region.id)), { message: /already exists/ });
	const starved = {
		...state,
		map: { ...state.map, regions: state.map.regions.map((r, i) => (i === 0 ? { ...r, totalPowerAvailable: 1 } : r)) },
	};
	assert.throws(() => reduce(starved, buildAction("dc-1", region.id)), { message: /Insufficient power or staff/ });
});

test("a built state round-trips through JSON unchanged", () => {
	const state = reduce(freshState(), buildAction("dc-1", "us_east"));
	assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
});

test("BuildDatacenter on a pre-lot state (no grids, no lotIds) attaches lots first, matching a modern replay", () => {
	const modern = reduce(reduce(freshState(), buildAction("dc-1", "us_east")), buildAction("dc-2", "us_east"));
	// Strip what a pre-v15 stored state (e.g. a server-side verified-run state) would not have.
	const legacy = JSON.parse(JSON.stringify(modern)) as GameState;
	for (const region of legacy.map.regions) {
		delete (region as { grid?: unknown }).grid;
	}
	for (const datacenter of legacy.datacenters) {
		delete (datacenter as { lotId?: string }).lotId;
	}

	const fromLegacy = reduce(legacy, buildAction("dc-3", "us_east"));
	const fromModern = reduce(modern, buildAction("dc-3", "us_east"));
	assert.deepEqual(fromLegacy.datacenters.map((dc) => dc.lotId), fromModern.datacenters.map((dc) => dc.lotId));
	assert.deepEqual(fromLegacy.map, fromModern.map);
	// A state that already has lots is returned untouched by ensureRegionLots.
	assert.equal(ensureRegionLots(modern), modern);
});
