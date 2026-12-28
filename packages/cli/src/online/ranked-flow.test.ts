import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { resolvePaths } from "../paths.js";
import { clearOnlineProfile, writeOnlineProfile } from "./profile.js";
import type { VerifiedRunCheckpointSubmission } from "./verified-run.js";

/** Accepts checkpoints the way the backend does: genesis first, then only on top of the current head. */
async function startChainServer() {
	const accepted: VerifiedRunCheckpointSubmission[] = [];
	const rejected: VerifiedRunCheckpointSubmission[] = [];
	let head: string | null = null;
	let months = 0;
	const server = createServer((request, response) => {
		let body = "";
		request.on("data", (chunk) => {
			body += chunk;
		});
		request.on("end", () => {
			const submission = JSON.parse(body) as VerifiedRunCheckpointSubmission;
			const valid = submission.parentHeadHash === head && Boolean(submission.genesis) === (head === null);
			response.setHeader("content-type", "application/json");
			if (!valid) {
				rejected.push(submission);
				response.statusCode = 409;
				response.end(JSON.stringify({ error: { code: "STALE_RUN_HEAD", message: "stale" } }));
				return;
			}
			accepted.push(submission);
			head = createHash("sha256").update(body).digest("hex");
			months += submission.actions.filter((action) => action.type === "Tick").length;
			response.statusCode = 201;
			response.end(JSON.stringify({ created: true, rootHash: "a".repeat(64), headHash: head, gameMonth: months, metrics: {} }));
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	return {
		url: `http://127.0.0.1:${address.port}`,
		accepted,
		rejected,
		close: () => new Promise((resolve) => server.close(resolve)),
	};
}

async function dct(args: string[]): Promise<string> {
	const child = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], { stdio: ["ignore", "pipe", "pipe"] });
	let stdout = "";
	let stderr = "";
	child.stdout.on("data", (chunk) => {
		stdout += chunk;
	});
	child.stderr.on("data", (chunk) => {
		stderr += chunk;
	});
	const code = await new Promise((resolve) => child.once("close", resolve));
	assert.equal(code, 0, stderr);
	return stdout;
}

for (const [name, firstCommand] of [
	["'dct new'", ["new", "--yes"]],
	["daemon auto-start", ["pause"]],
] as const) {
	test(`a game started by ${name} is submitted from genesis and keeps syncing across a daemon restart`, async () => {
		const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dct-cli-ranked-"));
		const scope = ["--save", path.join(directory, "save.json"), "--socket", path.join(directory, "dct.sock")];
		const run = (...args: string[]) => dct([...args, ...scope]);
		const server = await startChainServer();
		const { onlineProfilePath } = resolvePaths();
		await writeOnlineProfile(onlineProfilePath, { serverUrl: server.url, playerId: "p1", username: "Acme" });

		try {
			await run(...firstCommand);
			await run("pause");
			assert.match(await run("tick", "20"), /Online sync/);
			await run("quit");
			await run("tick", "2");
			assert.match(await run("online", "submit"), /no pending verified actions/);

			assert.equal(server.rejected.length, 0);
			assert.equal(server.accepted[0]?.genesis?.difficulty, "hard");
			assert.equal(server.accepted.flatMap((entry) => entry.actions).filter((action) => action.type === "Tick").length, 22);
		} finally {
			await run("quit").catch(() => undefined);
			await clearOnlineProfile(onlineProfilePath);
			await server.close();
		}
	});
}
