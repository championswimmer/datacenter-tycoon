import { regionLotCounts } from "@datacenter-tycoon/game-logic";

import type { ParsedArgv } from "../argv.js";
import { DctClient } from "../client/client.js";
import { hasBooleanFlag, hasRegionMap, withClient, writeCommandResult, type CommandClientFactory } from "./common.js";
import { findRegion } from "./region-labels.js";
import { buildRegionLotsReport, formatRegionLotSummary, renderRegionLotsPlan } from "./region-lots-view.js";
import { runRegionUpgradeCommand } from "./region-upgrade.js";

const REGION_USAGE =
	"Usage: dct region <subcommand>\n\n" +
	"Subcommands:\n" +
	"  lots [regionId] [--ascii]                         Site plan of a region's lots (all regions' free-lot counts without an id)\n" +
	"  upgrade [regionId]                                Inspect region upgrades (all regions' levels without an id)\n" +
	"  upgrade apply <regionId> <trackId> [level]        Buy the next level of a region upgrade";

async function runRegionLotsCommand(parsed: ParsedArgv, clientFactory: CommandClientFactory): Promise<void> {
	const regionArg = parsed.positionals[1];

	await withClient(
		parsed,
		async (client) => {
			const snapshot = await client.query({ kind: "snapshot" });
			if (!hasRegionMap(snapshot)) {
				throw new Error("Unexpected snapshot payload from daemon");
			}

			if (!regionArg) {
				const regions = snapshot.map.regions.map((region) => ({
					regionId: region.id,
					code: region.code,
					city: region.city,
					name: region.name,
					grid: { cols: region.grid.cols, rows: region.grid.rows },
					counts: regionLotCounts(snapshot, region.id),
				}));
				const lines = [
					"=== Region lots ===",
					...regions.map(
						(entry) => `  ${entry.regionId.padEnd(14)} ${entry.code.padEnd(4)} ${entry.city.padEnd(12)} ${entry.grid.cols}×${entry.grid.rows} · ${formatRegionLotSummary(entry.counts)}`,
					),
					"",
					"Run 'dct region lots <regionId>' for the site plan.",
				];
				writeCommandResult(parsed, lines.join("\n"), { regions });
				return;
			}

			const report = buildRegionLotsReport(snapshot, findRegion(snapshot, regionArg));
			writeCommandResult(
				parsed,
				renderRegionLotsPlan(report, snapshot, { ascii: hasBooleanFlag(parsed, "--ascii") }).join("\n"),
				report,
			);
		},
		clientFactory,
	);
}

export async function runRegionCommand(
	parsed: ParsedArgv,
	clientFactory: CommandClientFactory = (options) => new DctClient(options),
): Promise<void> {
	const subcommand = parsed.positionals[0];
	if (subcommand === "lots") {
		await runRegionLotsCommand(parsed, clientFactory);
		return;
	}

	if (subcommand === "upgrade") {
		await runRegionUpgradeCommand({ ...parsed, positionals: parsed.positionals.slice(1) }, clientFactory);
		return;
	}

	throw new Error(REGION_USAGE);
}
