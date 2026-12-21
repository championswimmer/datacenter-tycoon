import { formatRegionLabel } from "./region-labels.js";

/** `error.data.code` values the game-logic `BuildDatacenter` reducer raises for lot problems. */
export const LOT_ERROR_CODES = ["lot_not_found", "lot_not_buildable", "lot_occupied", "region_full"] as const;
export type LotErrorCode = (typeof LOT_ERROR_CODES)[number];

export interface LotErrorPayload {
	code: LotErrorCode;
	regionId?: string;
	lotId?: string;
	occupantDatacenterId?: string;
	[key: string]: unknown;
}

export function isLotErrorCode(code: unknown): code is LotErrorCode {
	return typeof code === "string" && (LOT_ERROR_CODES as readonly string[]).includes(code);
}

/** Friendly one-line explanation (with a next step) for a lot error payload. */
export function formatLotErrorMessage(payload: LotErrorPayload): string {
	const region = typeof payload.regionId === "string" ? formatRegionLabel(payload.regionId) : "that region";
	const regionArg = typeof payload.regionId === "string" ? payload.regionId : "<regionId>";
	const lot = typeof payload.lotId === "string" ? payload.lotId : "that lot";
	const hint = `Run 'dct region lots ${regionArg}' to see free lots.`;

	switch (payload.code) {
		case "lot_not_found":
			return `Cannot build: lot ${lot} does not exist in ${region}. ${hint}`;
		case "lot_not_buildable":
			return `Cannot build: lot ${lot} is reserved for regional infrastructure (power station, network switch, substation or cooling plant). ${hint}`;
		case "lot_occupied": {
			const occupant = typeof payload.occupantDatacenterId === "string" ? ` by ${payload.occupantDatacenterId}` : "";
			return `Cannot build: lot ${lot} in ${region} is already occupied${occupant}. ${hint}`;
		}
		case "region_full":
			return `Cannot build: ${region} has no free lots left. Build in another region with --region. ${hint}`;
	}
}

/** An Error whose message is friendly and whose `data` matches the reducer's, so `--json` reports the same code. */
export function createLotError(payload: LotErrorPayload): Error & { data: LotErrorPayload } {
	const error = new Error(formatLotErrorMessage(payload)) as Error & { data: LotErrorPayload };
	error.data = payload;
	return error;
}
