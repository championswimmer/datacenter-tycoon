import assert from "node:assert/strict";
import test from "node:test";

import { parseArgv } from "../argv.js";
import type { Action, GameState } from "@datacenter-tycoon/game-logic";
import { REGION_CATALOG, defaultLotForNewDatacenter, newGame, reduce, regionLotViews } from "@datacenter-tycoon/game-logic";
import type { CommandClient } from "./common.js";
import { runAddRackCommand, runBuildDatacenterCommand, runMoveRackCommand, runRemoveRackCommand } from "./build-dc.js";

function createFakeClient(actions: Action[]): CommandClient {
	return {
		connect: async () => undefined,
		dispatch: async (action) => {
			actions.push(action);
			return { tick: 0 };
		},
		query: async () => ({ kind: "status", tick: 0 }),
		control: async () => ({ ok: true }),
		close: async () => undefined,
	};
}

const FIRST_REGION = Object.values(REGION_CATALOG)[0]!;
const FIRST_REGION_ID = FIRST_REGION.id;

test("runBuildDatacenterCommand dispatches BuildDatacenter and honors --id", async () => {
	const actions: Action[] = [];
	await runBuildDatacenterCommand(parseArgv(["build-dc", "garage", "--id", "dc-custom", "--quiet"]), () => createFakeClient(actions));

	assert.deepEqual(actions, [{ type: "BuildDatacenter", specId: "garage", dcId: "dc-custom", regionId: FIRST_REGION_ID }]);
});

test("runBuildDatacenterCommand prints region label in text output", async () => {
	const actions: Action[] = [];
	const printed: string[] = [];
	const originalConsoleLog = console.log;
	console.log = (message?: unknown) => {
		printed.push(String(message ?? ""));
	};

	try {
		await runBuildDatacenterCommand(parseArgv(["build-dc", "garage", "--id", "dc-custom"]), () => createFakeClient(actions));
	} finally {
		console.log = originalConsoleLog;
	}

	assert.deepEqual(actions, [{ type: "BuildDatacenter", specId: "garage", dcId: "dc-custom", regionId: FIRST_REGION_ID }]);
	assert.match(printed[0] ?? "", new RegExp(`Built datacenter dc-custom in ${FIRST_REGION.code} .* ${FIRST_REGION.name}`));
	assert.match(printed[0] ?? "", new RegExp(`Power \\\$${FIRST_REGION.powerCostPerKwh.toFixed(3).replace(".", "\\.")}/kWh`));
	assert.match(printed[0] ?? "", /Labor \$[\d,]+\/mo/);
});

test("runBuildDatacenterCommand prints json output when --json is set", async () => {
	const actions: Action[] = [];
	const printed: string[] = [];
	const originalConsoleLog = console.log;
	console.log = (message?: unknown) => {
		printed.push(String(message ?? ""));
	};

	try {
		await runBuildDatacenterCommand(parseArgv(["build-dc", "garage", "--id", "dc-custom", "--json"]), () => createFakeClient(actions));
	} finally {
		console.log = originalConsoleLog;
	}

	assert.deepEqual(actions, [{ type: "BuildDatacenter", specId: "garage", dcId: "dc-custom", regionId: FIRST_REGION_ID }]);
	assert.deepEqual(JSON.parse(printed[0] ?? "{}"), {
		ok: true,
		data: {
			dcId: "dc-custom",
			specId: "garage",
			region: FIRST_REGION_ID,
			regionCode: FIRST_REGION.code,
			regionCity: FIRST_REGION.city,
			regionName: FIRST_REGION.name,
			regionLabel: `${FIRST_REGION.code} · ${FIRST_REGION.city} · ${FIRST_REGION.name}`,
			powerCostPerKwh: FIRST_REGION.powerCostPerKwh,
			staffWagePerMonth: FIRST_REGION.staffWage,
		},
	});
});

test("runAddRackCommand dispatches PlaceRack with numeric coordinates", async () => {
	const actions: Action[] = [];
	await runAddRackCommand(parseArgv(["add-rack", "dc-1", "0", "2", "C1", "--id", "rp-1", "--quiet"]), () => createFakeClient(actions));

	assert.deepEqual(actions, [
		{ type: "PlaceRack", dcId: "dc-1", specId: "C1", row: 0, position: 2, placementId: "rp-1" },
	]);
});

test("runRemoveRackCommand dispatches RemoveRack", async () => {
	const actions: Action[] = [];
	await runRemoveRackCommand(parseArgv(["remove-rack", "dc-1", "rp-1", "--quiet"]), () => createFakeClient(actions));

	assert.deepEqual(actions, [{ type: "RemoveRack", dcId: "dc-1", placementId: "rp-1" }]);
});

test("runMoveRackCommand dispatches MoveRack with all arguments", async () => {
	const actions: Action[] = [];
	await runMoveRackCommand(parseArgv(["move-rack", "dc-1", "rp-1", "dc-2", "1", "3", "--quiet"]), () => createFakeClient(actions));

	assert.deepEqual(actions, [
		{ type: "MoveRack", dcId: "dc-1", placementId: "rp-1", targetDcId: "dc-2", row: 1, position: 3 },
	]);
});

test("runMoveRackCommand throws on missing arguments", async () => {
	const actions: Action[] = [];
	await assert.rejects(
		() => runMoveRackCommand(parseArgv(["move-rack", "dc-1", "rp-1", "--quiet"]), () => createFakeClient(actions)),
		{ message: /racks move <dcId> <placementId> <targetDcId> <row> <position>/ },
	);
});

test("runMoveRackCommand throws on invalid row", async () => {
	const actions: Action[] = [];
	await assert.rejects(
		() => runMoveRackCommand(parseArgv(["move-rack", "dc-1", "rp-1", "dc-2", "abc", "0", "--quiet"]), () => createFakeClient(actions)),
		{ message: /Invalid row: abc/ },
	);
});

test("runMoveRackCommand throws on invalid position", async () => {
	const actions: Action[] = [];
	await assert.rejects(
		() => runMoveRackCommand(parseArgv(["move-rack", "dc-1", "rp-1", "dc-2", "0", "abc", "--quiet"]), () => createFakeClient(actions)),
		{ message: /Invalid position: abc/ },
	);
});

// ---- region lots (--lot) ----

function captureLog(): { printed: string[]; restore: () => void } {
	const printed: string[] = [];
	const original = console.log;
	console.log = (message?: unknown) => {
		printed.push(String(message ?? ""));
	};
	return { printed, restore: () => { console.log = original; } };
}

/** A fake daemon that runs the real reducer, so lot rules and error data are the game-logic ones. */
function createReducerClient(initial: GameState, actions: Action[]): CommandClient {
	let state = initial;
	return {
		connect: async () => undefined,
		dispatch: async (action) => {
			actions.push(action);
			state = reduce(state, action);
			return { tick: state.tick };
		},
		query: async () => state,
		control: async () => ({ ok: true }),
		close: async () => undefined,
	};
}

function richGame(): GameState {
	return newGame(1, { startingCash: 9_000_000 });
}

function firstBuildableLot(state: GameState, regionId: string) {
	return regionLotViews(state, regionId as never).find((lot) => lot.kind === "buildable")!;
}

test("runBuildDatacenterCommand omits lotId unless --lot is passed (replay chains stay unchanged)", async () => {
	const actions: Action[] = [];
	await runBuildDatacenterCommand(parseArgv(["build-dc", "garage", "--id", "dc-a", "--quiet"]), () => createReducerClient(richGame(), actions));

	assert.equal(actions.length, 1);
	assert.equal("lotId" in actions[0]!, false);
});

test("runBuildDatacenterCommand --lot accepts a full lot id and infers the region from it", async () => {
	const state = richGame();
	const region = state.map.regions[1]!;
	const lot = firstBuildableLot(state, region.id);
	const actions: Action[] = [];
	const log = captureLog();
	try {
		await runBuildDatacenterCommand(parseArgv(["build-dc", "garage", "--id", "dc-a", "--lot", lot.id, "--json"]), () => createReducerClient(state, actions));
	} finally {
		log.restore();
	}

	assert.deepEqual(actions, [{ type: "BuildDatacenter", specId: "garage", dcId: "dc-a", regionId: region.id, lotId: lot.id }]);
	const data = JSON.parse(log.printed[0]!).data;
	assert.equal(data.region, region.id);
	assert.equal(data.lotId, lot.id);
	assert.equal(data.lotCol, lot.col);
	assert.equal(data.lotRow, lot.row);
});

test("runBuildDatacenterCommand --lot col,row resolves against the chosen region", async () => {
	const state = richGame();
	const region = state.map.regions[0]!;
	const lot = firstBuildableLot(state, region.id);
	const actions: Action[] = [];
	const log = captureLog();
	try {
		await runBuildDatacenterCommand(
			parseArgv(["build-dc", "garage", "--id", "dc-a", "--region", region.id, "--lot", `${lot.col},${lot.row}`]),
			() => createReducerClient(state, actions),
		);
	} finally {
		log.restore();
	}

	assert.deepEqual(actions, [{ type: "BuildDatacenter", specId: "garage", dcId: "dc-a", regionId: region.id, lotId: lot.id }]);
	assert.match(log.printed[0] ?? "", new RegExp(`on lot ${lot.col},${lot.row}`));
});

test("runBuildDatacenterCommand reports the auto-picked lot in json without sending lotId", async () => {
	const state = richGame();
	const actions: Action[] = [];
	const log = captureLog();
	try {
		await runBuildDatacenterCommand(parseArgv(["build-dc", "garage", "--id", "dc-a", "--json"]), () => createReducerClient(state, actions));
	} finally {
		log.restore();
	}

	assert.equal("lotId" in actions[0]!, false);
	const data = JSON.parse(log.printed[0]!).data;
	const expected = defaultLotForNewDatacenter(state, state.map.regions[0]!.id)!;
	assert.equal(data.lotId, expected.id);
	assert.equal(data.lotCol, expected.col);
	assert.equal(data.lotRow, expected.row);
});

test("runBuildDatacenterCommand rejects malformed --lot values before dispatching", async () => {
	const actions: Action[] = [];
	for (const bad of ["abc", "3", "3,x", "-1,2"]) {
		await assert.rejects(
			() => runBuildDatacenterCommand(parseArgv(["build-dc", "garage", `--lot=${bad}`]), () => createReducerClient(richGame(), actions)),
			{ message: /Invalid --lot value/ },
		);
	}
	await assert.rejects(
		() => runBuildDatacenterCommand(parseArgv(["build-dc", "garage", "--lot"]), () => createReducerClient(richGame(), actions)),
		{ message: /--lot needs a value/ },
	);
	assert.deepEqual(actions, []);
});

test("runBuildDatacenterCommand rejects a lot id from another region", async () => {
	const state = richGame();
	const [first, second] = state.map.regions;
	const actions: Action[] = [];
	await assert.rejects(
		() => runBuildDatacenterCommand(
			parseArgv(["build-dc", "garage", "--region", first!.id, "--lot", `${second!.id}:0:0`]),
			() => createReducerClient(state, actions),
		),
		{ message: new RegExp(`belongs to region ${second!.id}, not ${first!.id}`) },
	);
	assert.deepEqual(actions, []);
});

test("runBuildDatacenterCommand preflight maps lot problems to friendly errors carrying the reducer's codes", async () => {
	const state = richGame();
	const region = state.map.regions[0]!;
	const infra = region.grid.lots.find((lot) => lot.kind !== "buildable")!;
	const buildable = firstBuildableLot(state, region.id);
	const actions: Action[] = [];

	const run = (lot: string, game = state) =>
		runBuildDatacenterCommand(parseArgv(["build-dc", "garage", "--id", "dc-x", "--region", region.id, "--lot", lot]), () => createReducerClient(game, actions));

	await assert.rejects(() => run("99,99"), (error: Error & { data?: { code?: string } }) => {
		assert.equal(error.data?.code, "lot_not_found");
		assert.match(error.message, /does not exist/);
		assert.match(error.message, /grid is cols 0-\d+, rows 0-\d+/);
		return true;
	});
	await assert.rejects(() => run(`${infra.col},${infra.row}`), (error: Error & { data?: { code?: string } }) => {
		assert.equal(error.data?.code, "lot_not_buildable");
		assert.match(error.message, /reserved for regional infrastructure/);
		return true;
	});

	const occupiedGame = reduce(state, { type: "BuildDatacenter", specId: "garage" as never, dcId: "dc-1" as never, regionId: region.id, lotId: buildable.id });
	await assert.rejects(() => run(`${buildable.col},${buildable.row}`, occupiedGame), (error: Error & { data?: { code?: string } }) => {
		assert.equal(error.data?.code, "lot_occupied");
		assert.match(error.message, /already occupied by dc-1/);
		return true;
	});
	assert.deepEqual(actions, [], "preflight failures never reach the reducer");
});

test("runBuildDatacenterCommand lets the reducer decide when the daemon snapshot is unavailable", async () => {
	const actions: Action[] = [];
	await runBuildDatacenterCommand(parseArgv(["build-dc", "garage", "--id", "dc-a", "--region", FIRST_REGION_ID, "--lot", "2,3", "--quiet"]), () => createFakeClient(actions));

	assert.deepEqual(actions, [{ type: "BuildDatacenter", specId: "garage", dcId: "dc-a", regionId: FIRST_REGION_ID, lotId: `${FIRST_REGION_ID}:2:3` }]);
});
