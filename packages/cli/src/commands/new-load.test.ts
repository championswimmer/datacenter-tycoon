import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { newGame, serialize } from "@datacenter-tycoon/game-logic";

import { parseArgv } from "../argv.js";
import { loadGameSession, writeGameSessionSync } from "../daemon/persist.js";
import { clearOnlineProfile, writeOnlineProfile } from "../online/profile.js";
import { resolvePaths } from "../paths.js";
import type { CommandClient } from "./common.js";
import { createInitialVerifiedRunState } from "../online/verified-run.js";
import { runLoadCommand, runNewCommand, runQuitCommand, runSaveCommand } from "./new-load.js";

function createTempPaths() {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dct-cli-save-mgmt-"));
	return {
		directory,
		savePath: path.join(directory, "save.json"),
		socketPath: path.join(directory, "dct.sock"),
		importPath: path.join(directory, "import.json"),
		exportPath: path.join(directory, "export.json"),
	};
}

function createFakeClient(log: string[], snapshotTick = 0): CommandClient {
	return {
		connect: async () => {
			log.push("connect");
		},
		dispatch: async () => {
			log.push("dispatch");
			return { tick: snapshotTick };
		},
		query: async (params) => {
			log.push(`query:${params.kind}`);
			return params.kind === "snapshot" ? { tick: snapshotTick } : { tick: snapshotTick };
		},
		control: async (params) => {
			log.push(`control:${params.op}`);
			return { ok: true };
		},
		close: async () => {
			log.push("close");
		},
	};
}

test("runNewCommand requires --yes before deleting and recreating the save", async () => {
	const { savePath, socketPath } = createTempPaths();
	await assert.rejects(() => runNewCommand(parseArgv(["new", "--save", savePath, "--socket", socketPath])), /--yes/);
});

test("runNewCommand recreates the save and reconnects to the daemon", async () => {
	const { savePath, socketPath } = createTempPaths();
	const log: string[] = [];
	const client = createFakeClient(log);

	await runNewCommand(parseArgv(["new", "--yes", "--seed", "42", "--save", savePath, "--socket", socketPath, "--quiet"]), () => client);

	assert.equal(fs.existsSync(savePath), true);
	assert.deepEqual(log, ["connect", "control:shutdown", "close", "connect", "control:pause", "control:save-now", "query:status", "close"]);
	assert.match(fs.readFileSync(savePath, "utf8"), /"seed":42/);
	assert.match(fs.readFileSync(savePath, "utf8"), /"difficulty":"hard"/);
});

test("runNewCommand disables daemon auto-spawn during the pre-reset shutdown check", async () => {
	const { savePath, socketPath } = createTempPaths();
	const seenNoDaemonFlags: boolean[] = [];

	await runNewCommand(
		parseArgv(["new", "--yes", "--seed", "42", "--save", savePath, "--socket", socketPath, "--quiet"]),
		(options) => {
			seenNoDaemonFlags.push(options.noDaemon === true);
			return createFakeClient([]);
		},
	);

	assert.deepEqual(seenNoDaemonFlags, [true, false]);
});

test("runNewCommand accepts an explicit difficulty flag", async () => {
	const { savePath, socketPath } = createTempPaths();

	await runNewCommand(
		parseArgv(["new", "--yes", "--difficulty", "easy", "--save", savePath, "--socket", socketPath, "--quiet"]),
		() => createFakeClient([]),
	);

	assert.match(fs.readFileSync(savePath, "utf8"), /"difficulty":"easy"/);
});

test("runNewCommand rejects an invalid difficulty flag", async () => {
	const { savePath, socketPath } = createTempPaths();

	await assert.rejects(
		() => runNewCommand(parseArgv(["new", "--yes", "--difficulty", "story", "--save", savePath, "--socket", socketPath, "--quiet"])),
		/Invalid value for --difficulty/,
	);
});

test("runLoadCommand validates and copies a save before reconnecting", async () => {
	const { savePath, socketPath, importPath } = createTempPaths();
	const log: string[] = [];
	fs.writeFileSync(importPath, serialize(newGame(99)), "utf8");

	await runLoadCommand(parseArgv(["load", importPath, "--save", savePath, "--socket", socketPath, "--quiet"]), () => createFakeClient(log));

	assert.equal(fs.existsSync(savePath), true);
	assert.deepEqual(log, ["connect", "control:shutdown", "close", "connect", "query:status", "close"]);
	assert.match(fs.readFileSync(savePath, "utf8"), /"seed":99/);
});

test("runSaveCommand forces save-now and exports a copy when requested", async () => {
	const { savePath, socketPath, exportPath } = createTempPaths();
	const log: string[] = [];
	fs.writeFileSync(savePath, serialize(newGame(7)), "utf8");

	await runSaveCommand(
		parseArgv(["save", exportPath, "--save", savePath, "--socket", socketPath, "--quiet"]),
		() => createFakeClient(log, 12),
	);

	assert.deepEqual(log, ["connect", "control:save-now", "query:snapshot", "close"]);
	assert.equal(fs.existsSync(exportPath), true);
	assert.equal(fs.readFileSync(exportPath, "utf8"), fs.readFileSync(savePath, "utf8"));
});

test("runSaveCommand prints json output when --json is set", async () => {
	const { savePath, socketPath, exportPath } = createTempPaths();
	const log: string[] = [];
	const printed: string[] = [];
	const originalConsoleLog = console.log;
	console.log = (message?: unknown) => {
		printed.push(String(message ?? ""));
	};
	fs.writeFileSync(savePath, serialize(newGame(7)), "utf8");

	try {
		await runSaveCommand(
			parseArgv(["save", exportPath, "--save", savePath, "--socket", socketPath, "--json"]),
			() => createFakeClient(log, 12),
		);
	} finally {
		console.log = originalConsoleLog;
	}

	assert.deepEqual(log, ["connect", "control:save-now", "query:snapshot", "close"]);
	assert.deepEqual(JSON.parse(printed[0] ?? "{}"), {
		ok: true,
		data: {
			savePath,
			exportPath,
			snapshot: { tick: 12 },
		},
	});
});

test("runQuitCommand sends shutdown to the daemon", async () => {
	const { savePath, socketPath } = createTempPaths();
	const log: string[] = [];

	await runQuitCommand(parseArgv(["quit", "--save", savePath, "--socket", socketPath, "--quiet"]), () => createFakeClient(log));

	assert.deepEqual(log, ["connect", "control:shutdown", "close"]);
});

test("runNewCommand creates a ranked game when an online identity exists, local-only otherwise", async () => {
	const { savePath, socketPath } = createTempPaths();
	const args = parseArgv(["new", "--yes", "--save", savePath, "--socket", socketPath, "--quiet"]);
	const { onlineProfilePath } = resolvePaths();

	await writeOnlineProfile(onlineProfilePath, { serverUrl: "http://127.0.0.1:1", playerId: "p1", username: "Acme" });
	try {
		await runNewCommand(args, () => createFakeClient([]));
		assert.equal(loadGameSession(savePath, 1).verification?.status, "pending-genesis");
	} finally {
		await clearOnlineProfile(onlineProfilePath);
	}

	await runNewCommand(args, () => createFakeClient([]));
	assert.equal(loadGameSession(savePath, 1).verification?.status, "local-only");
});

test("runLoadCommand keeps the verified-run journal of an exported save", async () => {
	const { savePath, socketPath, importPath } = createTempPaths();
	const state = newGame(3);
	const verification = createInitialVerifiedRunState(state, { onlineEligible: true });
	writeGameSessionSync(importPath, { state, verification });

	await runLoadCommand(parseArgv(["load", importPath, "--save", savePath, "--socket", socketPath, "--quiet"]), () => createFakeClient([]));

	assert.deepEqual(loadGameSession(savePath, 1).verification, verification);
});

test("runLoadCommand leaves a bare game state local-only", async () => {
	const { savePath, socketPath, importPath } = createTempPaths();
	fs.writeFileSync(importPath, serialize(newGame(4)), "utf8");

	await runLoadCommand(parseArgv(["load", importPath, "--save", savePath, "--socket", socketPath, "--quiet"]), () => createFakeClient([]));

	assert.equal(loadGameSession(savePath, 1).verification?.status, "local-only");
});
