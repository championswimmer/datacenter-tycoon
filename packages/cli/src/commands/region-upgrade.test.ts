import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { newGame, replayLeaderboardVerificationActions, type GameState } from "@datacenter-tycoon/game-logic";

import { parseArgv } from "../argv.js";
import { GameRuntime } from "../daemon/runtime.js";
import { createInitialVerifiedRunState } from "../online/verified-run.js";
import type { CommandClient } from "./common.js";
import { runBuildDatacenterCommand } from "./build-dc.js";
import { runLsCommand } from "./ls.js";
import { runRegionCommand } from "./region.js";

// Buying syncs to the leaderboard with whatever online profile is stored: keep this machine's own out of reach.
process.env.XDG_CONFIG_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "dct-region-upgrade-"));

/** The real daemon runtime (real reducer and verified-run journal) behind the command's client interface. */
function makeRuntime(startingCash = 20_000_000): GameRuntime {
	const state = newGame(1, { startingCash });
	return new GameRuntime({
		state,
		verificationState: createInitialVerifiedRunState(state, { onlineEligible: true }),
		paused: true,
	});
}

function clientFor(runtime: GameRuntime): CommandClient {
	return {
		connect: async () => undefined,
		dispatch: async (action) => ({ tick: runtime.dispatch(action).tick }),
		query: async (params) => runtime.query(params),
		control: async () => ({ ok: true }),
		close: async () => undefined,
	};
}

async function run(args: string[], runtime: GameRuntime): Promise<string> {
	const printed: string[] = [];
	const original = console.log;
	console.log = (message?: unknown) => {
		printed.push(String(message ?? ""));
	};
	try {
		// `--save` points at nothing, so no stored online profile of this machine is ever read for syncing.
		await runRegionCommand(parseArgv(["region", ...args]), () => clientFor(runtime));
	} finally {
		console.log = original;
	}
	return printed.join("\n");
}

function firstRegion(state: GameState) {
	return state.map.regions[0]!;
}

test("region upgrade <id> lists every track with its next level and price", async () => {
	const runtime = makeRuntime();
	const region = firstRegion(runtime.getSnapshot());
	const out = await run(["upgrade", region.code.toLowerCase()], runtime);

	assert.match(out, new RegExp(`=== Region upgrades: ${region.id} ===`));
	assert.match(out, /Grid expansion \[gridCapacity\] 0\/3: Not purchased/);
	assert.match(out, /Power tariff \[powerTariff\] 0\/3/);
	assert.match(out, /next: Carrier hotel, \$400,000 → 10% off bandwidth bills/);
});

test("region upgrade without an id summarises every region, also as JSON", async () => {
	const runtime = makeRuntime();
	const { regions } = runtime.getSnapshot().map;

	const out = await run(["upgrade"], runtime);
	for (const region of regions) {
		assert.match(out, new RegExp(`${region.id}\\s+\\$[\\d.]+/kWh  Grid expansion 0/3`));
	}

	const parsed = JSON.parse(await run(["upgrade", "--json"], runtime));
	assert.equal(parsed.data.regions.length, regions.length);
	assert.equal(parsed.data.regions[0].upgrades.length, 3);
});

test("region upgrade apply buys the next level, charges cash and journals a replayable action", async () => {
	const runtime = makeRuntime();
	const before = runtime.getSnapshot();
	const region = firstRegion(before);

	const out = await run(["upgrade", "apply", region.id, "powerTariff"], runtime);
	await run(["upgrade", "apply", region.city, "powerTariff", "2"], runtime);
	await run(["upgrade", "apply", region.id, "gridCapacity"], runtime);

	assert.match(out, new RegExp(`^Bought Industrial tariff \\(Power tariff 1/3\\) in ${region.id} for \\$300,000`));

	const after = runtime.getSnapshot();
	assert.deepEqual(firstRegion(after).upgrades, { powerTariff: 2, gridCapacity: 1 });
	assert.equal(after.player.cash, before.player.cash - 300_000 - 700_000 - 600_000);
	assert.equal(firstRegion(after).totalPowerAvailable, region.totalPowerAvailable + 1_000);
	assert.ok(firstRegion(after).powerCostPerKwh < region.powerCostPerKwh);

	const { pendingActions } = runtime.getVerificationState();
	assert.deepEqual(pendingActions[0], { type: "UpgradeRegion", regionId: region.id, trackId: "powerTariff", targetLevel: 1 });
	assert.equal(pendingActions.length, 3);
	const replayed = replayLeaderboardVerificationActions(before, pendingActions).state;
	assert.deepEqual(replayed.map.regions, after.map.regions);
	assert.equal(replayed.player.cash, after.player.cash);
});

test("region upgrade apply --json reports what was bought", async () => {
	const runtime = makeRuntime();
	const region = firstRegion(runtime.getSnapshot());

	const parsed = JSON.parse(await run(["upgrade", "apply", region.id, "carrierPeering", "--json"], runtime));

	assert.equal(parsed.ok, true);
	assert.equal(parsed.data.trackId, "carrierPeering");
	assert.equal(parsed.data.level, 1);
	assert.equal(parsed.data.capexCost, 400_000);
	assert.equal(parsed.data.cash, runtime.getSnapshot().player.cash);
});

test("region upgrade apply rejects bad input with a code and changes nothing", async () => {
	const runtime = makeRuntime();
	const region = firstRegion(runtime.getSnapshot());
	const rejects = async (args: string[], message: RegExp, code?: string) => {
		const before = runtime.getSnapshot();
		await assert.rejects(
			() => run(["upgrade", "apply", ...args], runtime),
			(error: Error & { data?: { code?: string } }) => {
				assert.match(error.message, message);
				assert.equal(error.data?.code, code);
				return true;
			},
		);
		assert.equal(runtime.getSnapshot(), before);
	};

	await rejects(["atlantis", "powerTariff"], /Unknown region: atlantis\. Known regions: /, "unknown_region");
	await rejects([region.id, "toString"], /Unknown region upgrade: toString\. Tracks: gridCapacity, powerTariff, carrierPeering/, "unknown_track");
	// A level that is not the next one is the reducer's call.
	await rejects([region.id, "powerTariff", "3"], /level 3 cannot be bought/, "invalid_level");
	await rejects([region.id, "powerTariff", "1.5"], /Invalid level: 1\.5/);
	await rejects([region.id], /Missing argument at position 3/);

	for (let level = 1; level <= 3; level += 1) {
		await run(["upgrade", "apply", region.id, "powerTariff"], runtime);
	}
	await rejects([region.id, "powerTariff"], /Power tariff is already at its highest level/, "max_level");
	assert.match(await run(["upgrade", region.id], runtime), /Power tariff \[powerTariff\] 3\/3: 20% off power.*\n {4}next: MAXED/);
});

test("region upgrade apply refuses when cash is short", async () => {
	const runtime = makeRuntime(1_000);
	const region = firstRegion(runtime.getSnapshot());

	assert.match(await run(["upgrade", region.id], runtime), /\$400,000 \(not enough cash\)/);
	await assert.rejects(
		() => run(["upgrade", "apply", region.id, "carrierPeering"], runtime),
		/Not enough cash for Carrier hotel: it costs \$400,000, you have \$1,000/,
	);
	assert.equal(runtime.getSnapshot().player.cash, 1_000);
	assert.equal(runtime.getVerificationState().pendingActions.length, 0);
});

test("region lots shows the region's live utilities and upgrade levels", async () => {
	const runtime = makeRuntime();
	const region = firstRegion(runtime.getSnapshot());
	await run(["upgrade", "apply", region.id, "gridCapacity"], runtime);

	const out = await run(["lots", region.id], runtime);
	assert.match(out, new RegExp(`grid 0/${(region.totalPowerAvailable + 1_000).toLocaleString("en-US")} kW in use`));
	assert.match(out, /Upgrades: Grid expansion 1\/3 · Power tariff 0\/3 · Carrier peering 0\/3/);

	const parsed = JSON.parse(await run(["lots", region.id, "--json"], runtime));
	assert.equal(parsed.data.upgrades[0].level, 1);
	assert.equal(parsed.data.totalPowerAvailableKw, region.totalPowerAvailable + 1_000);
});

test("dc build and ls datacenters report the upgraded region", async () => {
	const runtime = makeRuntime();
	const region = firstRegion(runtime.getSnapshot());
	await run(["upgrade", "apply", region.id, "powerTariff"], runtime);
	await run(["upgrade", "apply", region.id, "carrierPeering"], runtime);
	const price = firstRegion(runtime.getSnapshot()).powerCostPerKwh.toFixed(3);

	const printed: string[] = [];
	const original = console.log;
	console.log = (message?: unknown) => {
		printed.push(String(message ?? ""));
	};
	try {
		await runBuildDatacenterCommand(parseArgv(["build-dc", "garage", "--id", "dc-1", "--region", region.id]), () => clientFor(runtime));
		await runLsCommand(parseArgv(["ls", "datacenters"]), () => clientFor(runtime));
	} finally {
		console.log = original;
	}

	assert.match(printed[0]!, new RegExp(`Power \\$${price}/kWh`));
	assert.match(
		printed[1]!,
		/Region upgrades: Power tariff 1\/3 \(8% off power, \$[\d.]+\/kWh\) · Carrier peering 1\/3 \(10% off bandwidth bills\)/,
	);
});
