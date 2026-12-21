import assert from "node:assert/strict";
import test from "node:test";

import {
	REGION_GRID_MAX_COLS,
	REGION_GRID_MAX_ROWS,
	REGION_GRID_MIN_BUILDABLE_LOTS,
	REGION_GRID_MIN_COLS,
	REGION_GRID_MIN_ROWS,
} from "../balance/region-grid.js";
import { REGION_CATALOG } from "../catalog/regions.js";
import { newGame } from "../state/newGame.js";
import { generateMap } from "./mapgen.js";
import { generateRegionGrid, regionGridSeed } from "./region-grid.js";

const REGION_IDS = Object.keys(REGION_CATALOG);

function countKind(grid: ReturnType<typeof generateRegionGrid>, kind: string): number {
	return grid.lots.filter((lot) => lot.kind === kind).length;
}

test("generateRegionGrid is deterministic per (seed, regionId)", () => {
	assert.deepEqual(generateRegionGrid(42, "us_east"), generateRegionGrid(42, "us_east"));
	assert.notDeepEqual(generateRegionGrid(42, "us_east"), generateRegionGrid(42, "us_west"));
	assert.notDeepEqual(generateRegionGrid(42, "us_east"), generateRegionGrid(43, "us_east"));
	assert.notEqual(regionGridSeed(42, "us_east"), regionGridSeed(42, "us_west"));
	// Unnormalized seeds behave like their uint32 form (newGame normalizes the same way).
	assert.deepEqual(generateRegionGrid(-1, "eu_west"), generateRegionGrid(0xffffffff, "eu_west"));
});

test("generated grids respect size, infrastructure and buildable-lot invariants for many seeds", () => {
	for (let seed = 0; seed < 150; seed += 1) {
		for (const regionId of REGION_IDS) {
			const grid = generateRegionGrid(seed * 7919, regionId);
			assert.ok(grid.cols >= REGION_GRID_MIN_COLS && grid.cols <= REGION_GRID_MAX_COLS, `cols ${grid.cols}`);
			assert.ok(grid.rows >= REGION_GRID_MIN_ROWS && grid.rows <= REGION_GRID_MAX_ROWS, `rows ${grid.rows}`);
			assert.equal(grid.lots.length, grid.cols * grid.rows);

			grid.lots.forEach((lot, index) => {
				assert.equal(index, lot.row * grid.cols + lot.col, "lots are row-major");
				assert.equal(lot.id, `${regionId}:${lot.col}:${lot.row}`);
			});

			assert.equal(countKind(grid, "power_station"), 1);
			assert.ok(countKind(grid, "network_switch") >= 1 && countKind(grid, "network_switch") <= 2);
			assert.ok(countKind(grid, "substation") >= 1 && countKind(grid, "substation") <= 2);
			assert.ok(countKind(grid, "cooling_plant") <= 1);
			assert.ok(countKind(grid, "buildable") >= REGION_GRID_MIN_BUILDABLE_LOTS);

			const station = grid.lots.find((lot) => lot.kind === "power_station")!;
			assert.ok(
				station.col === 0 || station.row === 0 || station.col === grid.cols - 1 || station.row === grid.rows - 1,
				"the power station sits on the perimeter",
			);

			const infrastructure = grid.lots.filter((lot) => lot.kind !== "buildable");
			for (const a of infrastructure) {
				for (const b of infrastructure) {
					if (a !== b) {
						assert.ok(
							Math.abs(a.col - b.col) + Math.abs(a.row - b.row) >= 2,
							`infrastructure ${a.id} and ${b.id} must not be adjacent`,
						);
					}
				}
			}
		}
	}
});

test("grid sizes vary across regions and seeds", () => {
	const sizes = new Set<string>();
	for (let seed = 0; seed < 40; seed += 1) {
		for (const regionId of REGION_IDS) {
			const grid = generateRegionGrid(seed, regionId);
			sizes.add(`${grid.cols}x${grid.rows}`);
		}
	}
	assert.ok(sizes.size >= 6, `expected varied sizes, got ${[...sizes].join(",")}`);
});

test("generateMap keeps power cost and staff wage byte-identical to the pre-grid stream", () => {
	// Captured from generateMap before region grids existed. Adding RNG draws to mapgen would change these.
	const expected: Record<number, Record<string, [number, number]>> = {
		42: {
			us_east: [0.08, 6466], us_west: [0.06, 6280], eu_west: [0.17, 5866], eu_central: [0.16, 6055],
			ap_northeast: [0.17, 5056], ap_southeast: [0.17, 5399], sa_east: [0.14, 2231], me_central: [0.08, 4225],
		},
		1337: {
			us_east: [0.07, 6298], us_west: [0.06, 6264], eu_west: [0.18, 5780], eu_central: [0.17, 6009],
			ap_northeast: [0.16, 5092], ap_southeast: [0.19, 5039], sa_east: [0.13, 2251], me_central: [0.08, 4351],
		},
		987654321: {
			us_east: [0.09, 6263], us_west: [0.05, 6431], eu_west: [0.18, 5778], eu_central: [0.17, 5919],
			ap_northeast: [0.15, 5102], ap_southeast: [0.2, 5316], sa_east: [0.14, 2229], me_central: [0.08, 4098],
		},
	};
	for (const [seed, regions] of Object.entries(expected)) {
		const actual = Object.fromEntries(
			generateMap(Number(seed)).regions.map((region) => [region.id, [region.powerCostPerKwh, region.staffWage]]),
		);
		assert.deepEqual(actual, regions, `seed ${seed}`);
	}
});

test("newGame gives every region a grid derived from the game seed", () => {
	const state = newGame(42);
	assert.equal(state.seed, 42);
	assert.equal(state.map.regions.length, 8);
	for (const region of state.map.regions) {
		assert.deepEqual(region.grid, generateRegionGrid(42, region.id));
	}
});
