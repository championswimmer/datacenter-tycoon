import { REGION_UPGRADE_BALANCE, type RegionUpgradeLevelBalance } from "../balance/region-upgrades.js";
import type { Region, RegionId, RegionUpgradeTrackId } from "../types.js";

export function regionUpgradeLevel(region: Pick<Region, "upgrades">, trackId: RegionUpgradeTrackId): number {
	return region.upgrades?.[trackId] ?? 0;
}

/** The track's total effect at `level`; 0 when nothing is owned. */
export function regionUpgradeValue(trackId: RegionUpgradeTrackId, level: number): number {
	return level > 0 ? (REGION_UPGRADE_BALANCE[trackId].levels[level - 1]?.value ?? 0) : 0;
}

/** Fraction of the bandwidth price a datacenter in this region pays. */
export function regionBandwidthPriceMultiplier(region: Pick<Region, "upgrades">): number {
	return 1 - regionUpgradeValue("carrierPeering", regionUpgradeLevel(region, "carrierPeering"));
}

export type RegionUpgradeFailureCode = "unknown_track" | "max_level" | "invalid_level";

export class RegionUpgradeError extends Error {
	readonly data: { code: RegionUpgradeFailureCode; regionId: RegionId; trackId: string };

	constructor(message: string, data: RegionUpgradeError["data"]) {
		super(message);
		this.name = "RegionUpgradeError";
		this.data = data;
	}
}

/** Levels are bought one at a time: `targetLevel` must be the one above what the region owns. */
export function validateRegionUpgrade(
	region: Region,
	trackId: RegionUpgradeTrackId,
	targetLevel: number,
): RegionUpgradeLevelBalance {
	const fail = (code: RegionUpgradeFailureCode, message: string): never => {
		throw new RegionUpgradeError(message, { code, regionId: region.id, trackId });
	};
	// `hasOwn`: replayed actions are untrusted, so "toString" and the like must not pass as a track.
	if (!Object.hasOwn(REGION_UPGRADE_BALANCE, trackId)) {
		fail("unknown_track", `Unknown region upgrade: ${trackId}`);
	}

	const track = REGION_UPGRADE_BALANCE[trackId];
	const level = regionUpgradeLevel(region, trackId);
	if (level >= track.levels.length) {
		fail("max_level", `${track.label} is already at its highest level in ${region.name}`);
	}
	if (targetLevel !== level + 1) {
		fail("invalid_level", `${track.label} in ${region.name} is at level ${level}; level ${targetLevel} cannot be bought`);
	}

	return track.levels[level]!;
}

/** The region with `targetLevel` owned. Call `validateRegionUpgrade` first. */
export function applyRegionUpgrade(region: Region, trackId: RegionUpgradeTrackId, targetLevel: number): Region {
	const previous = regionUpgradeValue(trackId, regionUpgradeLevel(region, trackId));
	const next = regionUpgradeValue(trackId, targetLevel);
	const upgraded: Region = { ...region, upgrades: { ...region.upgrades, [trackId]: targetLevel } };

	if (trackId === "gridCapacity") {
		upgraded.totalPowerAvailable = region.totalPowerAvailable + (next - previous);
	}
	if (trackId === "powerTariff") {
		const listPrice = region.powerCostPerKwh / (1 - previous);
		upgraded.powerCostPerKwh = Math.round(listPrice * (1 - next) * 1_000_000) / 1_000_000;
	}

	return upgraded;
}
