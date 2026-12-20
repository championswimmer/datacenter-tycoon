import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const gameLogicPath = fileURLToPath(
  new URL("../game-logic/src/index.ts", import.meta.url),
);
const gameLogicPerfFixturesPath = fileURLToPath(
  new URL("../game-logic/src/perf/fixtures.ts", import.meta.url),
);
const assetsPath = fileURLToPath(new URL("../../assets", import.meta.url));

/** Dev/preview port. `packages/web` owns Vite's default 5173. */
const WEB_3D_DEV_PORT = 5174;

/**
 * Production URL prefix (#161): the 3D client ships on the same GitHub Pages origin as the 2D client, under `/3d/`, so
 * both share one `localStorage` (saves, identity, settings). Dev (`vite`) stays at `/`; `vite build` and `vite preview`
 * (what CI measures and screenshots) use `/3d/`. Override with `WEB3D_BASE` (e.g. `/` for a standalone host).
 */
const WEB_3D_PRODUCTION_BASE = "/3d/";

// https://vitejs.dev/config/
export default defineConfig(({ command, isPreview }) => ({
  base: process.env.WEB3D_BASE ?? (command === "build" || isPreview ? WEB_3D_PRODUCTION_BASE : "/"),
  plugins: [react()],
  server: { port: WEB_3D_DEV_PORT, strictPort: true },
  preview: { port: 4174, strictPort: true },
  resolve: {
    alias: {
      // Same aliases as packages/web so shared source modules resolve identically.
      // Must precede the bare package alias (aliases match by prefix, in order).
      "@datacenter-tycoon/game-logic/perf/fixtures": gameLogicPerfFixturesPath,
      "@datacenter-tycoon/game-logic": gameLogicPath,
      "@assets": assetsPath,
    },
    // Align with TypeScript's bundler module resolution.
    conditions: ["import", "module", "browser", "default"],
  },
  build: {
    // three.js is large by nature; the real budgets are enforced by scripts/bundle-budgets.mjs (#157)
    // and scripts/perf-budgets.ts (#156), not by Vite's warning.
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        // Stable vendor chunks (#157): the big libraries keep their hash across app-only deploys (GitHub Pages cannot
        // set cache headers, so a stable file name is what lets browsers reuse them), and downloads run in parallel.
        // All of them are reachable only through the lazy `SceneCanvas` import, never from the entry chunk.
        manualChunks(id: string) {
          // Vite's dynamic-import helper is shared by the entry and the lazy chunks; keep it out of the 3D vendor chunk.
          if (id.includes("vite/preload-helper")) return "vendor-react";
          if (!id.includes("node_modules")) return undefined;
          // React must be pinned to its own (initial) chunk, or Rollup folds it into the lazy 3D chunk it is shared with.
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return "vendor-react";
          if (/node_modules\/(postprocessing|n8ao|@react-three\/postprocessing)\//.test(id)) return "vendor-postprocessing";
          if (/node_modules\/(three|three-stdlib|three-mesh-bvh|meshline|camera-controls|maath|@react-three|@use-gesture|zustand|suspend-react|its-fine|react-reconciler)\//.test(id)) return "vendor-three";
          return undefined;
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    // Browser specs under e2e/ run with Playwright (`npm run test:visual`), not Vitest.
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.ts"],
    globals: true,
    setupFiles: ["./src/test-setup.ts"],
    coverage: {
      provider: "v8",
      reporter: ["lcov", "text"],
      reportsDirectory: "./coverage",
      // The sim → scene bridge is pure TS and must stay well covered (#98).
      thresholds: {
        "src/model/**": { statements: 90, branches: 90, functions: 90, lines: 90 },
        "src/sync/**": { statements: 90, branches: 90, functions: 90, lines: 90 },
      },
    },
  },
}));
