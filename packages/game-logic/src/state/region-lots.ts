import { extendRegionGridWithBuildableRows, pickDefaultRegionLot } from "../entities/region-grid.js";
import { generateRegionGrid } from "../sim/region-grid.js";
import type { Datacenter, GameState, Region, RegionGrid } from "../types.js";

/** A region as stored before save v15: no lot grid yet. */
export type LegacyRegion = Omit<Region, "grid"> & { grid?: RegionGrid };
/** A datacenter as stored before save v15: no lot yet. */
export type LegacyDatacenter = Omit<Datacenter, "lotId"> & { lotId?: string };

/** Any state-like object whose regions may lack a grid and whose datacenters may lack a lot. */
export interface RegionLotsInput {
	seed: number;
	map: { regions: LegacyRegion[] };
	datacenters: LegacyDatacenter[];
}

/** The same shape with grids and lot ids guaranteed. */
export type WithRegionLots<T extends RegionLotsInput> = Omit<T, "map" | "datacenters"> & {
	map: Omit<T["map"], "regions"> & { regions: Region[] };
	datacenters: Datacenter[];
};

function compareForLotAssignment(a: LegacyDatacenter, b: LegacyDatacenter): number {
	if (a.builtAtTick !== b.builtAtTick) {
		return a.builtAtTick - b.builtAtTick;
	}

	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Gives every region a lot grid (generated from `state.seed` when missing) and every datacenter a `lotId`.
 * Datacenters without a lot are assigned in `(builtAtTick, id)` order with the same auto-pick rule `BuildDatacenter`
 * uses. If a region holds more datacenters than buildable lots, its grid is extended with rows of buildable lots so this
 * never fails. Idempotent: existing grids and lot ids are kept. Used by save migration (v15) and by `BuildDatacenter`
 * for states persisted before lots existed (e.g. server-side verified-run states).
 */
export function attachRegionLots<T extends RegionLotsInput>(state: T): WithRegionLots<T> {
	const grids = new Map<string, RegionGrid>(
		state.map.regions.map((region) => [region.id, region.grid ?? generateRegionGrid(state.seed, region.id)]),
	);
	const lotIdByDatacenter = new Map<string, string>();

	for (const region of state.map.regions) {
		let grid = grids.get(region.id) as RegionGrid;
		const inRegion = state.datacenters.filter((datacenter) => datacenter.regionId === region.id);
		const occupied = new Set(inRegion.flatMap((datacenter) => (datacenter.lotId ? [datacenter.lotId] : [])));
		const unassigned = inRegion.filter((datacenter) => !datacenter.lotId).sort(compareForLotAssignment);

		for (const datacenter of unassigned) {
			let lot = pickDefaultRegionLot(grid, occupied);
			if (!lot) {
				grid = extendRegionGridWithBuildableRows(region.id, grid, 1);
				lot = pickDefaultRegionLot(grid, occupied);
			}
			if (!lot) {
				throw new Error(`Unable to assign a lot to datacenter ${datacenter.id} in region ${region.id}.`);
			}

			occupied.add(lot.id);
			lotIdByDatacenter.set(datacenter.id, lot.id);
		}

		grids.set(region.id, grid);
	}

	return {
		...state,
		map: {
			...state.map,
			regions: state.map.regions.map((region) => ({ ...region, grid: grids.get(region.id) as RegionGrid })),
		},
		datacenters: state.datacenters.map((datacenter) => ({
			...datacenter,
			lotId: (datacenter.lotId ?? lotIdByDatacenter.get(datacenter.id)) as string,
		})),
	} as WithRegionLots<T>;
}

/** True when every region has a grid and every datacenter a lot (the shape of every state written since v15). */
export function hasRegionLots(state: RegionLotsInput): boolean {
	return state.map.regions.every((region) => region.grid !== undefined) && state.datacenters.every((datacenter) => Boolean(datacenter.lotId));
}

/** Returns `state` itself when lots are already present, otherwise a copy with `attachRegionLots` applied. */
export function ensureRegionLots(state: GameState): GameState {
	return hasRegionLots(state as unknown as RegionLotsInput) ? state : (attachRegionLots(state as unknown as RegionLotsInput) as unknown as GameState);
}
