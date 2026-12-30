import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const gameLogicPath = fileURLToPath(
  new URL("../game-logic/src/index.ts", import.meta.url),
);
const assetsPath = fileURLToPath(
  new URL("../../assets", import.meta.url),
);

// https://vitejs.dev/config/
export default defineConfig(({ command, isPreview }) => ({
  base: process.env.WEB2D_BASE ?? (command === "build" || isPreview ? "/2d/" : "/"),
  plugins: [react()],
  server: {
    port: Number(process.env.WEB2D_DEV_PORT ?? 5173),
    strictPort: true,
  },
  resolve: {
    alias: {
      "@datacenter-tycoon/game-logic": gameLogicPath,
      "@assets": assetsPath,
    },
    // Align with TypeScript's bundler module resolution
    conditions: ["import", "module", "browser", "default"],
  },
  test: {
    environment: "jsdom",
    environmentOptions: { jsdom: { url: "http://localhost/" } },
    globals: true,
    setupFiles: ["./src/test-setup.ts"],
    coverage: {
      provider: "v8",
      reporter: ["lcov", "text"],
      reportsDirectory: "./coverage",
    },
  },
}));
