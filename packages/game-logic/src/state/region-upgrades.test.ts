import assert from "node:assert/strict";
import test from "node:test";

import { REGION_UPGRADE_BALANCE } from "../balance/region-upgrades.js";
import { REGION_CATALOG } from "../catalog/regions.js";
import { tickOpex } from "../economy/opex.js";
import { RegionUpgradeError } from "../entities/region-upgrades.js";
import { regionUpgradeCategoryForLotKind, regionUpgradeSummaries } from "../query/region-upgrades.js";
import type { DatacenterId, DatacenterSpecId, GameState, Region, RegionUpgradeTrackId } from "../types.js";
import { newGame } from "./newGame.js";
import { reduce } from "./reduce.js";

const REGION_ID = REGION_CATALOG.us_east.id;
const DC_ID = "dc-1" as DatacenterId;

function game(startingCash = 20_000_000): GameState {
	return newGame(42, { startingCash });
}

function region(state: GameState): Region {
	return state.map.regions.find((candidate) => candidate.id === REGION_ID)!;
}

function upgrade(state: GameState, trackId: RegionUpgradeTrackId, targetLevel: number): GameState {
	return reduce(state, { type: "UpgradeRegion", regionId: REGION_ID, trackId, targetLevel });
}

function withGarage(state: GameState): GameState {
	return reduce(state, { type: "BuildDatacenter", specId: "garage" as DatacenterSpecId, dcId: DC_ID, regionId: REGION_ID });
}

test("grid expansion adds each level's total to the region's power pool and charges capex", () => {
	const start = game();
	const base = region(start).totalPowerAvailable;
	let state = start;

	for (const [index, level] of REGION_UPGRADE_BALANCE.gridCapacity.levels.entries()) {
		const cash = state.player.cash;
		state = upgrade(state, "gridCapacity", index + 1);
		assert.equal(region(state).totalPowerAvailable, base + level.value);
		assert.equal(state.player.cash, cash - level.capexCost);
		assert.equal(state.ledger.at(-1)!.amount, -level.capexCost);
	}
});

test("power tariff discounts the list price without compounding, and lowers power opex", () => {
	const start = withGarage(game());
	const listPrice = region(start).powerCostPerKwh;
	const rackState = reduce(start, {
		type: "PlaceRack",
		dcId: DC_ID,
		specId: "C1" as never,
		row: 0,
		position: 0,
		placementId: "p-1" as never,
	});
	const before = tickOpex(rackState.datacenters[0]!, region(rackState)).breakdown.power;

	const state = upgrade(upgrade(upgrade(rackState, "powerTariff", 1), "powerTariff", 2), "powerTariff", 3);

	assert.ok(Math.abs(region(state).powerCostPerKwh - listPrice * 0.8) < 0.000_002);
	const after = tickOpex(state.datacenters[0]!, region(state)).breakdown.power;
	assert.ok(Math.abs(after - before * 0.8) < 1, `${after} should be 80% of ${before}`);
});

test("carrier peering discounts the bandwidth bill in that region only", () => {
	const start = withGarage(game());
	const before = tickOpex(start.datacenters[0]!, region(start)).breakdown.bandwidth;
	const state = upgrade(start, "carrierPeering", 1);

	assert.equal(tickOpex(state.datacenters[0]!, region(state)).breakdown.bandwidth, Math.round(before * 0.9 * 100) / 100);
	assert.equal(state.map.regions.filter((candidate) => candidate.upgrades !== undefined).length, 1);
});

test("levels are bought one at a time", () => {
	const state = upgrade(game(), "gridCapacity", 1);

	for (const targetLevel of [1, 3, 0]) {
		assert.throws(() => upgrade(state, "gridCapacity", targetLevel), RegionUpgradeError);
	}
});

test("a maxed track, an unknown track and an unaffordable level are refused", () => {
	const maxed = upgrade(upgrade(upgrade(game(), "carrierPeering", 1), "carrierPeering", 2), "carrierPeering", 3);

	assert.throws(() => upgrade(maxed, "carrierPeering", 4), /highest level/);
	assert.throws(() => upgrade(game(), "toString" as RegionUpgradeTrackId, 1), /Unknown region upgrade/);
	assert.throws(() => upgrade(game(1_000), "powerTariff", 1), /Insufficient funds/);
});

test("regionUpgradeSummaries filters by category and reports the next level and affordability", () => {
	const state = upgrade(game(700_000), "powerTariff", 1);
	const power = regionUpgradeSummaries(state, REGION_ID, "power");
	const tariff = power.find((summary) => summary.trackId === "powerTariff")!;

	assert.deepEqual(power.map((summary) => summary.trackId), ["gridCapacity", "powerTariff"]);
	assert.deepEqual(regionUpgradeSummaries(state, REGION_ID, "network").map((summary) => summary.trackId), ["carrierPeering"]);
	assert.equal(tariff.level, 1);
	assert.equal(tariff.next!.level, 2);
	assert.equal(tariff.next!.affordable, false);
	assert.match(tariff.currentEffect, /^8% off power/);
});

test("regionUpgradeSummaries quotes the tariff from the list price, ends a maxed track and ignores unknown regions", () => {
	let state = game();
	assert.deepEqual(regionUpgradeSummaries(state, "nowhere" as Region["id"]), []);

	const tariff = () => regionUpgradeSummaries(state, REGION_ID, "power").find((summary) => summary.trackId === "powerTariff")!;
	const listPrice = region(state).powerCostPerKwh;
	for (const [index, level] of REGION_UPGRADE_BALANCE.powerTariff.levels.entries()) {
		state = upgrade(state, "powerTariff", index + 1);
		const price = `$${(listPrice * (1 - level.value)).toFixed(3)}/kWh`;
		assert.ok(tariff().currentEffect.endsWith(price), `${tariff().currentEffect} should end with ${price}`);
	}
	assert.equal(tariff().next, null);
});

test("power station and substation sell power upgrades, the exchange network ones, the cooling plant none", () => {
	assert.equal(regionUpgradeCategoryForLotKind("power_station"), "power");
	assert.equal(regionUpgradeCategoryForLotKind("substation"), "power");
	assert.equal(regionUpgradeCategoryForLotKind("network_switch"), "network");
	assert.equal(regionUpgradeCategoryForLotKind("cooling_plant"), null);
});
