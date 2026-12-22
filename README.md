# Datacenter Tycoon

[![Play Game ->](https://img.shields.io/badge/Play%20Game%20-%3E-2ea44f?style=for-the-badge)](https://dctycoon.arnav.tech)
[![Codecov](https://img.shields.io/codecov/c/github/championswimmer/datacenter-tycoon?logo=codecov)](https://codecov.io/gh/championswimmer/datacenter-tycoon)

[![Play in 3D ->](https://img.shields.io/badge/Play%20in%203D%20-%3E-ffb347?style=for-the-badge)](https://dctycoon.arnav.tech/3d/)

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

- **2D** (classic dashboard UI): <https://dctycoon.arnav.tech/>
- **3D** (cozy low-poly isometric world, district and datacenter hall; three.js): <https://dctycoon.arnav.tech/3d/>

Both are served from the same site, so they share your saves, player profile and leaderboard identity: start a game in one, continue it in the other. Each has a link to the other on its start screen (and in the 3D display settings). The 3D client lives in [`packages/web-3d`](./packages/web-3d).

## Developer Information

If you are a human developer or an AI coding agent looking to contribute to the codebase, please see [AGENTS.md](./AGENTS.md) for code structure, style rules, contribution guidelines, and local development setup.

## Backend leaderboard service

The production backend is the Go server in [`packages/server-go`](./packages/server-go) (default API: `https://dctycoon-api-v2-production.up.railway.app`). The original TypeScript server in [`packages/server`](./packages/server) is **deprecated** (v1, no longer deployed) and kept only for local dev/reference.

Useful commands:

```bash
npm run dev:server
npm run build:server
npm run typecheck:server
npm run test:server
npm run check:migrations:server
npm run ci:server
```

The monorepo still uses **Node + npm** at the root, but the `packages/server` workspace now expects **Bun >= 1.3.14** for server-specific runtime, migration, and test commands. If Bun is missing, the root `*:server` wrappers will fail when they delegate into the server workspace. In local development, the server now defaults to **file-backed PGlite** under `packages/server/.data/pglite` unless you explicitly set `DATABASE_URL` to point at a real Postgres instance.

## Local online dev loop

Use these commands when working on leaderboard registration or leaderboard sync across the web client and backend:

```bash
cp packages/server/.env.example packages/server/.env.local
cp packages/web/.env.example packages/web/.env.local   # optional production/staging override example
npm run dev:online                                     # starts the local server and Vite web app together
```

What each package expects:

- `npm run dev:server` starts the Bun + Elysia backend and defaults to file-backed PGlite.
- `npm run dev:web` targets `http://localhost:3000` automatically in development when `VITE_API_BASE_URL` is omitted.
- Production web builds from this repo now default to `https://dctycoon-api-v2-production.up.railway.app` via `packages/web/.env.production`; override `VITE_API_BASE_URL` only when you need a different backend or intentionally want an offline build.
- `dct online login --username <name> --server http://localhost:3000` registers a CLI identity against the same local backend, and subsequent mutating CLI commands can auto-sync leaderboard summaries.

Deployment notes for the live API are in [`packages/server-go/README.md`](./packages/server-go/README.md). The legacy TS server's docs ([`packages/server/README.md`](./packages/server/README.md)) are historical.
