import assert from "node:assert/strict";
import test from "node:test";

import { parseLotRef, resolveLotRef } from "./lot-ref.js";

test("parseLotRef parses full lot ids and col,row shorthand", () => {
	assert.deepEqual(parseLotRef("us_west:3:4"), { form: "id", lotId: "us_west:3:4", regionId: "us_west", col: 3, row: 4 });
	assert.deepEqual(parseLotRef("3,4"), { form: "coords", col: 3, row: 4 });
	assert.deepEqual(parseLotRef(" 10 , 0 "), { form: "coords", col: 10, row: 0 });
});

test("parseLotRef rejects anything else with a helpful message", () => {
	for (const bad of ["", "3", "a,b", "3,4,5", "us_west:3", "us_west:a:b", "-1,2"]) {
		assert.throws(() => parseLotRef(bad), /Invalid --lot value .*lot id like us_west:3:4 or a col,row pair/, bad);
	}
});

test("resolveLotRef builds ids for coords and checks the region of full ids", () => {
	assert.deepEqual(resolveLotRef(parseLotRef("3,4"), "eu_west"), { lotId: "eu_west:3:4", col: 3, row: 4 });
	assert.deepEqual(resolveLotRef(parseLotRef("eu_west:1:2"), "eu_west"), { lotId: "eu_west:1:2", col: 1, row: 2 });
	assert.throws(() => resolveLotRef(parseLotRef("eu_west:1:2"), "us_east"), /belongs to region eu_west, not us_east/);
});
