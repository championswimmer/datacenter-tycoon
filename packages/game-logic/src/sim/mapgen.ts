import { REGION_CATALOG } from "../catalog/regions.js";
import type { MapState, Region, RegionBlueprint } from "../types.js";
import { generateRegionGrid } from "./region-grid.js";
import { createRng } from "./rng.js";

const POWER_COST_VARIATION = 0.1; // ±10%
const STAFF_WAGE_VARIATION = 0.05; // ±5%

function cloneRegion(region: RegionBlueprint): RegionBlueprint {
	return { ...region };
}

function applyVariation(base: number, variation: number, rng: { next: () => number }): number {
	const delta = (rng.next() * 2 - 1) * variation;
	return Math.round(base * (1 + delta) * 100) / 100;
}

export function generateMap(seed: number): MapState {
	const rng = createRng(seed);

	// Exactly two draws per region, in catalog order. Do NOT add draws here: it would change the power cost and wage of
	// every existing seed and break replays. Region lot grids use their own independent hash (see `region-grid.ts`).
	const varied = Object.values(REGION_CATALOG).map((region) => {
		const cloned = cloneRegion(region);
		cloned.powerCostPerKwh = applyVariation(region.powerCostPerKwh, POWER_COST_VARIATION, rng);
		cloned.staffWage = Math.round(applyVariation(region.staffWage, STAFF_WAGE_VARIATION, rng));
		return cloned;
	});

	const regions: Region[] = varied.map((region) => ({
		...region,
		grid: generateRegionGrid(seed, region.id),
	}));

	return { regions };
}
