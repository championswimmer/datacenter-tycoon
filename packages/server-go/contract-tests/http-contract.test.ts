/**
 * HTTP contract tests: the public API's status codes, JSON shapes, error codes and CORS headers, checked
 * over real requests against a running server. From the repo root: `npm run test:api-contract`.
 *
 * Start the server in-memory (no DATABASE_URL) with NODE_ENV=test, SERVER_VERSION=9.9.9-test,
 * CORS_ALLOWED_ORIGINS set and the three *_RATE_LIMIT_MAX_REQUESTS raised (see ../README.md).
 * SERVER_BASE_URL defaults to http://127.0.0.1:3000.
 *
 * Cases that need seeded data or injected failures (ranking, tie-breaks, visibility, rate limits,
 * persistence errors) are covered by the Go tests in ../internal.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

const baseUrl = (process.env.SERVER_BASE_URL?.trim() || "http://127.0.0.1:3000").replace(/\/+$/, "");

interface ErrorBody {
  error: { code: string; message: string };
}

interface CheckpointBody {
  created: boolean;
  rootHash: string;
  headHash: string;
  gameMonth: number;
  metrics: { money: number };
}

async function request<TBody>(path: string, init?: RequestInit): Promise<{ response: Response; json: TBody }> {
  const response = await fetch(`${baseUrl}${path}`, init);

  return { response, json: (await response.json()) as TBody };
}

function post<TBody>(path: string, body: unknown) {
  return request<TBody>(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** A random suffix so usernames do not collide: players persist for the life of the server. */
function uniqueSuffix(): string {
  let suffix = " ";

  for (let index = 0; index < 5; index += 1) {
    suffix += String.fromCharCode(97 + Math.floor(Math.random() * 26));
  }

  return suffix;
}

async function registerPlayer(): Promise<string> {
  const { response, json } = await post<{ playerId: string }>("/players", {
    username: `Acme Cloud${uniqueSuffix()}`,
  });
  assert.equal(response.status, 201);

  return json.playerId;
}

function genesisPayload(playerId: string, clientRunId: string) {
  return {
    playerId,
    clientRunId,
    genesis: { seed: 42, difficulty: "easy", rulesetId: "leaderboard-ruleset-v2" },
    parentHeadHash: null,
    actions: [],
  };
}

function checkpoint(playerId: string, clientRunId: string, parentHeadHash: string, actions: Array<{ type: string }>) {
  return { playerId, clientRunId, parentHeadHash, actions };
}

function assertJsonContentType(response: Response): void {
  assert.match(response.headers.get("content-type") ?? "", /^application\/json(?:;\s?charset=utf-8)?$/i);
}

/** Without an Origin request header: no echoed origin, but allow-credentials is still present. */
function assertCorsWithoutOrigin(response: Response): void {
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  assert.equal(response.headers.get("access-control-allow-credentials"), "true");
}

test("GET /healthz returns liveness and runtime metadata", async () => {
  const { response, json } = await request("/healthz");

  assert.equal(response.status, 200);
  assertJsonContentType(response);
  assertCorsWithoutOrigin(response);
  assert.deepEqual(json, {
    status: "ok",
    environment: "test",
    runtime: "go",
    framework: "net/http",
    databaseMode: "memory",
    databaseProvider: "memory",
    databaseConfigured: false,
  });
});

test("GET /version returns server and game-logic versions", async () => {
  const { response, json } = await request<{ serverVersion: string; gameLogicVersion: string }>("/version");

  assert.equal(response.status, 200);
  assertJsonContentType(response);
  assert.deepEqual(Object.keys(json).sort(), ["gameLogicVersion", "serverVersion"]);
  assert.equal(json.serverVersion, "9.9.9-test");
  assert.match(json.gameLogicVersion, /^\d+\.\d+\.\d+/);
});

test("GET /players/availability reports a free username, then a taken one after normalization", async () => {
  const suffix = uniqueSuffix();
  const free = await request(`/players/availability?username=Acme%20Cloud${encodeURIComponent(suffix)}`);

  assert.equal(free.response.status, 200);
  assertJsonContentType(free.response);
  assert.deepEqual(free.json, { username: `Acme Cloud${suffix}`, available: true });

  await post("/players", { username: `Acme Cloud${suffix}` });
  const taken = await request(`/players/availability?username=  acme   cloud${suffix}  `);

  assert.equal(taken.response.status, 200);
  assert.deepEqual(taken.json, { username: `acme cloud${suffix}`, available: false });
});

test("POST /players registers a username and rejects its duplicates", async () => {
  const suffix = uniqueSuffix();
  const created = await post<{ playerId: string; username: string }>("/players", {
    username: `  Acme Cloud${suffix}  `,
  });

  assert.equal(created.response.status, 201);
  assertJsonContentType(created.response);
  assert.equal(created.json.username, `Acme Cloud${suffix}`);
  assert.match(created.json.playerId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

  const duplicate = await post<ErrorBody>("/players", { username: `  acme   cloud${suffix}  ` });

  assert.equal(duplicate.response.status, 409);
  assert.equal(duplicate.json.error.code, "USERNAME_UNAVAILABLE");
  assert.match(duplicate.json.error.message, /already taken/i);
  assert.match(duplicate.json.error.message, /choose another one/i);
});

test("POST /players rejects malformed JSON with INVALID_JSON", async () => {
  const { response, json } = await post<ErrorBody>("/players", "not-json");

  assert.equal(response.status, 400);
  assertJsonContentType(response);
  assertCorsWithoutOrigin(response);
  assert.equal(json.error.code, "INVALID_JSON");
  assert.equal(json.error.message, "Request body must be valid JSON.");
  assert.equal(response.headers.get("retry-after"), null);
});

test("invalid usernames are rejected on registration and availability", async () => {
  const registration = await post<ErrorBody>("/players", { username: "!!" });
  const availability = await request<ErrorBody>("/players/availability?username=%20%20");

  for (const { response, json } of [registration, availability]) {
    assert.equal(response.status, 400);
    assert.equal(json.error.code, "INVALID_USERNAME");
  }
});

test("GET /leaderboard rejects invalid query parameters", async () => {
  for (const query of ["metric=bogus", "metric=money&visibility=legacy"]) {
    const { response, json } = await request<ErrorBody>(`/leaderboard?${query}&period=all-time&limit=10`);

    assert.equal(response.status, 400);
    assert.equal(json.error.code, "INVALID_LEADERBOARD_QUERY");
  }
});

test("POST /leaderboard/runs stores a verified genesis checkpoint and accepts an exact retry", async () => {
  const payload = genesisPayload(await registerPlayer(), "run-001");
  const created = await post<CheckpointBody>("/leaderboard/runs", payload);

  assert.equal(created.response.status, 201);
  assertJsonContentType(created.response);
  assert.equal(created.json.created, true);
  assert.match(created.json.rootHash, /^[a-f0-9]{64}$/);
  assert.match(created.json.headHash, /^[a-f0-9]{64}$/);
  assert.equal(created.json.gameMonth, 0);
  assert.equal(created.json.metrics.money, 8_000_000);
  assert.equal(created.response.headers.get("retry-after"), null);

  const retry = await post<CheckpointBody>("/leaderboard/runs", payload);

  assert.equal(retry.response.status, 200);
  assert.equal(retry.json.created, false);
  assert.equal(retry.json.headHash, created.json.headHash);
});

test("POST /leaderboard/runs rejects unknown players and raw summary payloads", async () => {
  const unknown = await post<ErrorBody>("/leaderboard/runs", genesisPayload("player_missing", "run-404"));

  assert.equal(unknown.response.status, 404);
  assert.equal(unknown.json.error.code, "PLAYER_NOT_FOUND");

  const summary = await post<ErrorBody>("/leaderboard/runs", {
    playerId: await registerPlayer(),
    clientRunId: "run-invalid",
    metrics: { money: 1 },
    gameMonth: 1,
  });

  assert.equal(summary.response.status, 400);
  assert.equal(summary.json.error.code, "INVALID_VERIFIED_RUN");
});

test("POST /leaderboard/runs advances from the current head, rejecting stale parents and tick gaps", async () => {
  const playerId = await registerPlayer();
  const first = await post<CheckpointBody>("/leaderboard/runs", genesisPayload(playerId, "run-branch"));
  const second = await post<CheckpointBody>(
    "/leaderboard/runs",
    checkpoint(playerId, "run-branch", first.json.headHash, [{ type: "Tick" }]),
  );

  assert.equal(second.response.status, 200);
  assert.equal(second.json.created, false);
  assert.equal(second.json.gameMonth, 1);
  assert.notEqual(second.json.headHash, first.json.headHash);

  const stale = await post<ErrorBody>(
    "/leaderboard/runs",
    checkpoint(playerId, "run-branch", first.json.headHash, []),
  );
  const tooFar = await post<ErrorBody>(
    "/leaderboard/runs",
    checkpoint(playerId, "run-branch", second.json.headHash, Array.from({ length: 16 }, () => ({ type: "Tick" }))),
  );

  assert.equal(stale.response.status, 409);
  assert.equal(stale.json.error.code, "STALE_RUN_HEAD");
  assert.equal(tooFar.response.status, 409);
  assert.equal(tooFar.json.error.code, "RUN_TICK_GAP_EXCEEDED");
});

test("POST /leaderboard/runs verifies a full 15-month catch-up submission", async () => {
  const playerId = await registerPlayer();
  const genesis = await post<CheckpointBody>("/leaderboard/runs", genesisPayload(playerId, "run-backlog"));

  // A client that lost the backend for 15 months replays the whole gap at once,
  // as subticks — the same shape the web/CLI clients actually queue up.
  const backlog = await post<CheckpointBody>(
    "/leaderboard/runs",
    checkpoint(playerId, "run-backlog", genesis.json.headHash, Array.from({ length: 15 * 30 }, () => ({ type: "Subtick" }))),
  );

  assert.equal(backlog.response.status, 200);
  assert.equal(backlog.json.gameMonth, 15);
});
