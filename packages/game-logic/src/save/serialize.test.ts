import assert from "node:assert/strict";
import test from "node:test";

import { RELIABILITY_MARKET_OFFER_COUNT } from "../balance/reliability.js";
import { DATACENTER_CATALOG } from "../catalog/datacenters.js";
import { REGION_CATALOG } from "../catalog/regions.js";
import { RACK_CATALOG } from "../catalog/racks.js";
import type { Contract, ContractId, DatacenterId, PersistedGameState, RackPlacementId } from "../types.js";
import { serialize, deserialize, migrate, OutdatedSaveError, SAVE_VERSION, type SaveEnvelope } from "./serialize.js";
import { newGame } from "../state/newGame.js";
import { reduce } from "../state/reduce.js";
import { advanceSubtick } from "../sim/subtick.js";
import { regionLotAutoPickOrder } from "../entities/region-grid.js";
import { generateRegionGrid } from "../sim/region-grid.js";
import { DAYS_PER_TICK } from "../balance/maintenance.js";

const datacenterId = (value: string): DatacenterId => value as DatacenterId;
const rackPlacementId = (value: string): RackPlacementId => value as RackPlacementId;
const contractId = (value: string): ContractId => value as ContractId;

test("serialize wraps state in a compact versioned envelope", () => {
	const state = newGame(42);
	const serialized = JSON.parse(serialize(state)) as SaveEnvelope<PersistedGameState>;

	assert.equal(serialized.saveVersion, SAVE_VERSION);
	assert.deepEqual(serialized.state.contracts, state.contracts);
	assert.equal("contractMarket" in serialized.state, false);
	assert.equal("activeContracts" in serialized.state, false);
});

test("serialize omits derived compatibility views to reduce save payload size", () => {
	const state = newGame(42);
	const compact = serialize(state);
	const legacyShape = JSON.stringify({ saveVersion: SAVE_VERSION, state });

	assert.ok(compact.length < legacyShape.length);
});

test("serialize and deserialize round-trip contracts with and without region affinity", () => {
	let state = newGame(42, { difficulty: "easy", startingCash: 3_000_000, playerName: "Alex" });
	const usEastRegionId = REGION_CATALOG.us_east.id;
	const regionalOffer: Contract = {
		id: contractId("offer-1"),
		name: "Starter Contract",
		requirements: { vCpu: 32, ramGb: 64, storageTb: 8, gpuFlops: 0 },
		monthlyPayment: 3_000,
		penaltyPerMonth: 800,
		termMonths: 3,
		slaTargetPercent: 95,
		currentSlaWindow: { sampledDays: 4, servedDays: 4, failedDays: 0 },
		lifecycleState: "market_open",
		status: "offered",
		urgency: "standard",
		tier: 1,
		regionAffinity: {
			key: "usa",
			allowedRegionIds: [REGION_CATALOG.us_east.id, REGION_CATALOG.us_west.id],
		},
		offeredAtTick: 0,
		expiresAtTick: 3,
	};
	const unrestrictedOffer: Contract = {
		id: contractId("offer-2"),
		name: "Global Contract",
		requirements: { vCpu: 16, ramGb: 32, storageTb: 4, gpuFlops: 0 },
		monthlyPayment: 1_500,
		penaltyPerMonth: 400,
		termMonths: 2,
		slaTargetPercent: 90,
		currentSlaWindow: { sampledDays: 0, servedDays: 0, failedDays: 0 },
		lifecycleState: "market_open",
		status: "offered",
		urgency: "standard",
		tier: 1,
		offeredAtTick: 0,
		expiresAtTick: 2,
	};
	state = reduce(state, {
		type: "BuildDatacenter",
		specId: DATACENTER_CATALOG.garage.id,
		dcId: datacenterId("dc-1"),
		regionId: usEastRegionId,
	});
	state = reduce(state, {
		type: "PlaceRack",
		dcId: datacenterId("dc-1"),
		specId: RACK_CATALOG.C1.id,
		row: 0,
		position: 0,
		placementId: rackPlacementId("rack-1"),
	});
	state = {
		...state,
		contracts: [regionalOffer, unrestrictedOffer],
		contractMarket: [regionalOffer, unrestrictedOffer],
		activeContracts: [],
	};
	state = reduce(state, {
		type: "AcceptContract",
		contractId: regionalOffer.id,
		dcId: datacenterId("dc-1"),
	});
	state = {
		...state,
		player: {
			...state.player,
			reliability: {
				score: 58,
				lastDelta: 3,
				recentOutcomes: [
					{
						contractId: regionalOffer.id,
						contractName: regionalOffer.name,
						tick: 1,
						kind: "fulfilled",
					},
				],
			},
		},
	};
	state = reduce(state, { type: "Tick" });

	const restored = deserialize(serialize(state));

	assert.deepEqual(restored, state);
	assert.equal(restored.difficulty, "easy");
	assert.deepEqual(restored.player.reliability, state.player.reliability);
	assert.deepEqual(restored.datacenters[0]?.upgrades, state.datacenters[0]?.upgrades);
	assert.deepEqual(restored.contracts.find((contract) => contract.id === regionalOffer.id)?.regionAffinity, regionalOffer.regionAffinity);
	assert.equal(
		"regionAffinity" in (restored.contracts.find((contract) => contract.id === unrestrictedOffer.id) ?? {}),
		false,
	);
});


test("serialize and deserialize preserve every supported region affinity family", () => {
	const state = {
		...newGame(17),
		contracts: [
			{
				id: contractId("offer-eu"),
				name: "EU Offer",
				requirements: { vCpu: 8, ramGb: 16, storageTb: 2, gpuFlops: 0 },
				monthlyPayment: 500,
				penaltyPerMonth: 100,
				termMonths: 1,
				slaTargetPercent: 90,
				currentSlaWindow: { sampledDays: 0, servedDays: 0, failedDays: 0 },
				lifecycleState: "market_open" as const,
				status: "offered" as const,
				urgency: "standard" as const,
				tier: 1 as const,
				regionAffinity: {
					key: "eu" as const,
					allowedRegionIds: [REGION_CATALOG.eu_west.id, REGION_CATALOG.eu_central.id],
				},
				offeredAtTick: 0,
				expiresAtTick: 1,
			},
			{
				id: contractId("offer-asia"),
				name: "Asia Offer",
				requirements: { vCpu: 8, ramGb: 16, storageTb: 2, gpuFlops: 0 },
				monthlyPayment: 500,
				penaltyPerMonth: 100,
				termMonths: 1,
				slaTargetPercent: 90,
				currentSlaWindow: { sampledDays: 0, servedDays: 0, failedDays: 0 },
				lifecycleState: "market_open" as const,
				status: "offered" as const,
				urgency: "standard" as const,
				tier: 1 as const,
				regionAffinity: {
					key: "asia" as const,
					allowedRegionIds: [REGION_CATALOG.ap_northeast.id, REGION_CATALOG.ap_southeast.id],
				},
				offeredAtTick: 0,
				expiresAtTick: 1,
			},
			{
				id: contractId("offer-usa"),
				name: "USA Offer",
				requirements: { vCpu: 8, ramGb: 16, storageTb: 2, gpuFlops: 0 },
				monthlyPayment: 500,
				penaltyPerMonth: 100,
				termMonths: 1,
				slaTargetPercent: 90,
				currentSlaWindow: { sampledDays: 0, servedDays: 0, failedDays: 0 },
				lifecycleState: "market_open" as const,
				status: "offered" as const,
				urgency: "standard" as const,
				tier: 1 as const,
				regionAffinity: {
					key: "usa" as const,
					allowedRegionIds: [REGION_CATALOG.us_east.id, REGION_CATALOG.us_west.id],
				},
				offeredAtTick: 0,
				expiresAtTick: 1,
			},
		],
		contractMarket: [],
		activeContracts: [],
	};

	const restored = deserialize(serialize(state));

	assert.deepEqual(
		restored.contracts.map((contract) => contract.regionAffinity),
		state.contracts.map((contract) => contract.regionAffinity),
	);
});

test("serialize preserves raw market-expired offers while player-facing history queries can hide them", () => {
	const state = newGame(42, { playerName: "Archive Ops" });
	const expiredOffer: Contract = {
		id: contractId("expired-offer"),
		name: "Expired Offer",
		requirements: { vCpu: 16, ramGb: 32, storageTb: 2, gpuFlops: 0 },
		monthlyPayment: 2_500,
		penaltyPerMonth: 500,
		termMonths: 2,
		slaTargetPercent: 90,
		currentSlaWindow: { sampledDays: 0, servedDays: 0, failedDays: 0 },
		lifecycleState: "market_expired",
		status: "expired",
		urgency: "standard",
		tier: 1,
		offeredAtTick: 0,
		expiresAtTick: 2,
		closedAtTick: 2,
	};

	const roundTripped = deserialize(serialize({
		...state,
		contracts: [expiredOffer],
		contractMarket: [],
		activeContracts: [],
	}));

	assert.equal(roundTripped.contracts.length, 1);
	assert.equal(roundTripped.contracts[0]?.lifecycleState, "market_expired");
	assert.equal(roundTripped.contracts[0]?.status, "expired");
});

test("serialize persists default datacenter upgrade progress after build", () => {
	let state = newGame(42, { startingCash: 3_000_000 });
	const firstRegionId = state.map.regions[0]!.id;
	state = reduce(state, {
		type: "BuildDatacenter",
		specId: DATACENTER_CATALOG.garage.id,
		dcId: datacenterId("dc-upgrades"),
		regionId: firstRegionId,
	});

	const serialized = JSON.parse(serialize(state)) as SaveEnvelope<PersistedGameState>;
	assert.deepEqual(serialized.state.datacenters[0]?.upgrades, {
		currentNodeByTrack: {
			cooling: "air",
			networkType: "cat6",
			onsiteGeneration: "gen-0",
		},
	});
	assert.deepEqual(deserialize(JSON.stringify(serialized)).datacenters[0]?.upgrades, serialized.state.datacenters[0]?.upgrades);
});

test("deserialize preserves reliability so future market refreshes still use the saved reputation band", () => {
	const state = {
		...newGame(99),
		contractMarket: [],
		player: {
			...newGame(99).player,
			reliability: {
				score: 77,
				lastDelta: 3,
				recentOutcomes: [
					{
						contractId: contractId("saved-reputation"),
						contractName: "Saved Reputation",
						tick: 3,
						kind: "fulfilled",
					},
				],
			},
		},
	};

	const restored = deserialize(serialize(state));
	const refreshed = reduce(restored, { type: "Tick" });

	assert.deepEqual(restored.player.reliability, state.player.reliability);
	assert.equal(refreshed.player.reliability.score, 77);
	assert.equal(refreshed.contractMarket.length, RELIABILITY_MARKET_OFFER_COUNT.platinum);
});

test("migrate rehydrates derived contract views for current-version compact envelopes", () => {
	const state = newGame(7);
	const envelope = JSON.parse(serialize(state)) as SaveEnvelope<PersistedGameState>;

	assert.deepEqual(migrate(envelope), {
		saveVersion: SAVE_VERSION,
		state,
	});
});

test("deserialize rejects invalid envelopes", () => {
	assert.throws(() => deserialize(JSON.stringify({ nope: true })), {
		message: /Invalid save envelope/,
	});
});

test("serialize mid-month state resumes deterministic failures, repairs, SLA outcomes, and market refresh", () => {
	let state = newGame(42, { startingCash: 3_000_000 });
	state = reduce(state, {
		type: "BuildDatacenter",
		specId: DATACENTER_CATALOG.garage.id,
		dcId: datacenterId("dc-midmonth"),
		regionId: REGION_CATALOG.us_east.id,
	});
	state = reduce(state, {
		type: "PlaceRack",
		dcId: datacenterId("dc-midmonth"),
		specId: RACK_CATALOG.C1.id,
		row: 0,
		position: 0,
		placementId: rackPlacementId("rack-midmonth"),
	});
	const contract: Contract = {
		id: contractId("resume-contract"),
		name: "Resume Contract",
		requirements: { vCpu: 64, ramGb: 128, storageTb: 8, gpuFlops: 0 },
		monthlyPayment: 5_000,
		penaltyPerMonth: 2_000,
		termMonths: 12,
		slaTargetPercent: 80,
		currentSlaWindow: { sampledDays: 0, servedDays: 0, failedDays: 0 },
		lifecycleState: "serving",
		status: "active",
		urgency: "standard",
		tier: 1,
		offeredAtTick: 0,
		expiresAtTick: 12,
		startedAtTick: 59,
		acceptedAtTick: 59,
		assignedDcId: datacenterId("dc-midmonth"),
	};
	state = {
		...state,
		tick: 59,
		subtick: 0,
		rngState: 99,
		datacenters: state.datacenters.map((datacenter) => ({
			...datacenter,
			placements: datacenter.placements.map((placement) => ({
				...placement,
				installedAtTick: 0 as typeof placement.installedAtTick,
			})),
		})),
		contracts: [contract],
		contractMarket: [],
		activeContracts: [contract],
	};

	let midMonth = state;
	for (let day = 0; day < 2; day += 1) {
		midMonth = advanceSubtick(midMonth);
	}
	let fromOriginal = midMonth;
	let fromRestored = deserialize(serialize(midMonth));

	for (let day = midMonth.subtick; day < DAYS_PER_TICK; day += 1) {
		fromOriginal = advanceSubtick(fromOriginal);
		fromRestored = advanceSubtick(fromRestored);
	}

	assert.deepEqual(fromRestored, fromOriginal);
	assert.equal(fromOriginal.tick, 60);
	assert.equal(fromOriginal.subtick, 0);
	assert.equal(fromOriginal.datacenters[0]?.placements[0]?.lastFailureAtSubtick, 4);
	assert.equal(fromOriginal.player.reliability.recentOutcomes.at(-1)?.kind, "fulfilled");
	assert.ok(fromOriginal.ledger.length > 0);
	assert.ok(fromOriginal.contractMarket.length > 0);
});

// ---- Region lot grid (save v15) ----

function toLegacyV14(state: ReturnType<typeof newGame>): SaveEnvelope<never> {
	// A v14 save has no region grids and no datacenter lotIds.
	const legacy = JSON.parse(serialize(state)) as SaveEnvelope<PersistedGameState>;
	legacy.saveVersion = 14;
	for (const region of legacy.state.map.regions) {
		delete (region as { grid?: unknown }).grid;
	}
	for (const datacenter of legacy.state.datacenters) {
		delete (datacenter as { lotId?: string }).lotId;
	}
	return legacy as unknown as SaveEnvelope<never>;
}

test("older and newer save versions are rejected with OutdatedSaveError", () => {
	const { state } = JSON.parse(serialize(newGame(42))) as SaveEnvelope<PersistedGameState>;

	for (const saveVersion of [3, 14, SAVE_VERSION - 1, SAVE_VERSION + 1]) {
		assert.throws(
			() => deserialize(JSON.stringify({ saveVersion, state })),
			(error: unknown) => error instanceof OutdatedSaveError && error.saveVersion === saveVersion,
		);
	}
});

test("serialize round-trips region upgrades", () => {
	const state = reduce(newGame(42), {
		type: "UpgradeRegion",
		regionId: REGION_CATALOG.us_east.id,
		trackId: "gridCapacity",
		targetLevel: 1,
	});

	assert.deepEqual(deserialize(serialize(state)).map, state.map);
});
