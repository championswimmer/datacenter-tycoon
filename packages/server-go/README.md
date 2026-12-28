# Datacenter Tycoon — Go server

The HTTP API for player registration and the verified leaderboard, used by the web and CLI clients.

Game rules are not reimplemented in Go. `game-logic` stays TypeScript and is bundled into `jsbridge/bundle.js`, which is embedded into the binary and executed with [goja](https://github.com/dop251/goja). See `AGENTS.md` for the rules.

## Layout

```
packages/server-go/
├── cmd/
│   ├── server/            # HTTP server (net/http)
│   ├── migrate/           # Applies SQL migrations to DATABASE_URL (Railway pre-deploy)
│   └── check-migrations/  # Validates embedded migrations
├── internal/
│   ├── config/            # Env parsing
│   ├── httpserver/        # Routes, JSON/error envelopes, CORS, rate limits
│   ├── players/           # Username rules and repositories (in-memory, pgx)
│   ├── leaderboard/       # Verified-run replay, heads, queries (in-memory, pgx)
│   ├── ratelimit/         # Fixed-window limiter
│   ├── telemetry/         # OpenTelemetry traces, metrics, logs (OTLP/HTTP), slog tee
│   └── db/                # pgx pool, migrator, workflow
├── jsbridge/              # game-logic bundle (bundle.js, committed) + goja runtime
├── migrations/            # SQL migrations (embedded)
├── contract-tests/        # HTTP contract tests (node:test, run against a live server)
├── docs/                  # Verification protocol, Redis decision
├── scripts/build-bundle.sh
└── Dockerfile             # Build context = repo root
```

## Endpoints

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/healthz` | Liveness plus runtime/database metadata |
| GET | `/version` | Server and game-logic versions |
| GET | `/players/availability?username=` | Username check |
| POST | `/players` | Register a username (201) |
| GET | `/leaderboard` | Ranked verified entries |
| POST | `/leaderboard/runs` | Submit a verified run checkpoint (201, or 200 on exact retry) |

## Commands

Run from `packages/server-go` unless noted.

```bash
go vet ./...
go test ./...                       # Postgres-backed tests need TEST_DATABASE_URL, else they skip
go run ./cmd/server                 # PORT defaults to 3000; in-memory unless DATABASE_URL is set
go run ./cmd/migrate                # needs DATABASE_URL
go run ./cmd/check-migrations
bash scripts/build-bundle.sh        # rebuild jsbridge/bundle.js (needs root `npm ci` for esbuild)
```

HTTP contract tests (run against a running server; from the repo root):

```bash
npm ci
# start the server in-memory with the CI env below, then:
SERVER_BASE_URL=http://127.0.0.1:3000 npm run test:api-contract
```

The CI env that the suite expects (see the `go` job in `.github/workflows/pr-tests.yml`):

```bash
NODE_ENV=test SERVER_VERSION=9.9.9-test CORS_ALLOWED_ORIGINS=http://localhost:5173 \
BACKEND_RATE_LIMIT_MAX_REQUESTS=100000 PLAYER_REGISTRATION_RATE_LIMIT_MAX_REQUESTS=100000 \
LEADERBOARD_SUBMISSION_RATE_LIMIT_MAX_REQUESTS=100000 ./server
```

Docker (from the repo root, not from this directory):

```bash
docker build -f packages/server-go/Dockerfile -t dct-server-go .
```

The image contains `/app/server` (the default command) and `/app/migrate`.

## Environment variables

The server reads these from the process environment (it does not load `.env` files).

| Variable | Default | Notes |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, or `production` |
| `HOST` | `0.0.0.0` | Bind address |
| `PORT` | `3000` | 1–65535 |
| `CORS_ALLOWED_ORIGINS` | dev: `http://localhost:5173` | Comma-separated. Required in production. `https://dctycoon.arnav.tech` is always added in production. |
| `DATABASE_URL` | unset | Postgres. Unset means in-memory (no persistence). Required when `NODE_ENV=production`. On Railway use the private reference `${{Postgres.DATABASE_URL}}`. |
| `SERVER_VERSION` | `npm_package_version` or `0.1.0` | Reported by `/version` and `/healthz` |
| `BACKEND_RATE_LIMIT_WINDOW_MS` / `_MAX_REQUESTS` | `1000` / `10` | Global throttle, all routes |
| `PLAYER_REGISTRATION_RATE_LIMIT_WINDOW_MS` / `_MAX_REQUESTS` | `60000` / `10` | `POST /players` |
| `LEADERBOARD_SUBMISSION_RATE_LIMIT_WINDOW_MS` / `_MAX_REQUESTS` | `1000` / `1` | `POST /leaderboard/runs` |
| `LEADERBOARD_VERIFICATION_PROTOCOL_VERSION` | `verified-run-v1` | |
| `LEADERBOARD_VERIFICATION_RULESET_ID` | `leaderboard-ruleset-v2` | Accepted ruleset; the `verified` board ranks only runs of it. |
| `LEADERBOARD_VERIFICATION_MAX_TICK_DELTA` | `15` | |
| `LEADERBOARD_VERIFICATION_MAX_ACTION_COUNT` | `1024` | |
| `LEADERBOARD_VERIFICATION_MAX_REQUEST_BODY_BYTES` | `262144` | |
| `TEST_DATABASE_URL` | unset | Go tests only: Postgres admin URL |

Development uses in-memory mode or a local Postgres through `DATABASE_URL`. `/healthz` reports `runtime: "go"`, `framework: "net/http"`, `databaseMode: "memory"` or `"postgres"`, and `databaseProvider: "memory"` or `"pgx"`.

## Players and trust

- `POST /players` claims a username for leaderboard identity; it is not an account system. Names are NFKC-normalized, trimmed, whitespace-collapsed and compared case-insensitively, so `John Doe123` and ` john   doe123 ` are the same name (`409 USERNAME_UNAVAILABLE`).
- The returned `playerId` is a bearer identifier the client stores and reuses. Possessing it is enough to submit runs for that player.
- `playerId` is opaque. New ones are UUIDs, but stored ids from before (e.g. `player_<hex>`) stay valid, so neither side may assume a format.
- `POST /leaderboard/runs` accepts replay checkpoints, never client-computed scores. The server replays the actions with `game-logic` and derives the metrics itself. Format, limits, retry semantics and residual risks: [`docs/leaderboard-verification.md`](./docs/leaderboard-verification.md).
- Redis is deliberately not used: [`docs/redis-decision.md`](./docs/redis-decision.md).

## Telemetry (OpenTelemetry)

The server exports **traces, metrics and logs** over **OTLP/HTTP** using only the standard OpenTelemetry SDK and `OTEL_*` variables. It is vendor-neutral: any OTLP backend works, and [duckparq](https://app.duckparq.com) is simply the one we point it at.

It is a **no-op unless an OTLP endpoint is set** (`OTEL_EXPORTER_OTLP_ENDPOINT`, or a per-signal `OTEL_EXPORTER_OTLP_{TRACES,METRICS,LOGS}_ENDPOINT`). With the variables unset, no exporter, handler wrapper or provider is created, and behaviour and tests are unchanged. Providers are flushed on SIGTERM.

Set these on the Railway service (it is in a different Railway project from duckparq, so use the public URL, not `*.railway.internal`):

| Variable | Value |
| --- | --- |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `https://app.duckparq.com` |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf` |
| `OTEL_EXPORTER_OTLP_HEADERS` | `X-API-Key=<dpq_ ingest key from duckparq Connect>` (a secret: set it as a Railway variable, never commit it). duckparq accepts either `X-API-Key=<key>` (what production uses) or `Authorization=Bearer <key>`. |
| `OTEL_SERVICE_NAME` | `dctycoon-api` (also the built-in default; backend tags hang off `service.name`, so keep it distinct) |
| `OTEL_EXPORTER_OTLP_COMPRESSION` | `gzip` (compress OTLP payloads) |
| `OTEL_RESOURCE_ATTRIBUTES` | `deployment.environment=production` (extra resource attributes as `k=v,k=v`; applied last, so they override the table below) |

These six are also declared for `dctycoon-api-v2` in `.railway/railway.ts` so that a Railway IaC apply never removes them: the endpoint, protocol, service name, compression and resource attributes as literals, and the secret `OTEL_EXPORTER_OTLP_HEADERS` as `preserve()` (the value stays in Railway only). Because the project uses `variables: { managed: true }`, any variable *not* declared there is deleted by an apply, so add new service variables to that file too.

Resource attributes. `OTEL_SERVICE_NAME` and `OTEL_RESOURCE_ATTRIBUTES` are applied last and override everything below.

| Attribute | Source |
| --- | --- |
| `service.name` | `OTEL_SERVICE_NAME`, default `dctycoon-api` |
| `service.version` | `SERVER_VERSION` |
| `deployment.environment.name` | `RAILWAY_ENVIRONMENT_NAME` |
| `railway.service.name` | `RAILWAY_SERVICE_NAME` |
| `vcs.ref.head.revision` | `RAILWAY_GIT_COMMIT_SHA` |

Signals:

- **Traces**: `otelhttp` server spans named by the registered route (`GET /leaderboard`, never the raw URL; `/healthz` is skipped), plus spans for rate limiting, JSON decoding, domain operations, game-logic (goja) calls and every Postgres statement.
- **Metrics**: Go runtime metrics, HTTP server metrics, `dctycoon.<op>.total{outcome}` counters, `dctycoon.<op>.duration{outcome}` histograms (seconds) per operation, and `dctycoon.game_logic.duration{function,outcome}` (seconds) for each goja bundle call. Attributes are bounded; nothing is per player.
- **Logs**: all server logging goes through `log/slog`. Records go to stderr as human-readable text (with `trace_id`/`span_id` when logged inside a request) and, when an endpoint is set, also to OTel through the `otelslog` bridge, which stamps the same trace and span IDs on the exported record so logs link to their trace. Unexpected failures log the error *type* only, because error text can embed player-supplied values.

No player names, IDs or tokens belong in telemetry attributes or log fields.

## Railway deployment

The service is `dctycoon-api-v2` (project `datacenter-tycoon`, production): https://dctycoon-api-v2-production.up.railway.app

- It is defined, with Postgres, in `.railway/railway.ts` (infrastructure as code): deploys from GitHub `main` with `packages/server-go/Dockerfile` (repo root as build context), watch path `packages/server-go/**`, pre-deploy `/app/migrate`, start `/app/server`, health check `GET /healthz`.
- Changes to `.railway/**` are planned on PRs and applied on merge by `.github/workflows/railway-iac.yml` (needs a `RAILWAY_TOKEN` project token secret); locally use `railway config plan` / `railway config apply`.
- `NODE_ENV`, `DATABASE_URL` and `CORS_ALLOWED_ORIGINS` live in Railway and are `preserve()`d by the config.
- Enable database backups in Railway; Postgres is the only source of truth.
- The web client's API base URL is `BACKEND_API_URL` in `packages/web/src/online/backend.ts`.

Smoke test after a deploy (read-only):

```bash
API=https://dctycoon-api-v2-production.up.railway.app
curl -fsS "$API/healthz"
curl -fsS "$API/version"
curl -fsS "$API/players/availability?username=LaunchTester"
curl -fsS "$API/leaderboard?metric=money&period=all-time&limit=5"
```
