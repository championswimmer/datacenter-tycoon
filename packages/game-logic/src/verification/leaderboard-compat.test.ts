import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createVerifiedGenesisState } from "../state/newGame.js";
import { reduce } from "../state/reduce.js";
import type { DatacenterId, GameState, RegionId } from "../types.js";
import { replayLeaderboardVerificationActions, type LeaderboardVerificationAction } from "./leaderboard.js";

/**
 * `leaderboard-ruleset-v1` replay compatibility across the region lot grid (#190, SAVE_VERSION 15).
 *
 * The fixture holds action chains recorded with the game-logic of the commit before #190. Replaying them today must
 * validate and score identically; only the lot grid itself (`map.regions[].grid`, `datacenters[].lotId`) is new state.
 * Regenerate only by running that old commit (see `note` in the fixture), never from current code.
 */
interface Pre190Chain {
	name: string;
	descriptor: Parameters<typeof createVerifiedGenesisState>[0];
	actions: LeaderboardVerificationAction[];
	summary: ReturnType<typeof replayLeaderboardVerificationActions>["summary"];
	finalStateHash: string;
	midActionIndex?: number;
	midState?: GameState;
}

const fixture = JSON.parse(
	readFileSync(new URL("./fixtures/pre-190-chains.json", import.meta.url), "utf8"),
) as { chains: Pre190Chain[] };

function canonical(value: unknown): unknown {
	if (value === null || typeof value !== "object") return value;
	if (Array.isArray(value)) return value.map(canonical);
	return Object.fromEntries(
		Object.entries(value as Record<string, unknown>)
			.filter(([, entry]) => entry !== undefined)
			.sort(([left], [right]) => left.localeCompare(right))
			.map(([key, entry]) => [key, canonical(entry)]),
	);
}

/** SHA-256 of the canonical state with the post-#190 lot data removed, comparable to the pre-#190 hash. */
function preLotStateHash(state: GameState): string {
	const copy = JSON.parse(JSON.stringify(state)) as {
		map: { regions: Array<Record<string, unknown>> };
		datacenters: Array<Record<string, unknown>>;
	};
	for (const region of copy.map.regions) delete region.grid;
	for (const datacenter of copy.datacenters) delete datacenter.lotId;
	return createHash("sha256").update(JSON.stringify(canonical(copy))).digest("hex");
}

for (const chain of fixture.chains) {
	test(`pre-#190 chain ${chain.name} replays from a fresh genesis to the same score and state`, () => {
		const genesis = createVerifiedGenesisState(chain.descriptor);
		const replayed = replayLeaderboardVerificationActions(genesis, chain.actions);

		assert.deepEqual(replayed.summary, chain.summary);
		assert.equal(preLotStateHash(replayed.state), chain.finalStateHash);
	});

	if (chain.midState !== undefined && chain.midActionIndex !== undefined) {
		const { midState, midActionIndex } = chain;
		test(`pre-#190 chain ${chain.name} continues from a stored old-shape state to the same score and state`, () => {
			assert.equal(midState.map.regions[0]?.grid, undefined, "fixture mid state must predate region grids");
			const replayed = replayLeaderboardVerificationActions(midState, chain.actions.slice(midActionIndex));

			assert.deepEqual(replayed.summary, chain.summary);
			assert.equal(preLotStateHash(replayed.state), chain.finalStateHash);
		});
	}
}

test("a pre-#190 build in a region with more datacenters than lots still replays, but the interactive reducer refuses it", () => {
	const chain = fixture.chains.find((candidate) => candidate.name.includes("28-garages"));
	assert.ok(chain);
	const genesis = createVerifiedGenesisState(chain.descriptor);
	const builds = chain.actions.filter((action) => action.type === "BuildDatacenter");
	const region = genesis.map.regions.find((candidate) => candidate.id === ("me_central" as RegionId));
	assert.ok(region);
	const buildableLots = region.grid.lots.filter((lot) => lot.kind === "buildable").length;
	assert.ok(builds.length > buildableLots, "fixture must build more datacenters than the region has lots");

	// The interactive reducer keeps its strict region_full rule (UI/CLI rely on it)...
	assert.throws(() => chain.actions.reduce(reduce, genesis), /no free lot in region me_central/);

	// ...while ruleset v1 replay grows the grid, because v1 never limited auto-placed builds by lots.
	const replayed = replayLeaderboardVerificationActions(genesis, chain.actions);
	assert.equal(replayed.state.datacenters.length, builds.length);
	assert.equal(new Set(replayed.state.datacenters.map((datacenter) => datacenter.lotId)).size, builds.length);
	assert.deepEqual(replayed.summary, chain.summary);
});

test("replay keeps strict lot checks for an explicit lotId and for an unknown region", () => {
	const genesis = createVerifiedGenesisState({ seed: 42, difficulty: "easy", gameId: "strict-lots" as never, playerName: "Strict" });
	const region = genesis.map.regions[0]!;
	const infrastructureLot = region.grid.lots.find((lot) => lot.kind !== "buildable")!;
	const build = (extra: Record<string, unknown>): LeaderboardVerificationAction =>
		({ type: "BuildDatacenter", specId: "garage", dcId: "dc-strict" as DatacenterId, regionId: region.id, ...extra }) as LeaderboardVerificationAction;

	assert.throws(() => replayLeaderboardVerificationActions(genesis, [build({ lotId: infrastructureLot.id })]), /reserved for infrastructure/);
	assert.throws(() => replayLeaderboardVerificationActions(genesis, [build({ lotId: "nowhere:0:0" })]), /does not exist/);
	assert.throws(() => replayLeaderboardVerificationActions(genesis, [build({ regionId: "atlantis" })]));
});
