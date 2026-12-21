import {
	REGION_GRID_COOLING_PLANT_COUNT,
	REGION_GRID_INFRASTRUCTURE_SPREAD_JITTER,
	REGION_GRID_MAX_COLS,
	REGION_GRID_MAX_ROWS,
	REGION_GRID_MIN_BUILDABLE_LOTS,
	REGION_GRID_MIN_COLS,
	REGION_GRID_MIN_ROWS,
	REGION_GRID_NETWORK_SWITCH_COUNT,
	REGION_GRID_POWER_STATION_COUNT,
	REGION_GRID_SUBSTATION_COUNT,
} from "../balance/region-grid.js";
import { regionLotId } from "../entities/region-grid.js";
import type { InfrastructureKind, RegionGrid, RegionLot } from "../types.js";
import { createRng, type Rng } from "./rng.js";

/** Mixed into the seed so region grids never share a stream with other consumers of `(seed, regionId)`. */
const REGION_GRID_SALT = 0x10751d;

/** Stable 32-bit FNV-1a hash of a string. */
function hashString(text: string): number {
	let hash = 0x811c9dc5;
	for (let index = 0; index < text.length; index += 1) {
		hash ^= text.charCodeAt(index);
		hash = Math.imul(hash, 0x01000193);
	}

	return hash >>> 0;
}

function mixHash(...values: number[]): number {
	let hash = 0x811c9dc5;
	for (const value of values) {
		hash ^= value | 0;
		hash = Math.imul(hash, 0x01000193);
		hash ^= hash >>> 15;
		hash = Math.imul(hash, 0x2c1b3c6d);
		hash ^= hash >>> 12;
	}

	return hash >>> 0;
}

/**
 * The seed of a region's layout stream: an independent hash of the game seed and the region id. It never touches
 * `GameState.rngState` or the `generateMap` stream, so existing seeds keep their power costs and wages.
 */
export function regionGridSeed(gameSeed: number, regionId: string): number {
	return mixHash(gameSeed >>> 0, hashString(regionId), REGION_GRID_SALT);
}

function randomInt(rng: Rng, min: number, max: number): number {
	return min + Math.floor(rng.next() * (max - min + 1));
}

function randomCount(rng: Rng, range: { readonly min: number; readonly max: number }): number {
	return randomInt(rng, range.min, range.max);
}

interface Cell {
	col: number;
	row: number;
}

function manhattan(a: Cell, b: Cell): number {
	return Math.abs(a.col - b.col) + Math.abs(a.row - b.row);
}

function isPerimeter(cell: Cell, cols: number, rows: number): boolean {
	return cell.col === 0 || cell.row === 0 || cell.col === cols - 1 || cell.row === rows - 1;
}

/**
 * Picks the free cell with the best score; one `rng` draw per candidate (in row-major order) keeps the stream
 * length independent of earlier choices. `score` receives the candidate and its jitter in `[0, 1)`.
 */
function pickCell(candidates: readonly Cell[], rng: Rng, score: (cell: Cell, jitter: number) => number): Cell {
	let best: Cell | undefined;
	let bestScore = -Infinity;
	for (const cell of candidates) {
		const value = score(cell, rng.next());
		if (value > bestScore) {
			best = cell;
			bestScore = value;
		}
	}

	if (!best) {
		throw new Error("Region grid has no free cell left for infrastructure.");
	}

	return best;
}

/**
 * Generates the lot grid of one region, deterministically from `(gameSeed, regionId)` (plan 057).
 *
 * Layout rules:
 * - size is drawn within `REGION_GRID_MIN/MAX_COLS/ROWS`;
 * - exactly one `power_station`, on the perimeter of the grid;
 * - `network_switch`, `substation` and an optional `cooling_plant` are spread out: each is placed on the free cell
 *   farthest (Manhattan, plus a little jitter) from the infrastructure already placed;
 * - everything else is `buildable`, at least `REGION_GRID_MIN_BUILDABLE_LOTS` lots.
 *
 * Pure: no state, no `Math.random`, no shared RNG stream.
 */
export function generateRegionGrid(gameSeed: number, regionId: string): RegionGrid {
	const rng = createRng(regionGridSeed(gameSeed, regionId));
	const cols = randomInt(rng, REGION_GRID_MIN_COLS, REGION_GRID_MAX_COLS);
	const rows = randomInt(rng, REGION_GRID_MIN_ROWS, REGION_GRID_MAX_ROWS);
	const counts: ReadonlyArray<readonly [InfrastructureKind, number]> = [
		["power_station", randomCount(rng, REGION_GRID_POWER_STATION_COUNT)],
		["network_switch", randomCount(rng, REGION_GRID_NETWORK_SWITCH_COUNT)],
		["substation", randomCount(rng, REGION_GRID_SUBSTATION_COUNT)],
		["cooling_plant", randomCount(rng, REGION_GRID_COOLING_PLANT_COUNT)],
	];

	const free: Cell[] = [];
	for (let row = 0; row < rows; row += 1) {
		for (let col = 0; col < cols; col += 1) {
			free.push({ col, row });
		}
	}

	const placed: Cell[] = [];
	const kindAt = new Map<string, InfrastructureKind>();
	const key = (cell: Cell): string => `${cell.col}:${cell.row}`;

	for (const [kind, count] of counts) {
		for (let index = 0; index < count; index += 1) {
			const candidates = free.filter((cell) => !kindAt.has(key(cell)));
			const chosen =
				kind === "power_station"
					? pickCell(
							candidates.filter((cell) => isPerimeter(cell, cols, rows)),
							rng,
							(_cell, jitter) => jitter,
						)
					: pickCell(candidates, rng, (cell, jitter) => {
							const nearest = placed.length === 0 ? 0 : Math.min(...placed.map((other) => manhattan(cell, other)));
							return nearest + jitter * REGION_GRID_INFRASTRUCTURE_SPREAD_JITTER;
						});
			kindAt.set(key(chosen), kind);
			placed.push(chosen);
		}
	}

	const lots: RegionLot[] = free.map((cell) => ({
		id: regionLotId(regionId, cell.col, cell.row),
		col: cell.col,
		row: cell.row,
		kind: kindAt.get(key(cell)) ?? "buildable",
	}));

	const buildable = lots.filter((lot) => lot.kind === "buildable").length;
	if (buildable < REGION_GRID_MIN_BUILDABLE_LOTS) {
		throw new Error(
			`Region grid for ${regionId} has ${buildable} buildable lots, below the minimum of ${REGION_GRID_MIN_BUILDABLE_LOTS}. Adjust balance/region-grid.ts.`,
		);
	}

	return { cols, rows, lots };
}
