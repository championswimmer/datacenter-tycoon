---
name: Remove the TypeScript server
description: Delete the deprecated Bun + Elysia API (packages/server); packages/server-go is the only backend.
status: completed
created: 2026-12-28
updated: 2026-12-28
---

# Remove the TypeScript server

## Progress

- [x] Phase 1: Move what the Go server still needs
- [x] Phase 2: Delete the package and its wiring
- [x] Phase 3: Verify

## Overview

`packages/server` was deprecated and no longer deployed, but the Go server still depended on it in two places: CI ran
its HTTP tests against Go, and a Go test compared the SQL migrations with its copy.

## Architecture

```mermaid
graph LR
  web[web / web-3d / cli] --> api[packages/server-go]
  logic[game-logic] -->|committed bundle| api
  tests[server-go/contract-tests] -->|HTTP| api
```

## Phases

### Phase 1: Move what the Go server still needs

- [x] 1.1 Port the HTTP black-box tests to `packages/server-go/contract-tests/` (`node:test`, no Bun).
- [x] 1.2 Move the verification protocol and Redis decision docs to `packages/server-go/docs/`.
- [x] 1.3 Make `server-go` the source of truth for migrations and config.

### Phase 2: Delete the package and its wiring

- [x] 2.1 Delete `packages/server` and the root `Dockerfile` that built it.
- [x] 2.2 Update the workspace, lockfile, tsconfig, root scripts, CI, web backend URL and living docs.

### Phase 3: Verify

- [x] 3.1 Build, typecheck and tests; Go tests with Postgres; bundle drift; deploy image against a fresh database.

## References

- `packages/server-go/README.md`
