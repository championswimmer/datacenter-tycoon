# AGENTS.md — `packages/server-go`

The Datacenter Tycoon HTTP API. Read the root `AGENTS.md` first. This file adds package rules.

## Rules

- **No game rules in Go.** Scoring, verification-replay state, and contract logic come from `game-logic`, bundled into `jsbridge/bundle.js` and run through goja. If Go needs a new derived answer, add it to `game-logic` (TS) and rebuild the bundle.
- **Never hand-edit `jsbridge/bundle.js`.** Regenerate it with `bash scripts/build-bundle.sh`. CI runs the script and fails on `git diff` drift, so a stale or hand-edited bundle breaks the `go` job.
- **Golden fixtures follow the state shape.** `testdata/jsbridge-golden.json` and `testdata/leaderboard-flow-golden.json` hold hashes of full game states (genesis, replayed). Any change to what `createVerifiedGenesisState`/`reduce` persist (e.g. plan 057 adding region grids and `Datacenter.lotId`) changes them: regenerate by running the pure-TS game-logic with `canonicalJson` from `jsbridge/entry.ts` + SHA-256 (hex), composed as in `docs/leaderboard-verification.md` (metrics/summaries must stay identical; only hashes and `canonLen` move), then re-run `go test ./...`.
- **The HTTP API is the contract.** Released web and CLI clients depend on the paths, status codes, JSON shapes, error codes (including `RATE_LIMITED` bodies that embed the retry-after seconds) and CORS/rate-limit behavior. `contract-tests/` checks it over real HTTP: run `npm run test:api-contract` from the root against a running server (see README for the env). Cases that need seeded data or injected failures belong in the Go tests.
- **Config.** `internal/config` is the source of truth for env names and defaults; keep the README table in step.
- **Migrations are append-only.** Applied files in `migrations/` are tracked by name, so never edit one: add `NNN_description.sql`. `drizzle/meta/_journal.json` is a leftover of the original schema tooling; it must stay, with empty `entries`.
- **Telemetry is OTel-standard and vendor-neutral.** `internal/telemetry` configures traces, metrics and logs (OTLP/HTTP) purely from `OTEL_*` env vars (no app-specific config) and is a no-op when no OTLP endpoint is set. Log through `log/slog` (`slog.*Context(ctx, ...)` inside requests so trace/span IDs attach), not `log.Printf`. Never put player names, IDs, tokens or raw error text in span attributes, metric attributes or log fields, and keep metric attributes bounded. Resource attributes follow current semconv (Railway vars mapped in `NewResource`; `OTEL_*` env wins). Env vars to set on Railway are in the README's Telemetry section.
- **Dependency direction.** Go does not import TS packages. The only link to `game-logic` is the committed bundle.
- Keep `internal/` and `cmd/` changes small and tested. Postgres tests skip without `TEST_DATABASE_URL`, so run them locally before relying on them.

## Deployment files

- `Dockerfile` builds from the **repo root** context. Keep it free of Node stages. It relies on the committed bundle.
- `Dockerfile.dockerignore` applies to that build in place of the root `.dockerignore` (BuildKit reads `<Dockerfile>.dockerignore`).
- The Railway service is declared in `.railway/railway.ts` at the repo root. Its watch path is `packages/server-go/**`.
