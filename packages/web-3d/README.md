# @datacenter-tycoon/web-3d

Isometric 3D client for Datacenter Tycoon, built with [three.js](https://threejs.org),
[React Three Fiber](https://r3f.docs.pmnd.rs) v9 and [drei](https://drei.docs.pmnd.rs) v10 on React 19.

This package is the **render and input layer only**. All game rules, simulation and derived gameplay answers live in
`@datacenter-tycoon/game-logic`; the store, selectors, persistence, online leaderboard sync, audio and management dialogs
are reused from `@datacenter-tycoon/web` through its package `exports`.

- Plan: [`.agents/plans/055-3d-isometric-client.md`](../../.agents/plans/055-3d-isometric-client.md)
- Real-device test script: [`e2e/README.md`](./e2e/README.md)
- Rules and the package-placement ADR: [`AGENTS.md`](./AGENTS.md)

## Live

This is the default web client at <https://dctycoon.arnav.tech/>; the optional 2D client is at `/2d/` (the former `/3d/`
link redirects to the root). Saves, player profile and leaderboard identity are shared; in-game 2D links flush and
auto-resume the exact active session. See `AGENTS.md` → "Deploy".

## Scenes

World map (regions and data overlays) → city district (campus lots, owned datacenters) → datacenter hall (racks and overlays), reached from the
HUD scene navigation, by clicking, or by keyboard (`L` opens a selection list). Camera: drag to pan, wheel/pinch to zoom, Q/E or two-finger twist to rotate.

On the world map every region name carries five small **metric bars** (power cost, wages, tax, power left, staff left): a longer bar is a higher
value, greener is better, redder is worse. The **Bars** chip next to the data overlays turns them on and off (on by default; off by default on phones,
where the map is too small for them until you zoom in). Plan: `.agents/plans/056-world-region-metric-bars.md`.

## Develop

```bash
npm run dev:web3d     # composed site: 3D / and 2D /2d/ on http://localhost:5173
npm run build:web3d
npm run test:web3d
```

Online features in dev need the local API server to allow this origin:

```bash
CORS_ALLOWED_ORIGINS=http://localhost:5173 npm run dev:server
```

Quality, budgets and tests (details in `AGENTS.md`):

```bash
npm run test:web3d                                        # unit tests
npm run perf:budgets -w @datacenter-tycoon/web-3d         # draw calls / triangles / leaks (needs a build + Playwright Chromium)
npm run bundle:budgets -w @datacenter-tycoon/web-3d       # download budgets
npm run test:visual:docker -w @datacenter-tycoon/web-3d   # screenshot regression (Docker)
```

API target resolution is the same as the 2D client (see `packages/web/README.md`): `VITE_API_BASE_URL`, else
`http://localhost:3000` in development, else the production default from `@datacenter-tycoon/web`.
