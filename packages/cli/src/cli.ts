import net from "node:net";

import { formatHelp, getFlagValue, hasHelpFlag, parseArgv, type CommandDefinition } from "./argv.js";
import { runStatusCommand } from "./commands/status.js";
import { runLoadCommand, runNewCommand, runQuitCommand, runSaveCommand } from "./commands/new-load.js";
import { runLsCommand } from "./commands/ls.js";
import { runContractCommand } from "./commands/contracts.js";
import { runDcCommand } from "./commands/dc.js";
import { runRacksCommand } from "./commands/racks.js";
import { runRegionCommand } from "./commands/region.js";
import { runQueryCommand } from "./commands/query.js";
import { formatJsonError, formatTextError } from "./commands/common.js";
import { runPauseCommand, runResumeCommand, runSpeedCommand } from "./commands/control.js";
import { runTickCommand } from "./commands/tick.js";
import { runOnlineCommand } from "./commands/online.js";
import { createRuntimePersistenceSession, GamePersistence } from "./daemon/persist.js";
import { GameRuntime } from "./daemon/runtime.js";
import { GameDaemonServer } from "./daemon/server.js";
import { DaemonLifecycle, waitForExit } from "./daemon/lifecycle.js";
import { DaemonTransport } from "./daemon/transport.js";
import { ONLINE_COMMAND_SUMMARY, readOnlineProfileSync, type CliOnlineProfile } from "./online/profile.js";
import { LeaderboardSyncer } from "./online/syncer.js";
import { resolvePaths } from "./paths.js";

interface CommandContext {
	parsed: ReturnType<typeof parseArgv>;
}

interface CommandHandler extends CommandDefinition {
	run: (context: CommandContext) => Promise<void>;
}

function getStringFlag(parsed: ReturnType<typeof parseArgv>, flag: string): string | undefined {
	const value = getFlagValue(parsed, flag);
	return typeof value === "string" ? value : undefined;
}

function getNumericFlag(parsed: ReturnType<typeof parseArgv>, flag: string, fallback: number): number {
	const value = getStringFlag(parsed, flag);
	if (!value) {
		return fallback;
	}

	const parsedNumber = Number(value);
	if (!Number.isFinite(parsedNumber)) {
		throw new Error(`Invalid value for ${flag}: ${value}`);
	}

	return parsedNumber;
}

/** An unreadable profile must not stop the daemon from starting; the game is then local-only. */
function readIdentityForNewGame(profilePath: string): CliOnlineProfile | null {
	try {
		return readOnlineProfileSync(profilePath);
	} catch {
		return null;
	}
}

async function runDaemon(parsed: ReturnType<typeof parseArgv>): Promise<void> {
	const paths = resolvePaths({
		saveOverride: getStringFlag(parsed, "--save"),
		gameId: getStringFlag(parsed, "--game-id") ?? getStringFlag(parsed, "--id"),
		socketOverride: getStringFlag(parsed, "--socket"),
	});
	const persistence = new GamePersistence({ savePath: paths.savePath });
	const initialSession = createRuntimePersistenceSession(
		paths.savePath,
		getNumericFlag(parsed, "--seed", 1),
		readIdentityForNewGame(paths.onlineProfilePath),
	);
	const runtime = new GameRuntime({
		state: initialSession.state,
		verificationState: initialSession.verification.getState(),
		paused: initialSession.state.game.paused,
	});
	const transport = new DaemonTransport({ socketPath: paths.socketPath });
	const syncer = new LeaderboardSyncer({
		host: runtime,
		profilePath: paths.onlineProfilePath,
		persist: () => persistence.flush(runtime.getSnapshot(), runtime.getVerificationState()),
	});
	const server = new GameDaemonServer({
		transport,
		runtime,
		persistence,
		syncer,
	});
	const lifecycle = new DaemonLifecycle({
		pidPath: paths.pidPath,
		idleTimeoutMs: getNumericFlag(parsed, "--idle-timeout", 10 * 60 * 1000),
		transport,
		runtime,
		startServer: () => server.start(),
		stopServer: () => server.close(),
		exit: (code) => {
			process.exit(code);
		},
	});

	server.on("shutdownRequested", () => {
		void lifecycle.requestShutdown(0);
	});

	await lifecycle.start();
	await waitForExit(lifecycle);
}

async function runQuit(parsed: ReturnType<typeof parseArgv>): Promise<void> {
	const { socketPath } = resolvePaths({
		saveOverride: getStringFlag(parsed, "--save"),
		socketOverride: getStringFlag(parsed, "--socket"),
	});

	await new Promise<void>((resolve, reject) => {
		const socket = net.createConnection(socketPath);
		let buffer = "";
		socket.on("connect", () => {
			socket.write('{"jsonrpc":"2.0","id":1,"method":"control","params":{"op":"shutdown"}}\n');
		});
		socket.on("data", (chunk) => {
			buffer += chunk.toString();
			const newlineIndex = buffer.indexOf("\n");
			if (newlineIndex < 0) {
				return;
			}

			const line = buffer.slice(0, newlineIndex);
			const response = JSON.parse(line) as { error?: { message: string } };
			socket.end();
			if (response.error) {
				reject(new Error(response.error.message));
				return;
			}
			resolve();
		});
		socket.on("error", (error) => {
			reject(error);
		});
	});
}

function createNotImplementedHandler(name: string, summary: string): CommandHandler {
	return {
		name,
		summary,
		run: async () => {
			throw new Error(`Command not implemented yet: ${name}`);
		},
	};
}

const COMMANDS: CommandHandler[] = [
	{ name: "daemon", summary: "Run the background game daemon", run: async ({ parsed }) => runDaemon(parsed) },
	{ name: "status", summary: "Print a game summary", run: async ({ parsed }) => runStatusCommand(parsed) },
	{ name: "new", summary: "Create a new save", run: async ({ parsed }) => runNewCommand(parsed) },
	{ name: "load", summary: "Load a savefile into the daemon state", run: async ({ parsed }) => runLoadCommand(parsed) },
	{ name: "save", summary: "Force-save the current game", run: async ({ parsed }) => runSaveCommand(parsed) },
	{ name: "quit", summary: "Flush state and shut down the daemon", run: async ({ parsed }) => runQuitCommand(parsed) },
	{ name: "dc", summary: "Datacenter subcommands (build, decom)", run: async ({ parsed }) => runDcCommand(parsed) },
	{ name: "contract", summary: "Contract subcommands (accept, cancel, details)", run: async ({ parsed }) => runContractCommand(parsed) },
	{ name: "ls", summary: "List datacenters, racks, contracts, or catalog data", run: async ({ parsed }) => runLsCommand(parsed) },
	{ name: "racks", summary: "Rack subcommands (add, decom, move)", run: async ({ parsed }) => runRacksCommand(parsed) },
	{ name: "region", summary: "Region subcommands (lots)", run: async ({ parsed }) => runRegionCommand(parsed) },
	{ name: "query", summary: "Execute a raw protocol query (JSON)", run: async ({ parsed }) => runQueryCommand(parsed) },
	{ name: "tick", summary: "Advance one or more months", run: async ({ parsed }) => runTickCommand(parsed) },
	{ name: "pause", summary: "Pause the daemon tick loop", run: async ({ parsed }) => runPauseCommand(parsed) },
	{ name: "resume", summary: "Resume the daemon tick loop", run: async ({ parsed }) => runResumeCommand(parsed) },
	{ name: "speed", summary: "Set daemon tick speed", run: async ({ parsed }) => runSpeedCommand(parsed) },
	{ name: "online", summary: ONLINE_COMMAND_SUMMARY, run: async ({ parsed }) => runOnlineCommand(parsed) },
];

const COMMAND_MAP = new Map(COMMANDS.map((command) => [command.name, command]));

export async function runCli(args: string[]): Promise<void> {
	const parsed = parseArgv(args);

	if (parsed.command === "help" || hasHelpFlag(parsed)) {
		console.log(formatHelp(COMMANDS));
		return;
	}

	if (!parsed.command) {
		const { runTui } = await import("./tui/app.js");
		await runTui(parsed);
		return;
	}

	const command = COMMAND_MAP.get(parsed.command);
	if (!command) {
		throw new Error(`Unknown command: ${parsed.command}. Run 'dct --help' for usage.`);
	}

	await command.run({ parsed });
}

export async function main(): Promise<void> {
	try {
		await runCli(process.argv.slice(2));
	} catch (error) {
		const parsed = parseArgv(process.argv.slice(2));
		if (parsed.flags["--json"] === true) {
			console.error(formatJsonError(error));
		} else {
			console.error(formatTextError(error));
		}
		process.exit(1);
	}
}

import { fileURLToPath } from "node:url";
if (import.meta.url.startsWith("file:") && process.argv[1] === fileURLToPath(import.meta.url)) {
	void main();
}

