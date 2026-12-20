import { defineConfig, type Plugin } from "vitest/config";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const gameLogicPath = fileURLToPath(
  new URL("../game-logic/src/index.ts", import.meta.url),
);
const assetsPath = fileURLToPath(new URL("../../assets", import.meta.url));

const BASIS_FILES = ["basis_transcoder.js", "basis_transcoder.wasm"] as const;
const BASIS_CONTENT_TYPES: Record<string, string> = {
  ".js": "text/javascript",
  ".wasm": "application/wasm",
};

/**
 * Serves three.js's Basis/KTX2 transcoder from our own origin (#95): `/basis/*` in dev and preview, emitted into
 * `dist/basis/` on build. Read straight from `node_modules/three`, so there is no copied/committed binary and it always
 * matches the pinned three version.
 */
function basisTranscoder(): Plugin {
  const require = createRequire(import.meta.url);
  const dir = join(dirname(require.resolve("three")), "..", "examples/jsm/libs/basis");
  const read = (file: string) => readFileSync(join(dir, file));
  const serve = (server: { middlewares: { use: (path: string, handler: (req: { url?: string }, res: { setHeader(k: string, v: string): void; end(body: Buffer): void }, next: () => void) => void) => unknown } }) => {
    server.middlewares.use("/basis", (req, res, next) => {
      const file = (req.url ?? "").split("?")[0]!.replace(/^\//, "");
      if (!(BASIS_FILES as readonly string[]).includes(file)) return next();
      res.setHeader("Content-Type", BASIS_CONTENT_TYPES[file.slice(file.lastIndexOf("."))] ?? "application/octet-stream");
      res.end(read(file));
    });
  };
  return {
    name: "dctycoon-basis-transcoder",
    configureServer: serve,
    configurePreviewServer: serve,
    generateBundle() {
      for (const file of BASIS_FILES) this.emitFile({ type: "asset", fileName: `basis/${file}`, source: read(file) });
    },
  };
}

/** Dev/preview port. `packages/web` owns Vite's default 5173. */
const WEB_3D_DEV_PORT = 5174;

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), basisTranscoder()],
  server: { port: WEB_3D_DEV_PORT, strictPort: true },
  preview: { port: 4174, strictPort: true },
  resolve: {
    alias: {
      // Same aliases as packages/web so shared source modules resolve identically.
      "@datacenter-tycoon/game-logic": gameLogicPath,
      "@assets": assetsPath,
    },
    // Align with TypeScript's bundler module resolution.
    conditions: ["import", "module", "browser", "default"],
  },
  build: {
    // three.js is large by nature; the real budget lives in the perf/bundle epics (#156, #157).
    chunkSizeWarningLimit: 1500,
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test-setup.ts"],
    coverage: {
      provider: "v8",
      reporter: ["lcov", "text"],
      reportsDirectory: "./coverage",
    },
  },
});
