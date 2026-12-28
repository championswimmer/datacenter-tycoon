import type { Action, DatacenterId, DatacenterSpecId, GameState, RackPlacementId, RackSpecId, RegionId } from "@datacenter-tycoon/game-logic";
import { REGION_CATALOG, datacenterLot, regionLotViews } from "@datacenter-tycoon/game-logic";
import { DctClient } from "../client/client.js";
import type { ParsedArgv } from "../argv.js";
import {
	appendOnlineSyncToCommandResult,
	syncLeaderboardFromCommand,
} from "../online/sync.js";
import {
	createShortId,
	hasRegionMap,
	parseInteger,
	requirePositional,
	withClient,
	writeCommandResult,
	type CommandClient,
	type CommandClientFactory,
} from "./common.js";
import { createLotError } from "./lot-errors.js";
import { LOT_FLAG_HINT, parseLotRef, resolveLotRef, type LotRef } from "./lot-ref.js";

const datacenterId = (value: string): DatacenterId => value as DatacenterId;
const datacenterSpecId = (value: string): DatacenterSpecId => value as DatacenterSpecId;
const rackPlacementId = (value: string): RackPlacementId => value as RackPlacementId;
const rackSpecId = (value: string): RackSpecId => value as RackSpecId;
const regionId = (value: string): RegionId => value as RegionId;

function getOptionalStringFlag(parsed: ParsedArgv, flag: string): string | undefined {
	const value = parsed.flags[flag];
	return typeof value === "string" ? value : undefined;
}

const FIRST_REGION = Object.values(REGION_CATALOG)[0]!;
const FIRST_REGION_ID = FIRST_REGION.id;

function describeRegion(regionIdValue: string): {
	id: string;
	code?: string;
	city?: string;
	name?: string;
	label: string;
	powerCostPerKwh?: number;
	staffWagePerMonth?: number;
} {
	const region = REGION_CATALOG[regionIdValue] ?? Object.values(REGION_CATALOG).find((entry) => entry.id === regionIdValue);
	if (!region) {
		return { id: regionIdValue, label: regionIdValue };
	}

	return {
		id: region.id,
		code: region.code,
		city: region.city,
		name: region.name,
		label: `${region.code} · ${region.city} · ${region.name}`,
		powerCostPerKwh: region.powerCostPerKwh,
		staffWagePerMonth: region.staffWage,
	};
}

/** The daemon snapshot, or undefined when the daemon answered with something that is not a game state. */
async function fetchSnapshot(client: CommandClient): Promise<GameState | undefined> {
	const result = await client.query({ kind: "snapshot" });
	return hasRegionMap(result) ? result : undefined;
}

/**
 * Early, friendly check of a requested lot against the daemon snapshot. Errors carry the same
 * `data.code` the reducer uses; the reducer stays the authority and re-checks on dispatch.
 */
function preflightLot(snapshot: GameState, regionIdValue: string, lot: { lotId: string; col: number; row: number }): void {
	const region = snapshot.map.regions.find((candidate) => candidate.id === regionIdValue);
	if (!region) {
		return;
	}

	const view = regionLotViews(snapshot, region.id).find((candidate) => candidate.id === lot.lotId);
	if (!view) {
		const error = createLotError({ code: "lot_not_found", regionId: region.id, lotId: lot.lotId });
		error.message += ` (grid is cols 0-${region.grid.cols - 1}, rows 0-${region.grid.rows - 1})`;
		throw error;
	}
	if (view.kind !== "buildable") {
		throw createLotError({ code: "lot_not_buildable", regionId: region.id, lotId: lot.lotId, kind: view.kind });
	}
	if (view.occupantDatacenterId !== undefined) {
		throw createLotError({ code: "lot_occupied", regionId: region.id, lotId: lot.lotId, occupantDatacenterId: view.occupantDatacenterId });
	}
}

export async function runBuildDatacenterCommand(
	parsed: ParsedArgv,
	clientFactory: CommandClientFactory = (options) => new DctClient(options),
): Promise<void> {
	const usage = `dct dc build <specId> [--id <dcId>] [--region <regionId>] [${LOT_FLAG_HINT}]`;
	const specId = requirePositional(parsed, 0, usage);
	const dcId = getOptionalStringFlag(parsed, "--id") ?? createShortId("dc");

	const rawLot = parsed.flags["--lot"];
	if (rawLot !== undefined && typeof rawLot !== "string") {
		throw new Error(`--lot needs a value. Usage: ${usage}`);
	}
	const lotRef: LotRef | undefined = rawLot === undefined ? undefined : parseLotRef(rawLot);

	// A full lot id names its region, so --region may be left out; a col,row pair needs the region.
	const explicitRegion = getOptionalStringFlag(parsed, "--region");
	const region = explicitRegion ?? (lotRef?.form === "id" ? lotRef.regionId : FIRST_REGION_ID);
	const regionDetails = describeRegion(region);
	const requestedLot = lotRef ? resolveLotRef(lotRef, regionDetails.id) : undefined;

	const built = await withClient(
		parsed,
		async (client, paths) => {
			if (requestedLot) {
				const snapshot = await fetchSnapshot(client);
				if (snapshot) {
					preflightLot(snapshot, regionDetails.id, requestedLot);
				}
			}

			const action: Action = {
				type: "BuildDatacenter",
				specId: datacenterSpecId(specId),
				dcId: datacenterId(dcId),
				regionId: regionId(regionDetails.id),
				// Omitted entirely without --lot so the reducer auto-picks (and replay chains stay unchanged).
				...(requestedLot ? { lotId: requestedLot.lotId } : {}),
			};
			await client.dispatch(action);

			// Report where the datacenter actually landed (auto-picked or requested), when the daemon can tell us.
			const after = await fetchSnapshot(client).catch(() => undefined);
			const lot = after ? datacenterLot(after, datacenterId(dcId)) : undefined;
			const onlineSync = await syncLeaderboardFromCommand(parsed, client, paths);
			// The game's own price: seeded map variation and power tariff upgrades move it off the catalog's.
			const builtRegion = after?.map.regions.find((candidate) => candidate.id === regionDetails.id);
			return { onlineSync, lot, powerCostPerKwh: builtRegion?.powerCostPerKwh ?? regionDetails.powerCostPerKwh };
		},
		clientFactory,
	);
	const { onlineSync, lot, powerCostPerKwh } = built;

	const regionOpexSummary = powerCostPerKwh !== undefined && regionDetails.staffWagePerMonth !== undefined
		? `Power $${powerCostPerKwh.toFixed(3)}/kWh, Labor $${regionDetails.staffWagePerMonth.toLocaleString()}/mo`
		: undefined;
	const lotSummary = lot ? ` on lot ${lot.col},${lot.row}` : "";

	const output = appendOnlineSyncToCommandResult(
		`Built datacenter ${dcId} in ${regionDetails.label}${lotSummary}${regionOpexSummary ? ` (${regionOpexSummary})` : ""}`,
		{
			dcId,
			specId,
			region: regionDetails.id,
			regionCode: regionDetails.code,
			regionCity: regionDetails.city,
			regionName: regionDetails.name,
			regionLabel: regionDetails.label,
			powerCostPerKwh,
			staffWagePerMonth: regionDetails.staffWagePerMonth,
			lotId: lot?.id,
			lotCol: lot?.col,
			lotRow: lot?.row,
		},
		onlineSync,
	);

	writeCommandResult(parsed, output.text, output.data);
}

export async function runAddRackCommand(
	parsed: ParsedArgv,
	clientFactory: CommandClientFactory = (options) => new DctClient(options),
): Promise<void> {
	const dcId = requirePositional(parsed, 0, "dct racks add <dcId> <row> <position> <rackSpecId>");
	const row = parseInteger(requirePositional(parsed, 1, "dct racks add <dcId> <row> <position> <rackSpecId>"), "row");
	const position = parseInteger(requirePositional(parsed, 2, "dct racks add <dcId> <row> <position> <rackSpecId>"), "position");
	const specId = requirePositional(parsed, 3, "dct racks add <dcId> <row> <position> <rackSpecId>");
	const placementId = getOptionalStringFlag(parsed, "--id") ?? createShortId("rp");

	const onlineSync = await withClient(
		parsed,
		async (client, paths) => {
			await client.dispatch({
				type: "PlaceRack",
				dcId: datacenterId(dcId),
				specId: rackSpecId(specId),
				row,
				position,
				placementId: rackPlacementId(placementId),
			});
			return await syncLeaderboardFromCommand(parsed, client, paths);
		},
		clientFactory,
	);

	const output = appendOnlineSyncToCommandResult(
		`Added rack ${placementId}`,
		{ placementId, dcId, specId, row, position },
		onlineSync,
	);

	writeCommandResult(parsed, output.text, output.data);
}

export async function runRemoveRackCommand(
	parsed: ParsedArgv,
	clientFactory: CommandClientFactory = (options) => new DctClient(options),
): Promise<void> {
	const dcId = requirePositional(parsed, 0, "dct racks decom <dcId> <placementId>");
	const placementId = requirePositional(parsed, 1, "dct racks decom <dcId> <placementId>");

	const onlineSync = await withClient(
		parsed,
		async (client, paths) => {
			await client.dispatch({
				type: "RemoveRack",
				dcId: datacenterId(dcId),
				placementId: rackPlacementId(placementId),
			});
			return await syncLeaderboardFromCommand(parsed, client, paths);
		},
		clientFactory,
	);

	const output = appendOnlineSyncToCommandResult(
		`Removed rack ${placementId}`,
		{ dcId, placementId },
		onlineSync,
	);

	writeCommandResult(parsed, output.text, output.data);
}

export async function runMoveRackCommand(
	parsed: ParsedArgv,
	clientFactory: CommandClientFactory = (options) => new DctClient(options),
): Promise<void> {
	const dcId = requirePositional(parsed, 0, "dct racks move <dcId> <placementId> <targetDcId> <row> <position>");
	const placementId = requirePositional(parsed, 1, "dct racks move <dcId> <placementId> <targetDcId> <row> <position>");
	const targetDcId = requirePositional(parsed, 2, "dct racks move <dcId> <placementId> <targetDcId> <row> <position>");
	const row = parseInteger(requirePositional(parsed, 3, "dct racks move <dcId> <placementId> <targetDcId> <row> <position>"), "row");
	const position = parseInteger(requirePositional(parsed, 4, "dct racks move <dcId> <placementId> <targetDcId> <row> <position>"), "position");

	const onlineSync = await withClient(
		parsed,
		async (client, paths) => {
			await client.dispatch({
				type: "MoveRack",
				dcId: datacenterId(dcId),
				placementId: rackPlacementId(placementId),
				targetDcId: datacenterId(targetDcId),
				row,
				position,
			});
			return await syncLeaderboardFromCommand(parsed, client, paths);
		},
		clientFactory,
	);

	const output = appendOnlineSyncToCommandResult(
		`Moved rack ${placementId} to ${targetDcId} at row ${row}, position ${position}`,
		{
			dcId,
			placementId,
			targetDcId,
			row,
			position,
		},
		onlineSync,
	);

	writeCommandResult(parsed, output.text, output.data);
}
