import assert from "node:assert/strict";
import test from "node:test";

import { DATACENTER_CATALOG, newGame, reduce, regionLotCounts, regionLotViews, type GameState } from "@datacenter-tycoon/game-logic";

import { parseArgv } from "../argv.js";
import type { CommandClient } from "./common.js";
import { runRegionCommand } from "./region.js";

function clientFor(state: GameState): CommandClient {
	return {
		connect: async () => undefined,
		dispatch: async () => ({ tick: 0 }),
		query: async () => state,
		control: async () => ({ ok: true }),
		close: async () => undefined,
	};
}

function gameWithDatacenters(): GameState {
	let state = newGame(1, { startingCash: 9_000_000 });
	const region = state.map.regions[0]!;
	state = reduce(state, { type: "BuildDatacenter", specId: DATACENTER_CATALOG.garage.id, dcId: "dc-1" as never, regionId: region.id });
	state = reduce(state, { type: "BuildDatacenter", specId: DATACENTER_CATALOG.garage.id, dcId: "dc-a1b2c3d4" as never, regionId: region.id });
	return state;
}

async function run(args: string[], state: GameState): Promise<string> {
	const printed: string[] = [];
	const original = console.log;
	console.log = (message?: unknown) => {
		printed.push(String(message ?? ""));
	};
	try {
		await runRegionCommand(parseArgv(["region", ...args]), () => clientFor(state));
	} finally {
		console.log = original;
	}
	return printed.join("\n");
}

test("region lots <id> draws the site plan with roads, infrastructure letters, occupants, legend and counts", async () => {
	const state = gameWithDatacenters();
	const region = state.map.regions[0]!;
	const out = await run(["lots", region.id], state);
	const counts = regionLotCounts(state, region.id);

	assert.match(out, new RegExp(`${region.code} · ${region.city} · ${region.name} \\(${region.id}\\) — ${region.grid.cols}×${region.grid.rows} lots`));
	assert.match(out, /┌[─┬]+┐/, "top road");
	assert.match(out, /├[─┼]+┤/, "inner roads");
	assert.match(out, /└[─┴]+┘/, "bottom road");
	assert.match(out, /│  P  │|│  P  $/m, "power station letter");
	assert.match(out, /dc-1 /, "short id in its lot");
	assert.match(out, /a1b2c/, "long id truncated in its lot");
	assert.match(out, /·/, "free lots");
	assert.match(out, /Legend: P power station/);
	assert.match(out, new RegExp(`Lots: ${counts.buildable} buildable · 2 occupied · ${counts.free} free \\(${counts.total} total`));
	assert.match(out, /dc-a1b2c3d4 · .* @ \d+,\d+ \(.*:\d+:\d+\)/, "legend maps short ids back to full ids and lots");
	assert.match(out, /Next auto-pick: \d+,\d+/);
	assert.equal(counts.occupied, 2);
});

test("region lots places each occupant on its own lot and every infrastructure kind has its letter", async () => {
	const state = gameWithDatacenters();
	const region = state.map.regions[0]!;
	const out = await run(["lots", region.id.toUpperCase()], state);
	const rows = out.split("\n").filter((line) => /^\d+\s+│/.test(line));
	assert.equal(rows.length, region.grid.rows);

	for (const view of regionLotViews(state, region.id)) {
		const cells = rows[view.row]!.split("│").slice(1, -1);
		const cell = cells[view.col]!.trim();
		if (view.kind === "power_station") assert.equal(cell, "P");
		if (view.kind === "network_switch") assert.equal(cell, "N");
		if (view.kind === "substation") assert.equal(cell, "S");
		if (view.kind === "cooling_plant") assert.equal(cell, "C");
		if (view.kind === "buildable" && view.occupantDatacenterId === undefined) assert.equal(cell, "·");
		if (view.occupantDatacenterId === "dc-1") assert.equal(cell, "dc-1");
	}
});

test("region lots --ascii avoids box drawing characters", async () => {
	const state = gameWithDatacenters();
	const out = await run(["lots", state.map.regions[0]!.id, "--ascii"], state);

	assert.doesNotMatch(out, /[─│┌┐└┘├┤┬┴┼■]/);
	assert.doesNotMatch(out.split("\n").filter((line) => /^\d+\s+\|/.test(line)).join("\n"), /·/, "grid cells use ASCII glyphs");
	assert.match(out, /\+-----\+/);
});

test("region lots --json returns regionLotViews and counts", async () => {
	const state = gameWithDatacenters();
	const region = state.map.regions[0]!;
	const parsed = JSON.parse(await run(["lots", region.code.toLowerCase(), "--json"], state));

	assert.equal(parsed.ok, true);
	assert.equal(parsed.data.regionId, region.id);
	assert.deepEqual(parsed.data.grid, { cols: region.grid.cols, rows: region.grid.rows });
	assert.deepEqual(parsed.data.lots, JSON.parse(JSON.stringify(regionLotViews(state, region.id))));
	assert.deepEqual(parsed.data.counts, regionLotCounts(state, region.id));
	assert.equal(typeof parsed.data.defaultLotId, "string");
	const occupied = parsed.data.lots.filter((lot: { occupantDatacenterId?: string }) => lot.occupantDatacenterId);
	assert.deepEqual(occupied.map((lot: { occupantDatacenterId: string }) => lot.occupantDatacenterId).sort(), ["dc-1", "dc-a1b2c3d4"]);
});

test("region lots without an id summarises every region", async () => {
	const state = gameWithDatacenters();
	const out = await run(["lots"], state);
	for (const region of state.map.regions) {
		const counts = regionLotCounts(state, region.id);
		assert.match(out, new RegExp(`${region.id}\\s+${region.code}.*lots free ${counts.free}/${counts.buildable}`));
	}

	const parsed = JSON.parse(await run(["lots", "--json"], state));
	assert.equal(parsed.data.regions.length, state.map.regions.length);
});

test("region lots rejects unknown regions and unknown subcommands", async () => {
	const state = gameWithDatacenters();
	await assert.rejects(() => run(["lots", "atlantis"], state), /Unknown region: atlantis\. Known regions: /);
	await assert.rejects(() => run(["nope"], state), /Usage: dct region/);
});
