import assert from "node:assert/strict";
import test from "node:test";

import { generateRegionGrid } from "../sim/region-grid.js";
import type { RegionGrid, RegionLotKind } from "../types.js";
import {
	extendRegionGridWithBuildableRows,
	pickDefaultRegionLot,
	regionGridLotAt,
	regionGridRoads,
	regionLotAutoPickOrder,
	regionLotId,
} from "./region-grid.js";

function gridFrom(rows: string[]): RegionGrid {
	const kinds: Record<string, RegionLotKind> = { ".": "buildable", P: "power_station", N: "network_switch", S: "substation", C: "cooling_plant" };
	const cols = rows[0]!.length;
	return {
		cols,
		rows: rows.length,
		lots: rows.flatMap((line, row) =>
			[...line].map((char, col) => ({ id: regionLotId("r", col, row), col, row, kind: kinds[char]! })),
		),
	};
}

test("regionGridRoads emits one segment per grid line, perimeter flagged", () => {
	const roads = regionGridRoads({ cols: 3, rows: 2 });
	assert.equal(roads.length, 3 + 4); // rows + 1 horizontals, cols + 1 verticals
	assert.deepEqual(roads[0], { orientation: "horizontal", position: 0, from: 0, to: 3, perimeter: true });
	assert.deepEqual(roads[1], { orientation: "horizontal", position: 1, from: 0, to: 3, perimeter: false });
	assert.deepEqual(roads[2], { orientation: "horizontal", position: 2, from: 0, to: 3, perimeter: true });
	assert.deepEqual(roads[3], { orientation: "vertical", position: 0, from: 0, to: 2, perimeter: true });
	assert.deepEqual(roads[5], { orientation: "vertical", position: 2, from: 0, to: 2, perimeter: false });
	assert.deepEqual(roads[6], { orientation: "vertical", position: 3, from: 0, to: 2, perimeter: true });
});

test("regionGridLotAt bounds-checks", () => {
	const grid = generateRegionGrid(1, "us_east");
	assert.equal(regionGridLotAt(grid, 0, 0)?.id, "us_east:0:0");
	assert.equal(regionGridLotAt(grid, grid.cols, 0), undefined);
	assert.equal(regionGridLotAt(grid, -1, 0), undefined);
	assert.equal(regionGridLotAt(grid, 0.5, 0), undefined);
});

test("auto-pick order is nearest the power station, then row, then col", () => {
	const grid = gridFrom([
		"P...",
		"..N.",
		"....",
	]);
	const order = regionLotAutoPickOrder(grid).map((lot) => `${lot.col},${lot.row}`);
	assert.deepEqual(order, ["1,0", "0,1", "2,0", "1,1", "0,2", "3,0", "1,2", "3,1", "2,2", "3,2"]);
});

test("auto-pick order without a power station is plain row-major", () => {
	const grid = gridFrom(["..", "N."]);
	assert.deepEqual(
		regionLotAutoPickOrder(grid).map((lot) => lot.id),
		["r:0:0", "r:1:0", "r:1:1"],
	);
});

test("pickDefaultRegionLot skips occupied lots and returns undefined when full", () => {
	const grid = gridFrom(["P..", "..N"]);
	const order = regionLotAutoPickOrder(grid);
	assert.equal(pickDefaultRegionLot(grid, new Set())?.id, order[0]!.id);
	assert.equal(pickDefaultRegionLot(grid, new Set([order[0]!.id]))?.id, order[1]!.id);
	assert.equal(pickDefaultRegionLot(grid, new Set(order.map((lot) => lot.id))), undefined);
});

test("extendRegionGridWithBuildableRows appends buildable rows and keeps existing lots", () => {
	const grid = gridFrom(["P..", "..N"]);
	const extended = extendRegionGridWithBuildableRows("r", grid, 2);
	assert.equal(extended.rows, 4);
	assert.equal(extended.lots.length, 12);
	assert.deepEqual(extended.lots.slice(0, 6), grid.lots);
	assert.ok(extended.lots.slice(6).every((lot) => lot.kind === "buildable" && lot.row >= 2));
	assert.equal(extended.lots[11]!.id, "r:2:3");
	assert.equal(extendRegionGridWithBuildableRows("r", grid, 0), grid);
});
