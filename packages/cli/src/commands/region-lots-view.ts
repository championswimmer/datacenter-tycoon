import {
	defaultLotForNewDatacenter,
	regionLotCounts,
	regionLotViews,
	regionUpgradeSummaries,
	type GameState,
	type Region,
	type RegionLotCounts,
	type RegionLotKind,
	type RegionLotView,
	type RegionUpgradeSummary,
} from "@datacenter-tycoon/game-logic";

import { formatRegionUpgradeLevels, formatRegionUtilities } from "./region-upgrades-view.js";

/** Machine-readable `region lots` payload, taken from game-logic queries and the region itself: nothing re-derived. */
export interface RegionLotsReport {
	regionId: string;
	code: string;
	city: string;
	name: string;
	grid: { cols: number; rows: number };
	lots: RegionLotView[];
	counts: RegionLotCounts;
	powerCostPerKwh: number;
	powerUsedKw: number;
	totalPowerAvailableKw: number;
	upgrades: RegionUpgradeSummary[];
	/** The lot `BuildDatacenter` would auto-pick right now (`defaultLotForNewDatacenter`); absent when the region is full. */
	defaultLotId?: string;
}

export function buildRegionLotsReport(state: GameState, region: Region): RegionLotsReport {
	const defaultLot = defaultLotForNewDatacenter(state, region.id);
	return {
		regionId: region.id,
		code: region.code,
		city: region.city,
		name: region.name,
		grid: { cols: region.grid.cols, rows: region.grid.rows },
		lots: regionLotViews(state, region.id),
		counts: regionLotCounts(state, region.id),
		powerCostPerKwh: region.powerCostPerKwh,
		powerUsedKw: region.powerUsed,
		totalPowerAvailableKw: region.totalPowerAvailable,
		upgrades: regionUpgradeSummaries(state, region.id),
		...(defaultLot ? { defaultLotId: defaultLot.id } : {}),
	};
}

const CELL_WIDTH = 5;

const INFRASTRUCTURE_LETTERS: Record<Exclude<RegionLotKind, "buildable">, { letter: string; label: string }> = {
	power_station: { letter: "P", label: "power station" },
	network_switch: { letter: "N", label: "network switch" },
	substation: { letter: "S", label: "substation" },
	cooling_plant: { letter: "C", label: "cooling plant" },
};

interface Charset {
	free: string;
	occupied: string;
	h: string;
	v: string;
	corners: { tl: string; tr: string; bl: string; br: string; tee: { top: string; bottom: string; left: string; right: string }; cross: string };
}

const UNICODE: Charset = {
	free: "·",
	occupied: "■",
	h: "─",
	v: "│",
	corners: { tl: "┌", tr: "┐", bl: "└", br: "┘", tee: { top: "┬", bottom: "┴", left: "├", right: "┤" }, cross: "┼" },
};

const ASCII: Charset = {
	free: ".",
	occupied: "#",
	h: "-",
	v: "|",
	corners: { tl: "+", tr: "+", bl: "+", br: "+", tee: { top: "+", bottom: "+", left: "+", right: "+" }, cross: "+" },
};

function center(text: string, width: number): string {
	const clipped = text.slice(0, width);
	const left = Math.floor((width - clipped.length) / 2);
	return " ".repeat(left) + clipped + " ".repeat(width - clipped.length - left);
}

/** Labels that fit a cell: the id itself when short, else the id minus a `dc-` prefix cut to the cell; unique or `■`. */
function occupantLabels(lots: readonly RegionLotView[], occupied: string): Map<string, string> {
	const raw = new Map<string, string>();
	for (const lot of lots) {
		if (lot.occupantDatacenterId === undefined) {
			continue;
		}
		const id: string = lot.occupantDatacenterId;
		const candidate = id.length <= CELL_WIDTH ? id : id.replace(/^dc[-_]/i, "").slice(0, CELL_WIDTH);
		raw.set(id, candidate.length > 0 ? candidate : occupied);
	}

	const counts = new Map<string, number>();
	for (const label of raw.values()) {
		counts.set(label, (counts.get(label) ?? 0) + 1);
	}

	return new Map([...raw].map(([id, label]) => [id, (counts.get(label) ?? 0) > 1 ? occupied : label]));
}

export interface RenderRegionLotsOptions {
	/** Plain ASCII borders and glyphs for terminals without box-drawing support. */
	ascii?: boolean;
}

/**
 * Site plan of a region: roads are the box-drawing lines between lots, infrastructure lots are letters
 * (P/N/S/C), occupied lots show the datacenter's short id (or ■), free lots are ·. Axes are labelled with the
 * `col,row` numbers accepted by `dct dc build --lot`.
 */
export function renderRegionLotsPlan(
	report: RegionLotsReport,
	state: Pick<GameState, "datacenters">,
	options: RenderRegionLotsOptions = {},
): string[] {
	const chars = options.ascii ? ASCII : UNICODE;
	const { cols, rows } = report.grid;
	const labels = occupantLabels(report.lots, chars.occupied);
	const lotAt = new Map(report.lots.map((lot) => [`${lot.col},${lot.row}`, lot]));
	const gutter = " ".repeat(String(Math.max(rows - 1, 0)).length + 2);

	const cellText = (col: number, row: number): string => {
		const lot = lotAt.get(`${col},${row}`);
		if (!lot) {
			return center("?", CELL_WIDTH);
		}
		if (lot.kind !== "buildable") {
			return center(INFRASTRUCTURE_LETTERS[lot.kind].letter, CELL_WIDTH);
		}
		if (lot.occupantDatacenterId !== undefined) {
			return center(labels.get(lot.occupantDatacenterId) ?? chars.occupied, CELL_WIDTH);
		}
		return center(chars.free, CELL_WIDTH);
	};

	const border = (kind: "top" | "mid" | "bottom"): string => {
		const [left, tee, right] =
			kind === "top"
				? [chars.corners.tl, chars.corners.tee.top, chars.corners.tr]
				: kind === "bottom"
					? [chars.corners.bl, chars.corners.tee.bottom, chars.corners.br]
					: [chars.corners.tee.left, chars.corners.cross, chars.corners.tee.right];
		return gutter + left + Array.from({ length: cols }, () => chars.h.repeat(CELL_WIDTH)).join(tee) + right;
	};

	const lines: string[] = [];
	lines.push(`${report.code} · ${report.city} · ${report.name} (${report.regionId}) — ${cols}×${rows} lots`);
	lines.push(formatRegionUtilities(report));
	lines.push(`Upgrades: ${formatRegionUpgradeLevels(report.upgrades)}  (dct region upgrade ${report.regionId})`);
	lines.push("");
	lines.push(gutter + " " + Array.from({ length: cols }, (_, col) => center(String(col), CELL_WIDTH)).join(" "));
	lines.push(border("top"));
	for (let row = 0; row < rows; row += 1) {
		const label = String(row).padStart(gutter.length - 2) + " ";
		lines.push(
			label + " " + chars.v + Array.from({ length: cols }, (_, col) => cellText(col, row)).join(chars.v) + chars.v,
		);
		lines.push(border(row === rows - 1 ? "bottom" : "mid"));
	}

	lines.push("");
	const infraKinds = new Set(report.lots.map((lot) => lot.kind));
	const legend = (Object.keys(INFRASTRUCTURE_LETTERS) as Array<keyof typeof INFRASTRUCTURE_LETTERS>)
		.filter((kind) => infraKinds.has(kind))
		.map((kind) => `${INFRASTRUCTURE_LETTERS[kind].letter} ${INFRASTRUCTURE_LETTERS[kind].label}`);
	lines.push(
		`Legend: ${[...legend, `${chars.free} free lot`, `<id> or ${chars.occupied} datacenter`, `${chars.h}${chars.v} roads`].join("  ")}`,
	);

	const { counts } = report;
	lines.push(
		`Lots: ${counts.buildable} buildable · ${counts.occupied} occupied · ${counts.free} free (${counts.total} total, ${counts.total - counts.buildable} infrastructure)`,
	);

	const occupants = report.lots.filter((lot) => lot.occupantDatacenterId !== undefined);
	if (occupants.length > 0) {
		lines.push("", "Datacenters:");
		for (const lot of occupants) {
			const dc = state.datacenters.find((candidate) => candidate.id === lot.occupantDatacenterId);
			const label = labels.get(lot.occupantDatacenterId!) ?? chars.occupied;
			lines.push(`  ${label.padEnd(CELL_WIDTH)} ${lot.occupantDatacenterId}${dc ? ` · ${dc.name}` : ""} @ ${lot.col},${lot.row} (${lot.id})`);
		}
	}

	const defaultLot = report.defaultLotId === undefined ? undefined : report.lots.find((lot) => lot.id === report.defaultLotId);
	lines.push(
		"",
		defaultLot
			? `Next auto-pick: ${defaultLot.col},${defaultLot.row} (${defaultLot.id}). Build elsewhere with: dct dc build <specId> --region ${report.regionId} --lot <col,row>`
			: "No free lots left: this region is full.",
	);

	return lines;
}

/** One line per region: `CODE city  lots free x/y`. Uses `regionLotCounts`, where y is the buildable total. */
export function formatRegionLotSummary(counts: RegionLotCounts): string {
	return `lots free ${counts.free}/${counts.buildable}`;
}
