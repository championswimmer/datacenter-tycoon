import assert from "node:assert/strict";
import test from "node:test";

import { formatJsonError, formatTextError } from "./common.js";

function reducerError(data: Record<string, unknown>): Error & { data: unknown } {
	// Same shape the daemon relays from the BuildDatacenter reducer: message + data.code.
	const error = new Error("Cannot build datacenter: raw reducer text") as Error & { data: unknown };
	error.data = data;
	return error;
}

test("formatTextError maps each BuildDatacenter lot error code to a friendly message", () => {
	const notFound = formatTextError(reducerError({ code: "lot_not_found", regionId: "us_east", lotId: "us_east:99:9" }));
	assert.match(notFound, /lot us_east:99:9 does not exist in .*US East/);
	assert.match(notFound, /dct region lots us_east/);

	const notBuildable = formatTextError(reducerError({ code: "lot_not_buildable", regionId: "us_east", lotId: "us_east:0:0" }));
	assert.match(notBuildable, /reserved for regional infrastructure/);

	const occupied = formatTextError(reducerError({ code: "lot_occupied", regionId: "us_east", lotId: "us_east:1:1" }));
	assert.match(occupied, /us_east:1:1 .* already occupied/);

	const full = formatTextError(reducerError({ code: "region_full", regionId: "us_east" }));
	assert.match(full, /has no free lots left/);
	assert.match(full, /--region/);
});

test("formatJsonError keeps the machine-readable lot code", () => {
	const parsed = JSON.parse(formatJsonError(reducerError({ code: "lot_occupied", regionId: "us_east", lotId: "us_east:1:1" })));
	assert.equal(parsed.ok, false);
	assert.equal(parsed.error.code, "lot_occupied");
	assert.equal(parsed.error.lotId, "us_east:1:1");
});

test("formatTextError leaves unrelated errors untouched", () => {
	assert.equal(formatTextError(new Error("boom")), "boom");
});
