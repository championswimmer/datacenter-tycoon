import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";

import { newGame, serialize } from "@datacenter-tycoon/game-logic";

import { parseArgv } from "../argv.js";
import type { DctClientOptions } from "../client/client.js";
import { resolvePaths } from "../paths.js";
import { resolveCommandPaths, type CommandClient } from "./common.js";
import { runDcCommand } from "./dc.js";
import { runLsCommand } from "./ls.js";
import { runRacksCommand } from "./racks.js";

// Keep the player's real saves and online profile out of reach.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dct-save-selection-"));
const originalEnv = { ...process.env };
before(() => {
	Object.assign(process.env, { HOME: directory, APPDATA: directory, XDG_DATA_HOME: directory, XDG_CONFIG_HOME: directory });
	delete process.env.DCT_SERVER_URL;
});
after(() => {
	process.env = originalEnv;
	fs.rmSync(directory, { recursive: true, force: true });
});

const saveName = (args: string[]) => path.basename(resolveCommandPaths(parseArgv(args)).savePath);

/** The save file a command would hand to an auto-spawned daemon. */
async function openedSave(run: typeof runDcCommand, args: string[]): Promise<string> {
	let options: DctClientOptions | undefined;
	const client: CommandClient = {
		connect: async () => undefined,
		dispatch: async () => ({ tick: 0 }),
		query: async () => ({ kind: "status", tick: 0 }),
		control: async () => ({ ok: true }),
		close: async () => undefined,
	};
	await run(parseArgv([...args, "--quiet"]), (received) => {
		options = received;
		return client;
	});
	return path.basename(options?.savePath ?? "");
}

test("dc build --id names the datacenter, not the game", async () => {
	assert.equal(await openedSave(runDcCommand, ["dc", "build", "garage", "--id", "dc-1"]), "save.json");
	assert.equal(await openedSave(runDcCommand, ["dc", "build", "garage", "--id=dc-1"]), "save.json");
	assert.equal(await openedSave(runDcCommand, ["dc", "build", "garage", "--id", "dc-1", "--game-id", "run-b"]), "run-b.json");
});

test("racks add --id names the placement, not the game", async () => {
	assert.equal(await openedSave(runRacksCommand, ["racks", "add", "dc-1", "0", "0", "C1", "--id", "rp-1"]), "save.json");
	assert.equal(await openedSave(runRacksCommand, ["racks", "add", "dc-1", "0", "0", "C1", "--id", "rp-1", "--game-id", "run-b"]), "run-b.json");
});

test("--id still selects the game on commands without an id of their own", () => {
	for (const args of [["new", "--yes"], ["load", "x.json"], ["daemon"], ["status"], ["dc", "maint", "dc-1"], ["racks", "decom", "dc-1", "rp-1"], []]) {
		assert.equal(saveName([...args, "--id", "run-b"]), "run-b.json", args.join(" "));
	}
});

test("ls saves lists saves in the daemon's envelope format", async () => {
	const { dataDir } = resolvePaths();
	fs.mkdirSync(dataDir, { recursive: true });
	const save = JSON.parse(serialize(newGame(1))) as unknown;
	fs.writeFileSync(path.join(dataDir, "save.json"), JSON.stringify({ appSaveVersion: 1, save }));

	const printed: string[] = [];
	const originalLog = console.log;
	console.log = (message?: unknown) => printed.push(String(message ?? ""));
	try {
		await runLsCommand(parseArgv(["ls", "saves"]));
	} finally {
		console.log = originalLog;
	}

	assert.match(printed.join("\n"), /save\.json/);
});
