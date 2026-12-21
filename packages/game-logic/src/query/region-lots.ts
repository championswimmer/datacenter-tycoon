import { regionLotAutoPickOrder } from "../entities/region-grid.js";
import { regionOccupiedLotIds } from "../entities/region.js";
import type { DatacenterId, GameState, RegionId, RegionLot } from "../types.js";

/**
 * Read-only region lot queries shared by every client (2D web, 3D web, CLI). Occupancy is derived from
 * `Datacenter.lotId`; nothing here writes state. Unknown regions yield empty results, not errors.
 */

type RegionLotState = Pick<GameState, "map" | "datacenters">;

/** A lot plus its derived occupancy. */
export interface RegionLotView extends RegionLot {
	/** The datacenter standing on this lot. Omitted when the lot is free or is infrastructure. */
	occupantDatacenterId?: DatacenterId;
	/** True when a new datacenter can be built here right now: `buildable` kind and no occupant. */
	available: boolean;
}

export interface RegionLotCounts {
	/** Every lot of the grid. */
	total: number;
	/** Lots of kind `buildable` (infrastructure lots excluded). */
	buildable: number;
	/** Buildable lots that already host a datacenter. */
	occupied: number;
	/** Buildable lots still free (`buildable - occupied`). */
	free: number;
}

function findRegion(state: RegionLotState, regionId: RegionId) {
	return state.map.regions.find((region) => region.id === regionId);
}

/** Every lot of the region (row-major) with its occupant and availability. */
export function regionLotViews(state: RegionLotState, regionId: RegionId): RegionLotView[] {
	const region = findRegion(state, regionId);
	if (!region) {
		return [];
	}

	const occupantByLot = new Map<string, DatacenterId>();
	for (const datacenter of state.datacenters) {
		if (datacenter.regionId === regionId && typeof datacenter.lotId === "string") {
			occupantByLot.set(datacenter.lotId, datacenter.id);
		}
	}

	return region.grid.lots.map((lot) => {
		const occupantDatacenterId = occupantByLot.get(lot.id);
		const view: RegionLotView = {
			...lot,
			available: lot.kind === "buildable" && occupantDatacenterId === undefined,
		};
		if (occupantDatacenterId !== undefined) {
			view.occupantDatacenterId = occupantDatacenterId;
		}

		return view;
	});
}

/**
 * Free buildable lots, in auto-pick order (nearest the power station, then row, then col). Element 0, when present,
 * is exactly the lot `BuildDatacenter` chooses when `lotId` is omitted.
 */
export function availableRegionLots(state: RegionLotState, regionId: RegionId): RegionLot[] {
	const region = findRegion(state, regionId);
	if (!region) {
		return [];
	}

	const occupied = regionOccupiedLotIds(regionId, state.datacenters);
	return regionLotAutoPickOrder(region.grid).filter((lot) => !occupied.has(lot.id));
}

/** Lot totals of a region: `{ total, buildable, occupied, free }`. All zero for an unknown region. */
export function regionLotCounts(state: RegionLotState, regionId: RegionId): RegionLotCounts {
	const region = findRegion(state, regionId);
	if (!region) {
		return { total: 0, buildable: 0, occupied: 0, free: 0 };
	}

	const occupiedIds = regionOccupiedLotIds(regionId, state.datacenters);
	const buildableLots = region.grid.lots.filter((lot) => lot.kind === "buildable");
	const occupied = buildableLots.filter((lot) => occupiedIds.has(lot.id)).length;
	return {
		total: region.grid.lots.length,
		buildable: buildableLots.length,
		occupied,
		free: buildableLots.length - occupied,
	};
}

/** The lot a datacenter stands on, or `undefined` for an unknown datacenter / lot. */
export function datacenterLot(state: RegionLotState, dcId: DatacenterId): RegionLot | undefined {
	const datacenter = state.datacenters.find((candidate) => candidate.id === dcId);
	if (!datacenter) {
		return undefined;
	}

	return findRegion(state, datacenter.regionId)?.grid.lots.find((lot) => lot.id === datacenter.lotId);
}

/**
 * The lot `BuildDatacenter` picks when `lotId` is omitted, so UIs can preselect the same lot the reducer would choose.
 * `undefined` when the region has no free buildable lot (the reducer would throw `region_full`).
 */
export function defaultLotForNewDatacenter(state: RegionLotState, regionId: RegionId): RegionLot | undefined {
	return availableRegionLots(state, regionId)[0];
}
