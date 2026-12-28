import { REGION_UPGRADE_BALANCE } from "../balance/region-upgrades.js";
import { regionUpgradeLevel, regionUpgradeValue } from "../entities/region-upgrades.js";
import type {
	GameState,
	InfrastructureKind,
	Money,
	Region,
	RegionId,
	RegionUpgradeCategory,
	RegionUpgradeTrackId,
} from "../types.js";

/** What clicking an infrastructure lot opens; `null` for lots that sell nothing (the cooling plant). */
export function regionUpgradeCategoryForLotKind(kind: InfrastructureKind): RegionUpgradeCategory | null {
	switch (kind) {
		case "power_station":
		case "substation":
			return "power";
		case "network_switch":
			return "network";
		default:
			return null;
	}
}

export interface RegionUpgradeSummary {
	trackId: RegionUpgradeTrackId;
	category: RegionUpgradeCategory;
	label: string;
	level: number;
	maxLevel: number;
	/** What the region gets today, in words. */
	currentEffect: string;
	/** `null` once the track is maxed. */
	next: { level: number; label: string; capexCost: Money; effect: string; affordable: boolean } | null;
}

function effectLabel(region: Region, trackId: RegionUpgradeTrackId, level: number): string {
	const value = regionUpgradeValue(trackId, level);
	if (trackId === "gridCapacity") return `+${value.toLocaleString("en-US")} kW of grid power`;
	const percent = Math.round(value * 100);
	if (trackId === "carrierPeering") return `${percent}% off bandwidth bills`;
	// The price the region would actually charge at that level, from the list price behind today's.
	const listPrice = region.powerCostPerKwh / (1 - regionUpgradeValue(trackId, regionUpgradeLevel(region, trackId)));
	return `${percent}% off power, $${(listPrice * (1 - value)).toFixed(3)}/kWh`;
}

/** The region's upgrade tracks, ready to render. */
export function regionUpgradeSummaries(
	state: Pick<GameState, "map" | "player">,
	regionId: RegionId,
	category?: RegionUpgradeCategory,
): RegionUpgradeSummary[] {
	const region = state.map.regions.find((candidate) => candidate.id === regionId);
	if (!region) return [];

	return (Object.keys(REGION_UPGRADE_BALANCE) as RegionUpgradeTrackId[])
		.filter((trackId) => category === undefined || REGION_UPGRADE_BALANCE[trackId].category === category)
		.map((trackId) => {
			const track = REGION_UPGRADE_BALANCE[trackId];
			const level = regionUpgradeLevel(region, trackId);
			const nextLevel = track.levels[level];
			return {
				trackId,
				category: track.category,
				label: track.label,
				level,
				maxLevel: track.levels.length,
				currentEffect: level > 0 ? effectLabel(region, trackId, level) : "Not purchased",
				next: nextLevel
					? {
							level: level + 1,
							label: nextLevel.label,
							capexCost: nextLevel.capexCost,
							effect: effectLabel(region, trackId, level + 1),
							affordable: state.player.cash >= nextLevel.capexCost,
					  }
					: null,
			};
		});
}
