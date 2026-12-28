import type { GameState, Region, RegionUpgradeSummary, RegionUpgradeTrackId } from "@datacenter-tycoon/game-logic";
import { regionUpgradeSummaries } from "@datacenter-tycoon/game-logic";

import type { ParsedArgv } from "../argv.js";
import { DctClient } from "../client/client.js";
import { appendOnlineSyncToCommandResult, syncLeaderboardFromCommand } from "../online/sync.js";
import {
	hasRegionMap,
	requirePositional,
	withClient,
	writeCommandResult,
	type CommandClient,
	type CommandClientFactory,
} from "./common.js";
import { findRegion } from "./region-labels.js";
import {
	formatDollars,
	formatRegionUpgradeLevels,
	formatRegionUtilities,
	renderRegionUpgradeTracks,
} from "./region-upgrades-view.js";

const APPLY_USAGE = "dct region upgrade apply <regionId> <trackId> [level]";

interface RegionUpgradeReport {
	regionId: string;
	code: string;
	city: string;
	name: string;
	powerCostPerKwh: number;
	powerUsedKw: number;
	totalPowerAvailableKw: number;
	upgrades: RegionUpgradeSummary[];
}

function buildReport(state: GameState, region: Region): RegionUpgradeReport {
	return {
		regionId: region.id,
		code: region.code,
		city: region.city,
		name: region.name,
		powerCostPerKwh: region.powerCostPerKwh,
		powerUsedKw: region.powerUsed,
		totalPowerAvailableKw: region.totalPowerAvailable,
		upgrades: regionUpgradeSummaries(state, region.id),
	};
}

function renderReport(report: RegionUpgradeReport, cash: number): string {
	return [
		`=== Region upgrades: ${report.regionId} ===`,
		`${report.code} · ${report.city} · ${report.name}`,
		formatRegionUtilities(report),
		`Cash ${formatDollars(cash)}`,
		"",
		...renderRegionUpgradeTracks(report.upgrades),
		"",
		`Buy the next level with: dct region upgrade apply ${report.regionId} <trackId>`,
	].join("\n");
}

async function fetchState(client: CommandClient): Promise<GameState> {
	const snapshot = await client.query({ kind: "snapshot" });
	if (!hasRegionMap(snapshot)) {
		throw new Error("Unexpected snapshot payload from daemon");
	}
	return snapshot;
}

function upgradeError(message: string, data: { code: string; regionId: string; trackId: string }): Error {
	return Object.assign(new Error(message), { data });
}

/** `undefined` when no level was given: buy whatever comes next. */
function parseLevel(value: string | undefined): number | undefined {
	if (value === undefined) {
		return undefined;
	}
	const level = Number(value);
	if (!Number.isInteger(level) || level < 1) {
		throw new Error(`Invalid level: ${value}. Usage: ${APPLY_USAGE}`);
	}
	return level;
}

async function showUpgrades(parsed: ParsedArgv, clientFactory: CommandClientFactory): Promise<void> {
	const regionArg = parsed.positionals[0];

	await withClient(
		parsed,
		async (client) => {
			const state = await fetchState(client);

			if (regionArg) {
				const report = buildReport(state, findRegion(state, regionArg));
				writeCommandResult(parsed, renderReport(report, state.player.cash), report);
				return;
			}

			const regions = state.map.regions.map((region) => buildReport(state, region));
			const lines = [
				"=== Region upgrades ===",
				...regions.map(
					(report) =>
						`  ${report.regionId.padEnd(14)} $${report.powerCostPerKwh.toFixed(3)}/kWh  ${formatRegionUpgradeLevels(report.upgrades)}`,
				),
				"",
				"Run 'dct region upgrade <regionId>' for prices and effects.",
			];
			writeCommandResult(parsed, lines.join("\n"), { regions });
		},
		clientFactory,
	);
}

async function applyUpgrade(parsed: ParsedArgv, clientFactory: CommandClientFactory): Promise<void> {
	const regionArg = requirePositional(parsed, 1, APPLY_USAGE);
	const trackArg = requirePositional(parsed, 2, APPLY_USAGE);
	const requestedLevel = parseLevel(parsed.positionals[3]);

	await withClient(
		parsed,
		async (client, paths) => {
			const before = await fetchState(client);
			const region = findRegion(before, regionArg);
			const summaries = regionUpgradeSummaries(before, region.id);
			const summary = summaries.find((candidate) => candidate.trackId === trackArg);
			const failure = { regionId: region.id, trackId: trackArg };

			// Friendlier errors than the reducer's, which still checks everything again on dispatch.
			if (!summary) {
				const known = summaries.map((candidate) => candidate.trackId).join(", ");
				throw upgradeError(`Unknown region upgrade: ${trackArg}. Tracks: ${known}`, { code: "unknown_track", ...failure });
			}
			const targetLevel = requestedLevel ?? summary.next?.level;
			if (targetLevel === undefined) {
				throw upgradeError(`${summary.label} is already at its highest level in ${region.name}`, { code: "max_level", ...failure });
			}
			if (summary.next?.level === targetLevel && !summary.next.affordable) {
				throw upgradeError(
					`Not enough cash for ${summary.next.label}: it costs ${formatDollars(summary.next.capexCost)}, you have ${formatDollars(before.player.cash)}`,
					{ code: "insufficient_funds", ...failure },
				);
			}

			await client.dispatch({
				type: "UpgradeRegion",
				regionId: region.id,
				trackId: trackArg as RegionUpgradeTrackId,
				targetLevel,
			});

			const after = await fetchState(client);
			const report = buildReport(after, findRegion(after, region.id));
			const onlineSync = await syncLeaderboardFromCommand(parsed, client, paths);
			// The dispatch succeeded, so `summary.next` is the level that was bought.
			const bought = summary.next!;
			const output = appendOnlineSyncToCommandResult(
				`Bought ${bought.label} (${summary.label} ${bought.level}/${summary.maxLevel}) in ${region.id} for ${formatDollars(bought.capexCost)}\n\n` +
					renderReport(report, after.player.cash),
				{ ...report, trackId: summary.trackId, level: bought.level, capexCost: bought.capexCost, cash: after.player.cash },
				onlineSync,
			);
			writeCommandResult(parsed, output.text, output.data);
		},
		clientFactory,
	);
}

/** `dct region upgrade [regionId]` and `dct region upgrade apply <regionId> <trackId> [level]`. */
export async function runRegionUpgradeCommand(
	parsed: ParsedArgv,
	clientFactory: CommandClientFactory = (options) => new DctClient(options),
): Promise<void> {
	if (parsed.positionals[0] === "apply") {
		await applyUpgrade(parsed, clientFactory);
		return;
	}

	await showUpgrades(parsed, clientFactory);
}
