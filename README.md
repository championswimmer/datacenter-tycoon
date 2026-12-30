# Datacenter Tycoon

[![Play Game ->](https://img.shields.io/badge/Play%20Game%20-%3E-2ea44f?style=for-the-badge)](https://dctycoon.arnav.tech)
[![Codecov](https://img.shields.io/codecov/c/github/championswimmer/datacenter-tycoon?logo=codecov)](https://codecov.io/gh/championswimmer/datacenter-tycoon)

[![Play 2D Classic ->](https://img.shields.io/badge/Play%202D%20Classic%20-%3E-ffb347?style=for-the-badge)](https://dctycoon.arnav.tech/2d/)

![](./assets/images/game-banner-001.jpg)

Welcome to **Datacenter Tycoon**, an idle/tycoon management game where you design, build, and operate your very own global data center empire! 

## Game Overview

In Datacenter Tycoon, you act as the CEO and lead architect of a burgeoning infrastructure provider. Your goal is to construct facilities, procure server racks, balance your budgets, and fulfill contracts from clients demanding compute, memory, storage, and GPU resources.

### How to Play

1. **Build Datacenters:** Start by constructing a datacenter facility. Each facility provides a baseline of physical space (for racks), power capacity, and cooling.
2. **Install Racks:** Populate your datacenters with specialized server racks. Pick a rack in the build bar, then click or tap empty slots to place as many as you like (Esc or ✕ stops). You can buy racks focused on:
   - **Compute (vCPUs):** For processing-heavy workloads.
   - **Memory (RAM):** For caching and memory-intensive applications.
   - **Storage (Disks):** For data archiving and databases.
   - **GPU:** For machine learning and rendering tasks.
3. **Manage Finances:**
   - **Capex (Capital Expenditure):** Building datacenters and buying hardware costs upfront capital. 
   - **Opex (Operational Expenditure):** Running datacenters incurs continuous costs for power, cooling, and maintenance. You must ensure your contract income exceeds your running costs.
4. **Fulfill Contracts:** Accept client contracts that demand specific resource capacities over time. Fulfilling these contracts earns you revenue, but failing to meet their demands will incur financial penalties.

Keep an eye on your cash flow, optimize your rack configurations, and expand your empire to become the ultimate Datacenter Tycoon!

## Two clients, one game

- **3D default** (cozy low-poly isometric world, district and datacenter hall; three.js): <https://dctycoon.arnav.tech/>
- **2D optional** (classic dashboard UI): <https://dctycoon.arnav.tech/2d/>

Both are served from the same site and share your saves, player profile and leaderboard identity. Switching from an active game flushes the exact session and opens it in the other client automatically. Each has a link to the other on its start screen and in its game HUD. The 3D client lives in [`packages/web-3d`](./packages/web-3d).

## Developer Information

If you are a human developer or an AI coding agent looking to contribute to the codebase, please see [AGENTS.md](./AGENTS.md) for code structure, style rules, contribution guidelines, and local development setup.

## Backend leaderboard service

The backend is the Go server in [`packages/server-go`](./packages/server-go) (default API: `https://dctycoon-api-v2-production.up.railway.app`). Running it locally needs **Go** (version in [`go.mod`](./packages/server-go/go.mod)) on top of Node + npm.

```bash
npm run dev:server           # go run ./cmd/server on http://localhost:3000
npm run test:api-contract    # HTTP contract tests against a running server (see the server README for its env)
cd packages/server-go && go test ./...
```

## Local online dev loop

Use these commands when working on leaderboard registration or leaderboard sync across the web client and backend:

```bash
cp packages/web/.env.example packages/web/.env.local   # optional production/staging override example
npm run dev:online                                     # starts the local server and Vite web app together
```

What each package expects:

- `npm run dev:server` starts the Go API in memory: players and runs are lost when it stops. Set `DATABASE_URL` to use a real Postgres instance (run `go run ./cmd/migrate` in `packages/server-go` first).
- `npm run dev:web` starts the composed same-origin dev site: 3D at `http://localhost:5173/` and 2D at
  `http://localhost:5173/2d/`. `npm run dev:web-2d-standalone` and `npm run dev:web3d-standalone` are available only for
  package-specific work; they intentionally use separate origins and cannot perform an automatic active-session handoff.
- Production web builds from this repo now default to `https://dctycoon-api-v2-production.up.railway.app` via `packages/web/.env.production`; override `VITE_API_BASE_URL` only when you need a different backend or intentionally want an offline build.
- `dct online login --username <name> --server http://localhost:3000` registers a CLI identity against the same local backend, and subsequent mutating CLI commands can auto-sync leaderboard summaries.

Configuration and deployment notes for the API are in [`packages/server-go/README.md`](./packages/server-go/README.md).
