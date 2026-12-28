import assert from "node:assert/strict";
import test from "node:test";

import { parseArgv } from "../argv.js";
import { buildPaletteCommandArgs } from "./app.js";

const parsed = parseArgv(["--server", "http://127.0.0.1:3000"]);
const savePath = "/tmp/dct/save.json";

test("buildPaletteCommandArgs inherits the open save and global server override into palette commands", () => {
	assert.deepEqual(buildPaletteCommandArgs("tick 1", { parsed, savePath }), [
		"tick",
		"1",
		"--server",
		"http://127.0.0.1:3000",
		"--save",
		savePath,
	]);
});

test("buildPaletteCommandArgs keeps the open save when --id names a datacenter or rack", () => {
	for (const input of ["dc build garage --id dc-1", "racks add dc-1 0 0 C1 --id rp-1"]) {
		assert.deepEqual(buildPaletteCommandArgs(input, { savePath }).slice(-2), ["--save", savePath], input);
	}
});

test("buildPaletteCommandArgs lets a save named in the command win", () => {
	for (const input of ["tick 1 --game-id override", "tick 1 --id override", "tick 1 --save /tmp/other.json"]) {
		assert.deepEqual(buildPaletteCommandArgs(input, { savePath }), input.split(" "), input);
	}
});

test("buildPaletteCommandArgs does not duplicate explicit palette flags", () => {
	assert.deepEqual(buildPaletteCommandArgs("tick 1 --server http://override.test", { parsed }), [
		"tick",
		"1",
		"--server",
		"http://override.test",
	]);
});
