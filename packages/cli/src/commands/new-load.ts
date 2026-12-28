import fs from "node:fs";

import type { Difficulty } from "@datacenter-tycoon/game-logic";

import type { ParsedArgv } from "../argv.js";
import { DctClient } from "../client/client.js";
import { createNewGameSession, parseGameSession, writeGameSessionSync } from "../daemon/persist.js";
import { readOnlineProfileSync } from "../online/profile.js";
import { createLegacyLocalOnlyVerifiedRunState } from "../online/verified-run.js";
import {
	bestEffortShutdown,
	copyStateFile,
	createCommandClientOptions,
	getNumberFlag,
	getStringFlag,
	hasBooleanFlag,
	requirePositional,
	resolveCommandPaths,
	waitForDaemonShutdown,
	writeCommandResult,
	withClient,
	type CommandClientFactory,
} from "./common.js";

function parseDifficultyFlag(parsed: ParsedArgv): Difficulty {
	const value = getStringFlag(parsed, "--difficulty");
	if (!value) {
		return "hard";
	}

	if (value === "easy" || value === "hard") {
		return value;
	}

	throw new Error(`Invalid value for --difficulty: ${value}. Expected 'easy' or 'hard'.`);
}

export async function runNewCommand(
	parsed: ParsedArgv,
	clientFactory?: CommandClientFactory,
): Promise<void> {
	if (!hasBooleanFlag(parsed, "--yes")) {
		throw new Error("dct new is destructive. Re-run with --yes to confirm.");
	}

	const paths = resolveCommandPaths(parsed);
	const seed = getNumberFlag(parsed, "--seed", 1);
	const difficulty = parseDifficultyFlag(parsed);
	// Read before anything is destroyed, so a broken profile fails the command instead of costing the ranking.
	const identity = readOnlineProfileSync(paths.onlineProfilePath);
	await bestEffortShutdown(parsed, clientFactory);
	if (fs.existsSync(paths.savePath)) {
		fs.rmSync(paths.savePath, { force: true });
	}

	writeGameSessionSync(paths.savePath, createNewGameSession(seed, { difficulty, identity }));

	await withClient(
		parsed,
		async (client) => {
			// Pause immediately so the clock doesn't tick while the player plans
			await client.control({ op: "pause" });
			// Persist the paused state so it survives daemon restarts
			await client.control({ op: "save-now" });
			await client.query({ kind: "status" });
		},
		clientFactory,
	);

	const ranking = identity
		? `Ranked: it will be submitted to the leaderboard as ${identity.username}.`
		: "Local-only: it will not be ranked. To play ranked, run 'dct online login' and then start a new game.";

	writeCommandResult(parsed, `Created a new ${difficulty} game at ${paths.savePath} (paused). Run 'dct resume' when ready to start.\n${ranking}`, {
		savePath: paths.savePath,
		seed,
		difficulty,
		ranked: identity !== null,
	});
}

export async function runLoadCommand(
	parsed: ParsedArgv,
	clientFactory?: CommandClientFactory,
): Promise<void> {
	const importPath = requirePositional(parsed, 0, "dct load <path>");
	const sourceContent = fs.readFileSync(importPath, "utf8");
	const session = parseGameSession(sourceContent);
	const paths = resolveCommandPaths(parsed);
	await bestEffortShutdown(parsed, clientFactory);
	// An exported save keeps its verified-run journal; a bare game state has none and stays local-only.
	writeGameSessionSync(paths.savePath, {
		state: session.state,
		verification: session.verification ?? createLegacyLocalOnlyVerifiedRunState(session.state),
	});

	await withClient(
		parsed,
		async (client) => {
			await client.query({ kind: "status" });
		},
		clientFactory,
	);

	writeCommandResult(parsed, `Loaded save from ${importPath}`, {
		from: importPath,
		savePath: paths.savePath,
		tick: session.state.tick,
	});
}

export async function runSaveCommand(
	parsed: ParsedArgv,
	clientFactory: CommandClientFactory = (options) => new DctClient(options),
): Promise<void> {
	const exportPath = parsed.positionals[0];
	const paths = resolveCommandPaths(parsed);

	const snapshot = await withClient(
		parsed,
		async (client) => {
			await client.control({ op: "save-now" });
			return await client.query({ kind: "snapshot" });
		},
		clientFactory,
	);

	if (exportPath) {
		copyStateFile(paths.savePath, exportPath);
	}

	writeCommandResult(parsed, exportPath ? `Saved game and exported to ${exportPath}` : `Saved game to ${paths.savePath}`, {
		savePath: paths.savePath,
		exportPath,
		snapshot,
	});
}

export async function runQuitCommand(
	parsed: ParsedArgv,
	clientFactory?: CommandClientFactory,
): Promise<void> {
	const paths = resolveCommandPaths(parsed);
	await withClient(
		parsed,
		async (client) => {
			await client.control({ op: "shutdown" });
		},
		clientFactory,
	);
	await waitForDaemonShutdown(paths);
	writeCommandResult(parsed, "Daemon shutdown requested", { ok: true });
}

export function createDefaultClientFactory(): CommandClientFactory {
	return (options) => new DctClient(options);
}

export function createClientOptionsForTests(parsed: ParsedArgv) {
	return createCommandClientOptions(parsed);
}
