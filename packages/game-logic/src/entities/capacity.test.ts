import assert from "node:assert/strict";
import test from "node:test";

import { DATACENTER_CATALOG } from "../catalog/datacenters.js";
import { RACK_CATALOG } from "../catalog/racks.js";
import {
	canPlaceRack,
	datacenterCapacity,
	datacenterContractCapacitySummary,
	datacenterInstalledCapacity,
	datacenterMaintenanceSummary,
	datacenterRackPowerSummary,
	datacenterUsage,
	isLiveContractStatus,
	rackCapacity,
	rackPlacementBlocker,
	summarizeAllDatacenterOperationalCapacities,
} from "../index.js";
import type {
	Contract,
	ContractId,
	Datacenter,
	DatacenterId,
	DatacenterSpec,
	RackPlacement,
	RackPlacementId,
	Tick,
} from "../types.js";

const contractId = (value: string): ContractId => value as ContractId;
const datacenterId = (value: string): DatacenterId => value as DatacenterId;
const rackPlacementId = (value: string): RackPlacementId => value as RackPlacementId;
const tick = (value: number): Tick => value as Tick;

function placement(id: string, specId: keyof typeof RACK_CATALOG, row: number, position: number): RackPlacement {
	const spec = RACK_CATALOG[specId];

	return {
		id: rackPlacementId(id),
		specId: spec.id,
		kind: spec.kind,
		installedAtTick: tick(0),
		health: "healthy",
		row,
		position,
	};
}

function makeDatacenter(
	spec: DatacenterSpec,
	placements: RackPlacement[] = [],
	overrides: Partial<DatacenterSpec> = {},
): Datacenter {
	return {
		id: datacenterId(`${spec.id}-dc`),
		name: `${spec.name} Instance`,
		spec: {
			...spec,
			...overrides,
		},
		placements,
		builtAtTick: tick(0),
		regionId: "us_west" as import("../types.js").RegionId,
		maintenanceStaff: 0,
	};
}

function makeContract(id: string, dcId: DatacenterId, overrides: Partial<Contract> = {}): Contract {
	return {
		id: contractId(id),
		name: `Contract ${id}`,
		requirements: {
			vCpu: 32,
			ramGb: 128,
			storageTb: 10,
			gpuFlops: 0,
		},
		monthlyPayment: 5_000,
		penaltyPerMonth: 1_500,
		termMonths: 6,
		status: "active",
		urgency: "standard",
		tier: 1,
		offeredAtTick: tick(0),
		expiresAtTick: tick(6),
		startedAtTick: tick(1),
		assignedDcId: dcId,
		...overrides,
	};
}

test("rackCapacity mirrors the capacity fields from starter and advanced rack specs", () => {
	assert.deepEqual(rackCapacity(RACK_CATALOG.C0), {
		vCpu: 64,
		ramGb: 256,
		storageTb: 8,
		gpuFlops: 0,
	});

	assert.deepEqual(rackCapacity(RACK_CATALOG.C2), {
		vCpu: 256,
		ramGb: 768,
		storageTb: 24,
		gpuFlops: 0,
	});

	assert.deepEqual(rackCapacity(RACK_CATALOG.G0), {
		vCpu: 32,
		ramGb: 512,
		storageTb: 12,
		gpuFlops: 250,
	});

	assert.deepEqual(rackCapacity(RACK_CATALOG.G2), {
		vCpu: 96,
		ramGb: 1_536,
		storageTb: 32,
		gpuFlops: 1_100,
	});
});

test("datacenterUsage returns zeros for an empty datacenter", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.garage);

	assert.deepEqual(datacenterUsage(datacenter), {
		powerKw: 0,
		heatOutputBtuPerHr: 0,
		bandwidthGbps: 0,
		slotsUsed: 0,
	});
});

test("datacenterUsage sums placed rack power, heat, bandwidth, and slots", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.warehouse, [
		placement("rack-1", "C2", 0, 0),
		placement("rack-2", "M1", 0, 1),
		placement("rack-3", "S2", 1, 0),
	]);

	assert.deepEqual(datacenterUsage(datacenter), {
		powerKw: 9.96,
		heatOutputBtuPerHr: 33_984,
		bandwidthGbps: 36,
		slotsUsed: 3,
	});
});

test("datacenterCapacity aggregates the placed rack capacity", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.warehouse, [
		placement("rack-1", "C2", 0, 0),
		placement("rack-2", "M1", 0, 1),
		placement("rack-3", "G1", 1, 0),
	]);

	assert.deepEqual(datacenterCapacity(datacenter), {
		vCpu: 368,
		ramGb: 3_840,
		storageTb: 68,
		gpuFlops: 500,
	});
});

test("repairing racks reduce usable capacity without changing installed capacity or slot usage", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.warehouse, [
		placement("rack-1", "C2", 0, 0),
		{
			...placement("rack-2", "G1", 0, 1),
			health: "repairing",
			repairProgressDays: 15,
		},
	]);

	assert.deepEqual(datacenterCapacity(datacenter), {
		vCpu: 256,
		ramGb: 768,
		storageTb: 24,
		gpuFlops: 0,
	});
	assert.deepEqual(datacenterInstalledCapacity(datacenter), {
		vCpu: 320,
		ramGb: 1_792,
		storageTb: 48,
		gpuFlops: 500,
	});
	assert.equal(datacenterUsage(datacenter).slotsUsed, 2);
});

test("datacenterMaintenanceSummary reports rack counts and average age", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.warehouse, [
		placement("rack-1", "C2", 0, 0),
		{
			...placement("rack-2", "M1", 0, 1),
			installedAtTick: tick(3),
			health: "repairing",
			repairProgressDays: 10,
		},
	]);

	assert.deepEqual(datacenterMaintenanceSummary(datacenter, tick(9)), {
		totalRackCount: 2,
		healthyRackCount: 1,
		repairingRackCount: 1,
		averageRackAgeMonths: 7.5,
	});
});

test("datacenterContractCapacitySummary reports empty committed demand for an unused datacenter", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.garage, [placement("rack-1", "C1", 0, 0)]);

	assert.deepEqual(datacenterContractCapacitySummary(datacenter, []), {
		installed: { vCpu: 128, ramGb: 512, storageTb: 16, gpuFlops: 0 },
		usable: { vCpu: 128, ramGb: 512, storageTb: 16, gpuFlops: 0 },
		committed: { vCpu: 0, ramGb: 0, storageTb: 0, gpuFlops: 0 },
		available: { vCpu: 128, ramGb: 512, storageTb: 16, gpuFlops: 0 },
	});
});

test("datacenterContractCapacitySummary subtracts active and breached demand from usable capacity", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.warehouse, [
		placement("rack-1", "C2", 0, 0),
		placement("rack-2", "M2", 0, 1),
		placement("rack-3", "S2", 0, 2),
		placement("rack-4", "G1", 0, 3),
	]);

	const summary = datacenterContractCapacitySummary(datacenter, [
		makeContract("active-1", datacenter.id, {
			requirements: { vCpu: 128, ramGb: 2_048, storageTb: 200, gpuFlops: 100 },
		}),
		makeContract("breach-1", datacenter.id, {
			status: "breached",
			requirements: { vCpu: 64, ramGb: 512, storageTb: 50, gpuFlops: 0 },
		}),
		makeContract("elsewhere", datacenterId("dc-other"), {
			requirements: { vCpu: 999, ramGb: 999, storageTb: 999, gpuFlops: 999 },
		}),
		makeContract("cancelled", datacenter.id, {
			status: "cancelled",
			requirements: { vCpu: 999, ramGb: 999, storageTb: 999, gpuFlops: 999 },
		}),
	]);

	assert.deepEqual(summary, {
		installed: { vCpu: 416, ramGb: 6_272, storageTb: 1_276, gpuFlops: 500 },
		usable: { vCpu: 416, ramGb: 6_272, storageTb: 1_276, gpuFlops: 500 },
		committed: { vCpu: 192, ramGb: 2_560, storageTb: 250, gpuFlops: 100 },
		available: { vCpu: 224, ramGb: 3_712, storageTb: 1_026, gpuFlops: 400 },
	});
});

test("datacenterContractCapacitySummary floors negative availability at zero and tracks repairing racks", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.garage, [
		placement("rack-1", "C1", 0, 0),
		{
			...placement("rack-2", "G1", 0, 1),
			health: "repairing",
			repairProgressDays: 8,
		},
	]);

	const summary = datacenterContractCapacitySummary(datacenter, [
		makeContract("overbooked", datacenter.id, {
			requirements: { vCpu: 200, ramGb: 1_500, storageTb: 40, gpuFlops: 600 },
		}),
	]);

	assert.deepEqual(summary, {
		installed: { vCpu: 192, ramGb: 1_536, storageTb: 40, gpuFlops: 500 },
		usable: { vCpu: 128, ramGb: 512, storageTb: 16, gpuFlops: 0 },
		committed: { vCpu: 200, ramGb: 1_500, storageTb: 40, gpuFlops: 600 },
		available: { vCpu: 0, ramGb: 0, storageTb: 0, gpuFlops: 0 },
	});
});

test("summarizeAllDatacenterOperationalCapacities batches usage, capacity, and maintenance summaries in one pass", () => {
	const warehouse = makeDatacenter(DATACENTER_CATALOG.warehouse, [
		placement("rack-1", "C2", 0, 0),
		{ ...placement("rack-2", "G1", 0, 1), health: "repairing", repairProgressDays: 8 },
	]);
	const garage = {
		...makeDatacenter(DATACENTER_CATALOG.garage, [placement("rack-3", "M1", 0, 0)]),
		id: datacenterId("garage-dc"),
	};
	const contracts = [
		makeContract("active-a", warehouse.id, {
			requirements: { vCpu: 128, ramGb: 512, storageTb: 24, gpuFlops: 100 },
		}),
		makeContract("active-b", garage.id, {
			requirements: { vCpu: 0, ramGb: 128, storageTb: 8, gpuFlops: 0 },
		}),
		makeContract("cancelled", warehouse.id, {
			status: "cancelled",
			requirements: { vCpu: 999, ramGb: 999, storageTb: 999, gpuFlops: 999 },
		}),
	];

	const summaries = summarizeAllDatacenterOperationalCapacities([warehouse, garage], contracts, tick(9));
	assert.equal(summaries.length, 2);
	assert.deepEqual(summaries[0], {
		dcId: warehouse.id,
		usage: datacenterUsage(warehouse),
		installed: datacenterInstalledCapacity(warehouse),
		usable: datacenterCapacity(warehouse),
		committed: { vCpu: 128, ramGb: 512, storageTb: 24, gpuFlops: 100 },
		available: { vCpu: 128, ramGb: 256, storageTb: 0, gpuFlops: 0 },
		maintenance: datacenterMaintenanceSummary(warehouse, tick(9)),
	});
	assert.deepEqual(summaries[1], {
		dcId: garage.id,
		usage: datacenterUsage(garage),
		installed: datacenterInstalledCapacity(garage),
		usable: datacenterCapacity(garage),
		committed: { vCpu: 0, ramGb: 128, storageTb: 8, gpuFlops: 0 },
		available: { vCpu: 48, ramGb: 1_920, storageTb: 12, gpuFlops: 0 },
		maintenance: datacenterMaintenanceSummary(garage, tick(9)),
	});
});

test("canPlaceRack accepts a valid in-bounds placement within all datacenter budgets", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.warehouse, [placement("rack-1", "C2", 0, 0)]);

	assert.deepEqual(canPlaceRack(datacenter, RACK_CATALOG.M2, { row: 0, position: 1 }), { ok: true });
});

test("canPlaceRack rejects out-of-bounds positions", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.garage);

	assert.deepEqual(canPlaceRack(datacenter, RACK_CATALOG.C1, { row: -1, position: 0 }), {
		ok: false,
		reason: "out_of_bounds",
	});
	assert.deepEqual(canPlaceRack(datacenter, RACK_CATALOG.C1, { row: 0, position: 4 }), {
		ok: false,
		reason: "out_of_bounds",
	});
});

test("canPlaceRack rejects occupied slots", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.garage, [placement("rack-1", "C1", 1, 2)]);

	assert.deepEqual(canPlaceRack(datacenter, RACK_CATALOG.M1, { row: 1, position: 2 }), {
		ok: false,
		reason: "slot_taken",
	});
});

test("canPlaceRack allows starter GPU racks in air-cooled datacenters", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.garage);

	assert.deepEqual(canPlaceRack(datacenter, RACK_CATALOG.G0, { row: 0, position: 0 }), { ok: true });
});

test("canPlaceRack rejects tier-3 racks in air-cooled datacenters", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.garage);

	assert.deepEqual(canPlaceRack(datacenter, RACK_CATALOG.C3, { row: 0, position: 0 }), {
		ok: false,
		reason: "cooling_type_mismatch",
	});
});

test("cooling upgrades unlock tier-3 placements once the effective cooling type improves", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.garage);
	const upgradedDatacenter: Datacenter = {
		...datacenter,
		upgrades: {
			currentNodeByTrack: {
				cooling: "hybrid",
				networkType: "cat6",
				onsiteGeneration: "gen-0",
			},
		},
	};

	assert.deepEqual(canPlaceRack(datacenter, RACK_CATALOG.C3, { row: 0, position: 0 }), {
		ok: false,
		reason: "cooling_type_mismatch",
	});
	assert.deepEqual(canPlaceRack(upgradedDatacenter, RACK_CATALOG.C3, { row: 0, position: 0 }), { ok: true });
});

test("network upgrades increase effective bandwidth headroom for placement checks", () => {
	const garageNearBandwidthCap = makeDatacenter(DATACENTER_CATALOG.garage, [
		placement("rack-1", "C1", 0, 0),
		placement("rack-2", "C1", 0, 1),
		placement("rack-3", "C1", 0, 2),
		placement("rack-4", "C1", 0, 3),
		placement("rack-5", "C1", 1, 0),
		placement("rack-6", "C1", 1, 1),
		placement("rack-7", "C1", 1, 2),
	]);
	const cat8Garage: Datacenter = {
		...garageNearBandwidthCap,
		upgrades: {
			currentNodeByTrack: {
				cooling: "air",
				networkType: "cat8",
				onsiteGeneration: "gen-0",
			},
		},
	};

	assert.deepEqual(canPlaceRack(garageNearBandwidthCap, RACK_CATALOG.C2, { row: 1, position: 3 }), {
		ok: false,
		reason: "insufficient_bandwidth",
	});
	assert.deepEqual(canPlaceRack(cat8Garage, RACK_CATALOG.C2, { row: 1, position: 3 }), { ok: true });
});

test("generator upgrades increase effective rack-power headroom for placement checks", () => {
	const generatorCandidate = {
		...makeDatacenter(DATACENTER_CATALOG.garage, [
			placement("rack-1", "G3", 0, 0),
			placement("rack-2", "G3", 0, 1),
			placement("rack-3", "G3", 0, 2),
			placement("rack-4", "G3", 0, 3),
		]),
		upgrades: {
			currentNodeByTrack: {
				cooling: "hybrid",
				networkType: "fiber",
				onsiteGeneration: "gen-0",
			},
		},
	};
	const upgradedGeneratorSite: Datacenter = {
		...generatorCandidate,
		upgrades: {
			currentNodeByTrack: {
				cooling: "hybrid",
				networkType: "fiber",
				onsiteGeneration: "gen-1",
			},
		},
	};

	assert.deepEqual(canPlaceRack(generatorCandidate, RACK_CATALOG.G3, { row: 1, position: 0 }), {
		ok: false,
		reason: "insufficient_power",
	});
	assert.deepEqual(canPlaceRack({
		...generatorCandidate,
		upgrades: {
			currentNodeByTrack: {
				cooling: "hybrid",
				networkType: "fiber",
				onsiteGeneration: "gen-0",
			},
		},
	}, RACK_CATALOG.G3, { row: 1, position: 0 }), {
		ok: false,
		reason: "insufficient_power",
	});
	assert.deepEqual(canPlaceRack(upgradedGeneratorSite, RACK_CATALOG.G3, { row: 1, position: 0 }), { ok: true });
});

test("canPlaceRack rejects placements that exceed remaining power budget", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.warehouse, [
		placement("rack-1", "G2", 0, 0),
		placement("rack-2", "G2", 0, 1),
	], { powerCapacityKw: 15 });

	assert.deepEqual(canPlaceRack(datacenter, RACK_CATALOG.G2, { row: 0, position: 2 }), {
		ok: false,
		reason: "insufficient_power",
	});
});

test("placement still uses reserved full-draw power even when billed power is mostly idle baseline", () => {
	const datacenter = makeDatacenter(
		DATACENTER_CATALOG.garage,
		[placement("rack-1", "C2", 0, 0)],
		{ powerCapacityKw: RACK_CATALOG.C2.powerDrawKw + 0.1 },
	);

	const powerSummary = datacenterRackPowerSummary(datacenter, {
		vCpu: 0,
		ramGb: 0,
		storageTb: 0,
		gpuFlops: 0,
	});
	assert.ok(powerSummary.billedPowerKw < powerSummary.reservedPowerKw);

	assert.deepEqual(canPlaceRack(datacenter, RACK_CATALOG.C1, { row: 0, position: 1 }), {
		ok: false,
		reason: "insufficient_power",
	});
});

test("garage cooling rebalance allows more routine storage growth before hitting the thermal cap", () => {
	const garageWithFourG2Racks = {
		...makeDatacenter(DATACENTER_CATALOG.garage, [
			placement("rack-1", "G2", 0, 0),
			placement("rack-2", "G2", 0, 1),
			placement("rack-3", "G2", 0, 2),
			placement("rack-4", "G2", 0, 3),
		]),
		upgrades: {
			currentNodeByTrack: {
				cooling: "air",
				networkType: "cat8",
				onsiteGeneration: "gen-0",
			},
		},
	};
	const garageWithFiveG2Racks = {
		...garageWithFourG2Racks,
		placements: [
			...garageWithFourG2Racks.placements,
			placement("rack-5", "G2", 1, 0),
		],
	};

	assert.deepEqual(canPlaceRack(garageWithFourG2Racks, RACK_CATALOG.G2, { row: 1, position: 0 }), {
		ok: true,
	});
	assert.deepEqual(canPlaceRack(garageWithFiveG2Racks, RACK_CATALOG.G2, { row: 1, position: 1 }), {
		ok: false,
		reason: "insufficient_cooling",
	});
});

test("canPlaceRack rejects placements that exceed remaining cooling budget", () => {
	const datacenter = makeDatacenter(
		DATACENTER_CATALOG.hyperscale,
		[placement("rack-1", "C2", 0, 0), placement("rack-2", "C2", 0, 1)],
		{ coolingCapacityBtuPerHr: 35_000 },
	);

	assert.deepEqual(canPlaceRack(datacenter, RACK_CATALOG.C2, { row: 0, position: 2 }), {
		ok: false,
		reason: "insufficient_cooling",
	});
});

test("canPlaceRack rejects placements that exceed remaining bandwidth budget", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.warehouse, [
		placement("rack-1", "G2", 0, 0),
		placement("rack-2", "G2", 0, 1),
	], { bandwidthGbps: 70 });

	assert.deepEqual(canPlaceRack(datacenter, RACK_CATALOG.G2, { row: 0, position: 2 }), {
		ok: false,
		reason: "insufficient_bandwidth",
	});
});

test("canPlaceRack allows tier-3 racks in liquid-cooled datacenters when budgets permit", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.hyperscale, [placement("rack-1", "G2", 0, 0)]);

	assert.deepEqual(canPlaceRack(datacenter, RACK_CATALOG.C3, { row: 0, position: 1 }), { ok: true });
});

test("rackPlacementBlocker is null when the rack fits in some free slot", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.garage, [placement("rack-1", "C1", 0, 0)]);

	assert.equal(rackPlacementBlocker(datacenter, RACK_CATALOG.M1), null);
});

test("rackPlacementBlocker reports a full hall before any datacenter-wide budget", () => {
	const { rows, positionsPerRow } = DATACENTER_CATALOG.garage;
	const full = makeDatacenter(
		DATACENTER_CATALOG.garage,
		Array.from({ length: rows * positionsPerRow }, (_, index) =>
			placement(`rack-${index}`, "C0", Math.floor(index / positionsPerRow), index % positionsPerRow),
		),
	);

	assert.equal(rackPlacementBlocker(full, RACK_CATALOG.C0), "no_free_slot");
	// Tier 3 in an air-cooled hall is also illegal, but there is nowhere to put it in the first place.
	assert.equal(rackPlacementBlocker(full, RACK_CATALOG.C3), "no_free_slot");
});

test("rackPlacementBlocker returns the same datacenter-wide reason canPlaceRack gives for any free slot", () => {
	const cases: Array<[string, Datacenter]> = [
		["cooling_type_mismatch", makeDatacenter(DATACENTER_CATALOG.garage)],
		[
			"insufficient_power",
			makeDatacenter(DATACENTER_CATALOG.warehouse, [placement("rack-1", "G2", 0, 0)], { powerCapacityKw: 8 }),
		],
		[
			"insufficient_cooling",
			makeDatacenter(DATACENTER_CATALOG.hyperscale, [placement("rack-1", "C2", 0, 0)], {
				coolingCapacityBtuPerHr: 20_000,
			}),
		],
		[
			"insufficient_bandwidth",
			makeDatacenter(DATACENTER_CATALOG.warehouse, [placement("rack-1", "G2", 0, 0)], { bandwidthGbps: 40 }),
		],
	];

	for (const [reason, datacenter] of cases) {
		const spec = reason === "cooling_type_mismatch" ? RACK_CATALOG.C3 : RACK_CATALOG.G2;
		assert.equal(rackPlacementBlocker(datacenter, spec), reason);
		assert.deepEqual(canPlaceRack(datacenter, spec, { row: 0, position: 1 }), { ok: false, reason });
	}
});

// --- Regression: expired / cancelled contracts must NOT commit capacity ---

test("isLiveContractStatus returns true for active and breached, false for expired and cancelled", () => {
	assert.equal(isLiveContractStatus("active"), true);
	assert.equal(isLiveContractStatus("breached"), true);
	assert.equal(isLiveContractStatus("expired"), false);
	assert.equal(isLiveContractStatus("cancelled"), false);
	assert.equal(isLiveContractStatus("offered"), false);
});

test("expired contract does not commit capacity — committed returns to zero after expiry", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.garage, [placement("rack-1", "C1", 0, 0)]);

	// While the contract is active it must commit capacity.
	const activeContract = makeContract("expired-repro", datacenter.id, {
		status: "active",
		requirements: { vCpu: 64, ramGb: 256, storageTb: 8, gpuFlops: 0 },
	});
	const activeSummary = datacenterContractCapacitySummary(datacenter, [activeContract]);
	assert.equal(activeSummary.committed.vCpu, 64, "active contract should commit capacity");

	// After the contract expires its committed demand must be zero.
	const expiredContract: Contract = { ...activeContract, status: "expired" };
	const expiredSummary = datacenterContractCapacitySummary(datacenter, [expiredContract]);
	assert.equal(expiredSummary.committed.vCpu, 0, "expired contract must NOT commit capacity");
	assert.equal(expiredSummary.committed.ramGb, 0);
	assert.equal(expiredSummary.committed.storageTb, 0);
	assert.equal(expiredSummary.committed.gpuFlops, 0);

	// Available capacity must be fully restored after expiry.
	assert.deepEqual(expiredSummary.available, expiredSummary.usable);
});

test("cancelled contract does not commit capacity", () => {
	const datacenter = makeDatacenter(DATACENTER_CATALOG.garage, [placement("rack-1", "C1", 0, 0)]);
	const cancelledContract = makeContract("cancelled-repro", datacenter.id, {
		status: "cancelled",
		requirements: { vCpu: 128, ramGb: 512, storageTb: 16, gpuFlops: 0 },
	});
	const summary = datacenterContractCapacitySummary(datacenter, [cancelledContract]);
	assert.deepEqual(summary.committed, { vCpu: 0, ramGb: 0, storageTb: 0, gpuFlops: 0 });
	assert.deepEqual(summary.available, summary.usable);
});

test("a new contract can be accepted into capacity freed by an expired contract", () => {
	// Uses datacenterContractCapacitySummary to verify available capacity matches
	// what would be needed for a follow-on contract after the first expires.
	const datacenter = makeDatacenter(DATACENTER_CATALOG.garage, [placement("rack-1", "C1", 0, 0)]);
	const expiredContract = makeContract("old", datacenter.id, {
		status: "expired",
		requirements: { vCpu: 64, ramGb: 256, storageTb: 8, gpuFlops: 0 },
	});
	const newContract = makeContract("new", datacenter.id, {
		status: "active",
		requirements: { vCpu: 128, ramGb: 512, storageTb: 16, gpuFlops: 0 },
	});
	// With only the expired contract in the list, available == usable.
	const afterExpiry = datacenterContractCapacitySummary(datacenter, [expiredContract]);
	assert.deepEqual(afterExpiry.available, afterExpiry.usable);
	// Adding a new active contract consumes capacity normally.
	const withNew = datacenterContractCapacitySummary(datacenter, [expiredContract, newContract]);
	assert.equal(withNew.committed.vCpu, 128);
	assert.equal(withNew.available.vCpu, 0);
});

