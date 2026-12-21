import type { InfrastructureKind, RegionGrid, RegionLot, RegionLotKind } from "../types.js";

/**
 * Pure helpers over a region's lot grid (plan 057). They never look at datacenters: occupancy lives in
 * `query/region-lots.ts` and `entities/region.ts`.
 */

export const INFRASTRUCTURE_LOT_KINDS: readonly InfrastructureKind[] = [
	"power_station",
	"network_switch",
	"substation",
	"cooling_plant",
];

export function isInfrastructureLotKind(kind: RegionLotKind): kind is InfrastructureKind {
	return kind !== "buildable";
}

/** The canonical lot id: `${regionId}:${col}:${row}`. */
export function regionLotId(regionId: string, col: number, row: number): string {
	return `${regionId}:${col}:${row}`;
}

/** The lot at `(col, row)`, or `undefined` when outside the grid. */
export function regionGridLotAt(grid: RegionGrid, col: number, row: number): RegionLot | undefined {
	if (!Number.isInteger(col) || !Number.isInteger(row) || col < 0 || row < 0 || col >= grid.cols || row >= grid.rows) {
		return undefined;
	}

	return grid.lots[row * grid.cols + col];
}

/**
 * One road along a grid line, in lot-grid coordinates (lot `(col, row)` covers `[col, col + 1] x [row, row + 1]`).
 *
 * - `orientation: "horizontal"`: the road runs along `y = position` from `x = from` to `x = to`.
 * - `orientation: "vertical"`: the road runs along `x = position` from `y = from` to `y = to`.
 *
 * `perimeter` is true for the four roads that frame the region.
 */
export interface RegionRoadSegment {
	orientation: "horizontal" | "vertical";
	position: number;
	from: number;
	to: number;
	perimeter: boolean;
}

/**
 * Every road of a grid: one segment per grid line, `rows + 1` horizontal ones (position `0..rows`, spanning
 * `0..cols`) followed by `cols + 1` vertical ones (position `0..cols`, spanning `0..rows`). Lines cross at integer
 * coordinates, so a renderer that needs junctions can intersect them. Pure and deterministic; depends only on the
 * grid size.
 */
export function regionGridRoads(grid: Pick<RegionGrid, "cols" | "rows">): RegionRoadSegment[] {
	const roads: RegionRoadSegment[] = [];
	for (let y = 0; y <= grid.rows; y += 1) {
		roads.push({ orientation: "horizontal", position: y, from: 0, to: grid.cols, perimeter: y === 0 || y === grid.rows });
	}
	for (let x = 0; x <= grid.cols; x += 1) {
		roads.push({ orientation: "vertical", position: x, from: 0, to: grid.rows, perimeter: x === 0 || x === grid.cols });
	}

	return roads;
}

function manhattan(a: Pick<RegionLot, "col" | "row">, b: Pick<RegionLot, "col" | "row">): number {
	return Math.abs(a.col - b.col) + Math.abs(a.row - b.row);
}

/**
 * All `buildable` lots in the order a datacenter is auto-placed when the player does not choose a lot: nearest to the
 * (nearest) power station by Manhattan distance, then lower `row`, then lower `col`. Without a power station the
 * distance is 0 for every lot, i.e. plain row-major order.
 */
export function regionLotAutoPickOrder(grid: RegionGrid): RegionLot[] {
	const stations = grid.lots.filter((lot) => lot.kind === "power_station");
	const distance = (lot: RegionLot): number =>
		stations.length === 0 ? 0 : Math.min(...stations.map((station) => manhattan(lot, station)));

	return grid.lots
		.filter((lot) => lot.kind === "buildable")
		.map((lot) => ({ lot, distance: distance(lot) }))
		.sort((a, b) => a.distance - b.distance || a.lot.row - b.lot.row || a.lot.col - b.lot.col)
		.map((entry) => entry.lot);
}

/** The first free buildable lot in `regionLotAutoPickOrder`, or `undefined` when the region is full. */
export function pickDefaultRegionLot(grid: RegionGrid, occupiedLotIds: ReadonlySet<string>): RegionLot | undefined {
	return regionLotAutoPickOrder(grid).find((lot) => !occupiedLotIds.has(lot.id));
}

/**
 * Returns a copy of `grid` with `extraRows` more rows of `buildable` lots appended at the bottom (row-major order is
 * preserved, existing lots are untouched). Used by save migration so a region with more datacenters than lots never
 * fails to load.
 */
export function extendRegionGridWithBuildableRows(regionId: string, grid: RegionGrid, extraRows: number): RegionGrid {
	if (extraRows <= 0) {
		return grid;
	}

	const lots = [...grid.lots];
	for (let row = grid.rows; row < grid.rows + extraRows; row += 1) {
		for (let col = 0; col < grid.cols; col += 1) {
			lots.push({ id: regionLotId(regionId, col, row), col, row, kind: "buildable" });
		}
	}

	return { cols: grid.cols, rows: grid.rows + extraRows, lots };
}
