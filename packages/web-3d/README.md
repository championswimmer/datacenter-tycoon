# @datacenter-tycoon/web-3d

Isometric 3D client for Datacenter Tycoon, built with [three.js](https://threejs.org),
[React Three Fiber](https://r3f.docs.pmnd.rs) v9 and [drei](https://drei.docs.pmnd.rs) v10 on React 19.

This package is the **render and input layer only**. All game rules, simulation and derived gameplay answers live in
`@datacenter-tycoon/game-logic`; the store, selectors, persistence, online leaderboard sync, audio and management dialogs
are reused from `@datacenter-tycoon/web` through its package `exports`.

- Plan: [`.agents/plans/055-3d-isometric-client.md`](../../.agents/plans/055-3d-isometric-client.md)
- Rules and the package-placement ADR: [`AGENTS.md`](./AGENTS.md)

## Develop

```bash
npm run dev:web3d     # http://localhost:5174
npm run build:web3d
npm run test:web3d
```

Online features in dev need the local API server to allow this origin:

```bash
CORS_ALLOWED_ORIGINS=http://localhost:5173,http://localhost:5174 npm run dev:server
```

API target resolution is the same as the 2D client (see `packages/web/README.md`): `VITE_API_BASE_URL`, else
`http://localhost:3000` in development, else the production default from `@datacenter-tycoon/web`.
