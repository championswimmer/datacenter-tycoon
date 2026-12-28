import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { DATACENTER_CATALOG, RACK_CATALOG, newGame, reduce, SAVE_VERSION, serialize, type DatacenterId, type RackPlacementId } from "@datacenter-tycoon/game-logic";

import {
	createInitialVerifiedRunState,
	DEFAULT_VERIFIED_RUN_MAX_TICK_DELTA,
} from "../online/verified-run.js";
import { assertSaveNotOutdated, createNewGameSession, GamePersistence, loadGameSession, loadOrInit } from "./persist.js";

const datacenterId = (value: string): DatacenterId => value as DatacenterId;
const rackPlacementId = (value: string): RackPlacementId => value as RackPlacementId;

function createTempSavePath(): string {
	const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "dct-cli-persist-"));
	return path.join(tempDirectory, "save.json");
}

function createState(seed: number) {
	let state = loadOrInit("/path/that/does/not/exist.json", seed);
	const firstRegionId = state.map.regions[0]!.id;
	state = reduce(state, {
		type: "BuildDatacenter",
		specId: DATACENTER_CATALOG.garage.id,
		dcId: datacenterId("dc-1"),
		regionId: firstRegionId,
	});
	state = reduce(state, {
		type: "PlaceRack",
		dcId: datacenterId("dc-1"),
		specId: RACK_CATALOG.C1.id,
		row: 0,
		position: 0,
		placementId: rackPlacementId("rp-1"),
	});
	return reduce(state, { type: "Tick" });
}

test("loadOrInit returns a new game when no savefile exists", () => {
	const savePath = createTempSavePath();
	const state = loadOrInit(savePath, 123);

	assert.equal(state.seed, 123);
	assert.equal(state.tick, 0);
	assert.equal(state.contractMarket.length > 0, true);
});

test("GamePersistence flushSync round-trips state through the savefile", () => {
	const savePath = createTempSavePath();
	const originalState = createState(42);
	const persistence = new GamePersistence({ savePath });

	persistence.flushSync(originalState, createInitialVerifiedRunState(originalState));

	const reloadedState = loadOrInit(savePath, 999);
	assert.deepEqual(reloadedState, originalState);
	assert.equal(fs.existsSync(`${savePath}.tmp`), false);
});

test("GamePersistence scheduleAutosave debounces writes and persists the latest snapshot", async () => {
	const savePath = createTempSavePath();
	const persistence = new GamePersistence({ savePath, debounceMs: 20 });
	const firstState = createState(1);
	const secondState = reduce(createState(2), { type: "Tick" });

	persistence.scheduleAutosave(firstState, createInitialVerifiedRunState(firstState));
	persistence.scheduleAutosave(secondState, createInitialVerifiedRunState(secondState));

	await sleep(50);
	await persistence.waitForPendingFlush();

	const reloadedState = loadOrInit(savePath, 999);
	assert.deepEqual(reloadedState, secondState);
});

test("loadGameSession preserves verification metadata alongside the state", () => {
	const savePath = createTempSavePath();
	const state = createState(7);
	const verification = {
		...createInitialVerifiedRunState(state, { onlineEligible: true }),
		pendingActions: [{ type: "Tick" }],
	};
	const persistence = new GamePersistence({ savePath });

	persistence.flushSync(state, verification);

	const reloaded = loadGameSession(savePath, 999);
	assert.deepEqual(reloaded.state, state);
	assert.deepEqual(reloaded.verification, verification);
});

test("loadGameSession lifts a save's stale tick allowance to the current limit", () => {
	const savePath = createTempSavePath();
	const state = createState(7);
	const persistence = new GamePersistence({ savePath });

	persistence.flushSync(state, {
		...createInitialVerifiedRunState(state, { onlineEligible: true }),
		maxTickDelta: 5, // what saves written before the allowance was raised carry
	});

	const reloaded = loadGameSession(savePath, 999);
	assert.equal(reloaded.verification?.maxTickDelta, DEFAULT_VERIFIED_RUN_MAX_TICK_DELTA);
});

test("assertSaveNotOutdated names the fix for a save from another version and passes a current or missing one", () => {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dct-outdated-"));
	const savePath = path.join(directory, "save.json");
	try {
		assert.doesNotThrow(() => assertSaveNotOutdated(savePath));
		fs.writeFileSync(savePath, serialize(newGame(1)), "utf8");
		assert.doesNotThrow(() => assertSaveNotOutdated(savePath));
		fs.writeFileSync(savePath, JSON.stringify({ saveVersion: SAVE_VERSION - 1, state: {} }), "utf8");
		assert.throws(() => assertSaveNotOutdated(savePath), /can no longer be loaded[^]*dct new --yes/);
	} finally {
		fs.rmSync(directory, { recursive: true, force: true });
	}
});

test("a new game is ranked only when the player has an online identity", () => {
	const missing = path.join(os.tmpdir(), "dct-cli-no-such-save", "save.json");

	const ranked = loadGameSession(missing, 1, { username: "Acme" });
	assert.equal(ranked.verification?.status, "pending-genesis");
	assert.equal(ranked.verification?.genesis.clientRunId, ranked.state.gameId);
	assert.equal(ranked.state.player.name, "Acme");

	assert.equal(loadGameSession(missing, 1).verification?.status, "local-only");
});

test("logging in does not make an existing local-only save ranked", () => {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dct-cli-persist-legacy-"));
	const savePath = path.join(directory, "save.json");
	fs.writeFileSync(savePath, serialize(newGame(5)), "utf8");

	assert.equal(loadGameSession(savePath, 1, { username: "Acme" }).verification?.status, "local-only");
});

test("overlapping flushes do not trip over each other", async () => {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dct-cli-persist-overlap-"));
	const savePath = path.join(directory, "save.json");
	const persistence = new GamePersistence({ savePath });
	const { state, verification } = createNewGameSession(1);

	await Promise.all(Array.from({ length: 10 }, () => persistence.flush(state, verification)));

	assert.equal(loadOrInit(savePath, 999).gameId, state.gameId);
});
