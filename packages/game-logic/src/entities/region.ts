import { regionIdsForContractAffinity } from "../catalog/regions.js";
import type { ContractRegionAffinityKey, Datacenter, DatacenterSpec, Region, RegionId, RegionLot } from "../types.js";
import { datacenterBaseInfrastructure } from "./datacenter.js";
import { pickDefaultRegionLot } from "./region-grid.js";

export function regionPowerUsed(regionId: string, datacenters: readonly Datacenter[]): number {
	return datacenters
		.filter((dc) => dc.regionId === regionId)
		.reduce((total, dc) => total + datacenterBaseInfrastructure(dc.spec).gridImportCapacityKw, 0);
}

export function regionStaffUsed(regionId: string, datacenters: readonly Datacenter[]): number {
	return datacenters
		.filter((dc) => dc.regionId === regionId)
		.reduce((total, dc) => total + dc.spec.staffCount + dc.maintenanceStaff, 0);
}

export function regionPowerRemaining(region: Region, datacenters: Datacenter[]): number {
	return Math.max(0, region.totalPowerAvailable - regionPowerUsed(region.id, datacenters));
}

export function regionStaffRemaining(region: Region, datacenters: Datacenter[]): number {
	return Math.max(0, region.totalStaffAvailable - regionStaffUsed(region.id, datacenters));
}

/** Ids of the lots taken by datacenters (lot occupancy is derived from `Datacenter.lotId`, never stored in the grid). */
export function regionOccupiedLotIds(regionId: string, datacenters: readonly Datacenter[]): Set<string> {
	const occupied = new Set<string>();
	for (const datacenter of datacenters) {
		if (datacenter.regionId === regionId && typeof datacenter.lotId === "string") {
			occupied.add(datacenter.lotId);
		}
	}

	return occupied;
}

/**
 * The lot a new datacenter gets when the player does not pick one: the first free buildable lot in auto-pick order
 * (nearest the power station, then row, then col). `undefined` when the region has no free lot.
 */
export function regionDefaultLot(region: Region, datacenters: readonly Datacenter[]): RegionLot | undefined {
	return pickDefaultRegionLot(region.grid, regionOccupiedLotIds(region.id, datacenters));
}

/** Whether the region's power and staff pools can take `spec`. Ignores lots; see `canBuildInRegion` for the full check. */
export function regionHasPowerAndStaffFor(
	region: Region,
	spec: DatacenterSpec,
	datacenters: readonly Datacenter[],
): boolean {
	const powerNeeded = regionPowerUsed(region.id, datacenters) + datacenterBaseInfrastructure(spec).gridImportCapacityKw;
	const staffNeeded = regionStaffUsed(region.id, datacenters) + spec.staffCount;
	return powerNeeded <= region.totalPowerAvailable && staffNeeded <= region.totalStaffAvailable;
}

export type RegionBuildBlockReason = "no_free_lots" | "power" | "staff";

/** Why `spec` cannot be built in `region` right now, or `null` when it can. Checks lots, then power, then staff. */
export function regionBuildBlockReason(
	region: Region,
	spec: DatacenterSpec,
	datacenters: readonly Datacenter[],
): RegionBuildBlockReason | null {
	if (!regionDefaultLot(region, datacenters)) {
		return "no_free_lots";
	}

	const powerNeeded = regionPowerUsed(region.id, datacenters) + datacenterBaseInfrastructure(spec).gridImportCapacityKw;
	if (powerNeeded > region.totalPowerAvailable) {
		return "power";
	}

	const staffNeeded = regionStaffUsed(region.id, datacenters) + spec.staffCount;
	return staffNeeded > region.totalStaffAvailable ? "staff" : null;
}

/** True when the region has power, staff and a free lot for `spec`. */
export function canBuildInRegion(
	region: Region,
	spec: DatacenterSpec,
	datacenters: Datacenter[],
): boolean {
	return regionBuildBlockReason(region, spec, datacenters) === null;
}

export function resolveContractAffinityAllowedRegionIds(
	regions: readonly Region[],
	affinityKey?: ContractRegionAffinityKey,
): RegionId[] {
	if (!affinityKey) {
		return regions.map((region) => region.id);
	}

	return regionIdsForContractAffinity(affinityKey, regions);
}
