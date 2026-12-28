import type { GameState } from "@datacenter-tycoon/game-logic";
import path from "node:path";
import readline from "node:readline";

import { parseArgv, type ParsedArgv } from "../argv.js";
import { DctClient } from "../client/client.js";
import { resolveCommandPaths, selectsSave } from "../commands/common.js";
import type { StatusView } from "../protocol/messages.js";
import { renderLayout, type TuiTabId } from "./layout.js";
import { autocompletePaletteInput, splitCommandLine } from "./palette.js";
import { selectSaveTui } from "./selector.js";
import { renderCatalogTab } from "./tabs/catalog.js";
import { renderContractsTab } from "./tabs/contracts.js";
import { renderDashboardTab } from "./tabs/dashboard.js";
import { renderDatacentersTab } from "./tabs/datacenters.js";
import { renderRegionsTab } from "./tabs/regions.js";

function getBodyLines(
	snapshot: GameState | undefined,
	activeTab: TuiTabId,
	selectedDatacenterIndex: number,
	selectedRegionIndex: number,
): string[] {
	if (!snapshot) {
		return ["Loading terminal UI...", "", "Press q to quit."];
	}

	if (activeTab === "dashboard") {
		return renderDashboardTab(snapshot);
	}

	if (activeTab === "datacenters") {
		return renderDatacentersTab(snapshot, selectedDatacenterIndex);
	}

	if (activeTab === "contracts") {
		return renderContractsTab(snapshot);
	}

	if (activeTab === "regions") {
		return renderRegionsTab(snapshot, selectedRegionIndex);
	}

	return renderCatalogTab(snapshot);
}

function renderFrame(
	snapshot: GameState | undefined,
	status: StatusView | undefined,
	activeTab: TuiTabId,
	selectedDatacenterIndex: number,
	selectedRegionIndex: number,
	statusLine: string,
	showHelp = false,
	reconnecting = false,
): string {
	return renderLayout({
		tick: status?.tick ?? snapshot?.tick ?? 0,
		cash: status?.cash ?? snapshot?.player.cash ?? 0,
		difficulty: status?.difficulty ?? snapshot?.difficulty ?? "hard",
		speedTps: status?.speedTps ?? 0,
		paused: status?.paused ?? true,
		activeTab,
		bodyLines: getBodyLines(snapshot, activeTab, selectedDatacenterIndex, selectedRegionIndex),
		statusLine,
		showHelp,
		reconnecting,
	});
}

function getStringFlag(parsed: ParsedArgv | undefined, flag: string): string | undefined {
	const value = parsed?.flags[flag];
	return typeof value === "string" ? value : undefined;
}

function hasArgValue(args: string[], flag: string): boolean {
	return args.some((arg) => arg === flag || arg.startsWith(`${flag}=`));
}

export function buildPaletteCommandArgs(
	input: string,
	options: {
		parsed?: ParsedArgv;
		savePath?: string;
	} = {},
): string[] {
	const args = splitCommandLine(input);
	if (args.length === 0) {
		return [];
	}

	const inheritedArgs: string[] = [];
	for (const flag of ["--server", "--socket"] as const) {
		const value = getStringFlag(options.parsed, flag);
		if (value && !hasArgValue(args, flag)) {
			inheritedArgs.push(flag, value);
		}
	}

	// A save named in the command itself wins over the one the TUI has open.
	if (options.savePath && !selectsSave(parseArgv(args))) {
		inheritedArgs.push("--save", options.savePath);
	}

	return [...args, ...inheritedArgs];
}

export async function executePaletteCommand(
	input: string,
	options: {
		parsed?: ParsedArgv;
		savePath?: string;
	} = {},
): Promise<string> {
	const args = buildPaletteCommandArgs(input, options);
	if (args.length === 0) {
		return "Command palette cancelled";
	}

	const { runCli } = await import("../cli.js");
	const output: string[] = [];
	const originalLog = console.log;
	console.log = (message?: unknown) => {
		output.push(String(message ?? ""));
	};

	try {
		await runCli(args);
		return output.at(-1) ?? `Ran: ${input}`;
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	} finally {
		console.log = originalLog;
	}
}

export async function runTui(parsed: ParsedArgv = parseArgv([])): Promise<void> {
	// --save / --game-id / --id already say which game; only ask when none is given.
	const chosenSavePath = selectsSave(parsed) ? resolveCommandPaths(parsed).savePath : await selectSaveTui();

	const stdin = process.stdin;
	const stdout = process.stdout;
	const wasRaw = stdin.isRaw;
	let activeTab: TuiTabId = "dashboard";
	let selectedDatacenterIndex = 0;
	let selectedRegionIndex = 0;
	let showHelp = false;
	let reconnecting = false;
	let paletteOpen = false;
	let paletteInput = "";
	let paletteHistory: string[] = [];
	let paletteHistoryIndex = -1;
	let statusLine = "q quit · 1 dashboard · 2 dcs · 3 contracts · 4 catalog · 5 regions · : commands";

	if (!stdin.isTTY || !stdout.isTTY) {
		stdout.write(renderFrame(undefined, undefined, activeTab, selectedDatacenterIndex, selectedRegionIndex, statusLine));
		return;
	}

	const paths = resolveCommandPaths(parsed);
	let openSavePath = chosenSavePath ?? paths.savePath;
	const client = new DctClient({ socketPath: paths.socketPath, savePath: openSavePath });
	// A daemon that was already running keeps its own save, so ask it which one is on screen.
	const refreshOpenSavePath = async () => {
		const hello = await client.handshake().catch(() => undefined);
		openSavePath = hello?.savePath ?? openSavePath;
	};
	let snapshot: GameState | undefined;
	let status: StatusView | undefined;
	try {
		await client.connect();
		await refreshOpenSavePath();
		if (chosenSavePath && path.resolve(chosenSavePath) !== path.resolve(openSavePath)) {
			statusLine = `Daemon already has ${path.basename(openSavePath)} open. Run 'dct quit' to switch.`;
		}
		status = (await client.query({ kind: "status" })) as StatusView;
		snapshot = (await client.query({ kind: "snapshot" })) as GameState;
	} catch {
		reconnecting = true;
	}

	const render = () => {
		const effectiveStatusLine = paletteOpen ? `:${paletteInput}` : statusLine;
		stdout.write(`\u001B[2J\u001B[H\u001B[?1049h\n${renderFrame(snapshot, status, activeTab, selectedDatacenterIndex, selectedRegionIndex, effectiveStatusLine, showHelp, reconnecting)}`);
	};

	const subscribe = async () => {
		if (!snapshot) {
			return undefined;
		}
		return await client.subscribeState(
			(nextSnapshot) => {
				snapshot = nextSnapshot;
			},
			() => {
				render();
			},
		);
	};

	let subscription = await subscribe();
	const reconnectTimer = setInterval(async () => {
		try {
			status = (await client.query({ kind: "status" })) as StatusView;
			reconnecting = false;
			if (!snapshot) {
				snapshot = (await client.query({ kind: "snapshot" })) as GameState;
				subscription = await subscribe();
			}
		} catch {
			try {
				await client.reconnect();
				status = (await client.query({ kind: "status" })) as StatusView;
				snapshot = (await client.query({ kind: "snapshot" })) as GameState;
				reconnecting = false;
				subscription = await subscribe();
			} catch {
				reconnecting = true;
			}
		}
		if (reconnecting) {
			statusLine = "Reconnecting to daemon...";
		}
		render();
	}, 1000);

	readline.emitKeypressEvents(stdin);
	stdin.setRawMode(true);
	stdin.resume();
	render();

	await new Promise<void>((resolve) => {
		const cleanup = () => {
			stdin.off("keypress", onKeypress);
			stdin.off("data", onData);
		};
		const onKeypress = async (value: string, key: readline.Key) => {
			if (paletteOpen) {
				if (key.name === "escape") {
					paletteOpen = false;
					paletteInput = "";
					statusLine = "Command palette cancelled";
					render();
					return;
				}
				if (key.name === "return") {
					paletteOpen = false;
					const command = paletteInput.trim();
					if (command) {
						paletteHistory = [...paletteHistory, command];
						paletteHistoryIndex = paletteHistory.length;
					}
					await refreshOpenSavePath();
					statusLine = await executePaletteCommand(command, { parsed, savePath: openSavePath });
					paletteInput = "";
					render();
					return;
				}
				if (key.name === "backspace") {
					paletteInput = paletteInput.slice(0, -1);
					render();
					return;
				}
				if (key.name === "tab") {
					paletteInput = autocompletePaletteInput(paletteInput);
					render();
					return;
				}
				if (key.name === "up") {
					paletteHistoryIndex = Math.max(0, paletteHistoryIndex - 1);
					paletteInput = paletteHistory[paletteHistoryIndex] ?? paletteInput;
					render();
					return;
				}
				if (key.name === "down") {
					paletteHistoryIndex = Math.min(paletteHistory.length, paletteHistoryIndex + 1);
					paletteInput = paletteHistory[paletteHistoryIndex] ?? "";
					render();
					return;
				}
				if (value) {
					paletteInput += value;
					render();
				}
				return;
			}

			if (key.name === "q" || (key.ctrl && key.name === "c")) {
				cleanup();
				resolve();
				return;
			}
			if (key.name === "1") activeTab = "dashboard";
			if (key.name === "2") activeTab = "datacenters";
			if (key.name === "3") activeTab = "contracts";
			if (key.name === "4") activeTab = "catalog";
			if (key.name === "5") activeTab = "regions";
			if (activeTab === "regions" && key.name === "up") {
				selectedRegionIndex = Math.max(0, selectedRegionIndex - 1);
			}
			if (activeTab === "regions" && key.name === "down") {
				selectedRegionIndex = Math.min((snapshot?.map.regions.length ?? 1) - 1, selectedRegionIndex + 1);
			}
			if ((activeTab === "regions" || activeTab === "datacenters") && key.name === "u") {
				const selectedRegion = activeTab === "regions"
					? snapshot?.map.regions[selectedRegionIndex]?.id
					: snapshot?.datacenters[selectedDatacenterIndex]?.regionId;
				paletteOpen = true;
				paletteInput = selectedRegion ? `region upgrade apply ${selectedRegion} ` : "region upgrade apply ";
			}
			// Node leaves `key.name` unset for punctuation, so these match on the typed character.
			if (value === "?") showHelp = !showHelp;
			if (value === ":") {
				paletteOpen = true;
				paletteInput = "";
				paletteHistoryIndex = paletteHistory.length;
				render();
				return;
			}
			if (activeTab === "datacenters" && key.name === "up") {
				selectedDatacenterIndex = Math.max(0, selectedDatacenterIndex - 1);
			}
			if (activeTab === "datacenters" && key.name === "down") {
				selectedDatacenterIndex = Math.min((snapshot?.datacenters.length ?? 1) - 1, selectedDatacenterIndex + 1);
			}
			if (activeTab === "datacenters" && key.name === "n") {
				paletteOpen = true;
				paletteInput = "dc build ";
			}
			if (activeTab === "datacenters" && key.name === "r") {
				const selectedDc = snapshot?.datacenters[selectedDatacenterIndex]?.id ?? "";
				paletteOpen = true;
				paletteInput = selectedDc ? `racks add ${selectedDc} ` : "racks add ";
			}
			if (activeTab === "datacenters" && key.name === "x") {
				const selectedDc = snapshot?.datacenters[selectedDatacenterIndex]?.id ?? "";
				paletteOpen = true;
				paletteInput = selectedDc ? `racks decom ${selectedDc} ` : "racks decom ";
			}
			if (activeTab === "datacenters" && key.name === "m") {
				const selectedDc = snapshot?.datacenters[selectedDatacenterIndex]?.id ?? "";
				paletteOpen = true;
				paletteInput = selectedDc ? `racks move ${selectedDc} ` : "racks move ";
			}
			if (activeTab === "datacenters" && (key.name === "+" || value === "+")) {
				const selectedDc = snapshot?.datacenters[selectedDatacenterIndex]?.id ?? "";
				if (selectedDc) {
					paletteOpen = true;
					paletteInput = `dc maint inc ${selectedDc}`;
				}
			}
			if (activeTab === "datacenters" && (key.name === "-" || value === "-")) {
				const selectedDc = snapshot?.datacenters[selectedDatacenterIndex]?.id ?? "";
				if (selectedDc) {
					paletteOpen = true;
					paletteInput = `dc maint dec ${selectedDc}`;
				}
			}
			if (activeTab === "contracts" && key.name === "a") {
				paletteOpen = true;
				paletteInput = "contract accept ";
			}
			if (activeTab === "contracts" && key.name === "c") {
				paletteOpen = true;
				paletteInput = "contract cancel ";
			}
			render();
		};
		const onData = (chunk: Buffer | string) => {
			const value = chunk.toString();
			if (!paletteOpen && (value.includes("q") || value.includes("\u0003"))) {
				cleanup();
				resolve();
			}
		};
		stdin.on("keypress", onKeypress);
		stdin.on("data", onData);
	});

	clearInterval(reconnectTimer);
	await subscription?.unsubscribe().catch(() => undefined);
	await client.close().catch(() => undefined);
	stdout.write("\u001B[?1049l\u001B[2J\u001B[H");
	stdin.setRawMode(Boolean(wasRaw));
	stdin.pause();
}
