import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";

import { newGame, serialize } from "@datacenter-tycoon/game-logic";

import { resolvePaths } from "../paths.js";
import { selectSaveTui } from "./selector.js";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dct-selector-"));
const originalEnv = { ...process.env };
let dataDir = "";
before(() => {
	Object.assign(process.env, { HOME: directory, APPDATA: directory, XDG_DATA_HOME: directory });
	dataDir = resolvePaths().dataDir;
	fs.mkdirSync(dataDir, { recursive: true });
});
after(() => {
	process.env = originalEnv;
	fs.rmSync(directory, { recursive: true, force: true });
});

/** Presses one key in the selector on a faked terminal. Stays synchronous so the test reporter keeps stdout. */
function pressInSelector(key: string): Promise<string | undefined> {
	const { stdin, stdout } = process;
	const original = { stdinTty: stdin.isTTY, stdoutTty: stdout.isTTY, setRawMode: stdin.setRawMode, resume: stdin.resume, write: stdout.write };
	Object.assign(stdin, { isTTY: true, setRawMode: () => stdin, resume: () => stdin });
	Object.assign(stdout, { isTTY: true, write: () => true });
	try {
		const selection = selectSaveTui();
		stdin.emit("keypress", "", { name: key });
		return selection;
	} finally {
		Object.assign(stdin, { isTTY: original.stdinTty, setRawMode: original.setRawMode, resume: original.resume });
		Object.assign(stdout, { isTTY: original.stdoutTty, write: original.write });
		stdin.pause();
	}
}

// The file name never matches the gameId inside it.
const rawSave = () => serialize(newGame(1));
const envelopeSave = () => JSON.stringify({ appSaveVersion: 1, save: JSON.parse(rawSave()) as unknown });

for (const [format, contents] of [["bare", rawSave], ["daemon envelope", envelopeSave]] as const) {
	test(`choosing save.json in the ${format} format opens that file`, async () => {
		fs.writeFileSync(path.join(dataDir, "save.json"), contents());
		fs.writeFileSync(path.join(dataDir, "dc-1.json"), contents()); // sorts before save.json by name
		assert.equal(await pressInSelector("return"), path.join(dataDir, "save.json"));
	});
}

test("'n' picks a new slot instead of an existing save", async () => {
	fs.writeFileSync(path.join(dataDir, "save.json"), rawSave());
	const selected = await pressInSelector("n");
	assert.ok(selected);
	assert.equal(path.dirname(selected), dataDir);
	assert.equal(fs.existsSync(selected), false);
});
