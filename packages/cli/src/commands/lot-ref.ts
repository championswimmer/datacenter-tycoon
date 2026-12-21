import { regionLotId } from "@datacenter-tycoon/game-logic";

/**
 * A parsed `--lot` value. Either a full lot id (`<regionId>:<col>:<row>`, which names its own region)
 * or a `col,row` shorthand that is resolved against whichever region the command targets.
 */
export type LotRef =
	| { form: "id"; lotId: string; regionId: string; col: number; row: number }
	| { form: "coords"; col: number; row: number };

const FULL_LOT_ID_PATTERN = /^([^:\s]+):(\d+):(\d+)$/;
const COORDS_PATTERN = /^(\d+)\s*,\s*(\d+)$/;

export const LOT_FLAG_HINT = "--lot <lotId|col,row>";

/** Parse a raw `--lot` value. Syntax only: whether the lot exists is the reducer's call. */
export function parseLotRef(raw: string): LotRef {
	const value = raw.trim();
	const full = FULL_LOT_ID_PATTERN.exec(value);
	if (full) {
		return { form: "id", lotId: value, regionId: full[1]!, col: Number(full[2]), row: Number(full[3]) };
	}

	const coords = COORDS_PATTERN.exec(value);
	if (coords) {
		return { form: "coords", col: Number(coords[1]), row: Number(coords[2]) };
	}

	throw new Error(
		`Invalid --lot value "${raw}": expected a lot id like us_west:3:4 or a col,row pair like 3,4. ` +
			"Run 'dct region lots <regionId>' to see the lots of a region.",
	);
}

/**
 * Resolve a lot reference against the region it will be built in.
 * Throws when a full lot id names a different region than `regionId`.
 */
export function resolveLotRef(ref: LotRef, regionId: string): { lotId: string; col: number; row: number } {
	if (ref.form === "id") {
		if (ref.regionId !== regionId) {
			throw new Error(`Lot ${ref.lotId} belongs to region ${ref.regionId}, not ${regionId}. Pass --region ${ref.regionId} or pick a lot in ${regionId}.`);
		}
		return { lotId: ref.lotId, col: ref.col, row: ref.row };
	}

	return { lotId: regionLotId(regionId, ref.col, ref.row), col: ref.col, row: ref.row };
}
