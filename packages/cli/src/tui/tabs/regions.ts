import { regionUpgradeSummaries } from "@datacenter-tycoon/game-logic";
import type { GameState } from "@datacenter-tycoon/game-logic";

import { formatRegionUtilities, renderRegionUpgradeTracks } from "../../commands/region-upgrades-view.js";

export function renderRegionsTab(snapshot: GameState, selectedIndex: number): string[] {
	const { regions } = snapshot.map;
	const selected = regions[Math.max(0, Math.min(selectedIndex, regions.length - 1))];
	if (!selected) {
		return ["Regions", "", "No regions."];
	}

	return [
		`Regions (${regions.length})`,
		"",
		...regions.map((region) => {
			const levels = regionUpgradeSummaries(snapshot, region.id)
				.map((summary) => `${summary.level}/${summary.maxLevel}`)
				.join("  ");
			return `${region === selected ? ">" : " "} ${region.code.padEnd(4)} ${region.city.padEnd(12)} $${region.powerCostPerKwh.toFixed(3)}/kWh  upgrades ${levels}`;
		}),
		"",
		`Selected: ${selected.id} · ${selected.name}`,
		formatRegionUtilities({
			powerCostPerKwh: selected.powerCostPerKwh,
			powerUsedKw: selected.powerUsed,
			totalPowerAvailableKw: selected.totalPowerAvailable,
		}),
		...renderRegionUpgradeTracks(regionUpgradeSummaries(snapshot, selected.id)),
		"",
		"↑/↓ select region · u buy upgrade",
	];
}
