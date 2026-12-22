import { extendRegionGridWithBuildableRows } from "../entities/region-grid.js";
import { regionDefaultLot } from "../entities/region.js";
import { summarizeLeaderboardFromState, type LeaderboardStateSummary } from "../query/leaderboard.js";
import { reduce, type Action } from "../state/reduce.js";
import { ensureRegionLots } from "../state/region-lots.js";
import type { GameState } from "../types.js";

export const LEADERBOARD_VERIFICATION_ACTION_TYPES = [
	"BuildDatacenter",
	"PlaceRack",
	"RemoveRack",
	"MoveRack",
	"AcceptContract",
	"CancelContract",
	"FabricLink",
	"UpgradeDatacenter",
	"SetMaintenanceStaff",
	"Subtick",
	"Tick",
] as const;

export type LeaderboardVerificationActionType =
	(typeof LEADERBOARD_VERIFICATION_ACTION_TYPES)[number];

export type LeaderboardVerificationAction = Extract<
	Action,
	{ type: LeaderboardVerificationActionType }
>;

export interface LeaderboardVerificationReplayResult {
	state: GameState;
	summary: LeaderboardStateSummary;
}

/**
 * `leaderboard-ruleset-v1` predates region lots, so an auto-placed `BuildDatacenter` (no `lotId`) was never refused for
 * lack of a lot: only the region's power and staff pools capped it (a region could hold 25+ garages). Since region
 * lots (plan 057) a full grid makes the reducer throw `region_full`, which would reject an action chain recorded
 * under v1. To keep replaying such chains to the same result, grow the region's grid by rows of buildable lots when an
 * auto-placed build finds none free (the rule save migration uses for legacy states). Lots never affect economics, so
 * scores are unchanged. An explicit `lotId` keeps the strict lot checks, and the interactive reducer is untouched.
 */
function withLotForLegacyAutoBuild(state: GameState, action: LeaderboardVerificationAction): GameState {
	if (action.type !== "BuildDatacenter" || action.lotId !== undefined) {
		return state;
	}

	const prepared = ensureRegionLots(state);
	const region = prepared.map.regions.find((candidate) => candidate.id === action.regionId);
	if (!region || regionDefaultLot(region, prepared.datacenters)) {
		return state;
	}

	let grid = region.grid;
	while (!regionDefaultLot({ ...region, grid }, prepared.datacenters)) {
		grid = extendRegionGridWithBuildableRows(region.id, grid, 1);
	}

	return {
		...prepared,
		map: {
			...prepared.map,
			regions: prepared.map.regions.map((candidate) => (candidate.id === region.id ? { ...candidate, grid } : candidate)),
		},
	};
}

export function replayLeaderboardVerificationActions(
	initialState: GameState,
	actions: readonly LeaderboardVerificationAction[],
): LeaderboardVerificationReplayResult {
	const state = actions.reduce<GameState>(
		(currentState, action) => reduce(withLotForLegacyAutoBuild(currentState, action), action),
		initialState,
	);

	return {
		state,
		summary: summarizeLeaderboardFromState(state),
	};
}
