import assert from "node:assert/strict";
import test from "node:test";

import { DATACENTER_CATALOG, newGame, reduce } from "@datacenter-tycoon/game-logic";

import { renderCatalogTab } from "./catalog.js";
import { renderDatacentersTab } from "./datacenters.js";
import { renderRegionsTab } from "./regions.js";

function upgradedGame() {
	let state = newGame(1, { startingCash: 9_000_000 });
	const region = state.map.regions[1]!;
	state = reduce(state, { type: "BuildDatacenter", specId: DATACENTER_CATALOG.garage.id, dcId: "dc-1" as never, regionId: region.id });
	state = reduce(state, { type: "UpgradeRegion", regionId: region.id, trackId: "powerTariff", targetLevel: 1 });
	return { state, region: state.map.regions[1]! };
}

test("renderRegionsTab lists every region and details the selected one's upgrades", () => {
	const { state, region } = upgradedGame();
	const lines = renderRegionsTab(state, 1);
	const out = lines.join("\n");

	assert.match(out, new RegExp(`Regions \\(${state.map.regions.length}\\)`));
	assert.match(out, new RegExp(`> ${region.code} .*upgrades 0/3  1/3  0/3`));
	assert.match(out, new RegExp(`Selected: ${region.id}`));
	assert.match(out, /Power tariff \[powerTariff\] 1\/3: 8% off power/);
	assert.match(out, /next: Power purchase agreement, \$700,000/);
	assert.match(out, /u buy upgrade/);
	assert.ok(lines.every((line) => line.length <= 78), "fits the TUI width");
});

test("catalog and datacenters tabs show the upgraded region", () => {
	const { state, region } = upgradedGame();

	assert.match(renderCatalogTab(state).join("\n"), new RegExp(`${region.code} .*power=\\$${region.powerCostPerKwh.toFixed(3)}/kWh`));
	assert.match(renderDatacentersTab(state, 0).join("\n"), /Region upgrades: Grid expansion 0\/3 · Power tariff 1\/3 · Carrier peering 0\/3/);
});
