import type { Money, RegionUpgradeCategory, RegionUpgradeTrackId } from "../types.js";

export interface RegionUpgradeLevelBalance {
	label: string;
	capexCost: Money;
	/**
	 * Total effect once this level is owned (not the step from the level below): extra grid kW for `gridCapacity`,
	 * fraction off the price for `powerTariff` and `carrierPeering`.
	 */
	value: number;
}

export interface RegionUpgradeTrackBalance {
	category: RegionUpgradeCategory;
	label: string;
	levels: readonly RegionUpgradeLevelBalance[];
}

export const REGION_UPGRADE_BALANCE: Record<RegionUpgradeTrackId, RegionUpgradeTrackBalance> = {
	gridCapacity: {
		category: "power",
		label: "Grid expansion",
		levels: [
			{ label: "Substation tie-in", capexCost: 600_000, value: 1_000 },
			{ label: "Second feeder", capexCost: 1_200_000, value: 2_500 },
			{ label: "Transmission line", capexCost: 2_400_000, value: 5_000 },
		],
	},
	powerTariff: {
		category: "power",
		label: "Power tariff",
		levels: [
			{ label: "Industrial tariff", capexCost: 300_000, value: 0.08 },
			{ label: "Power purchase agreement", capexCost: 700_000, value: 0.15 },
			{ label: "Direct grid contract", capexCost: 1_500_000, value: 0.2 },
		],
	},
	carrierPeering: {
		category: "network",
		label: "Carrier peering",
		levels: [
			{ label: "Carrier hotel", capexCost: 400_000, value: 0.1 },
			{ label: "Internet exchange peering", capexCost: 900_000, value: 0.18 },
			{ label: "Private backbone", capexCost: 1_800_000, value: 0.25 },
		],
	},
};
