import { defineConfig } from "@playwright/test";
import { SOFTWARE_GL_ARGS } from "./e2e/support/browser";

/**
 * The throttled-phone frame-timing trace (`e2e/perf`, nightly CI workflow `web3d-phone-perf.yml`). Kept out of
 * `playwright.config.ts` (which ignores `e2e/perf`) so the visual / touch / a11y runs never include it; run it with
 * `npm run test:perf:phone`.
 */
const PORT = Number(process.env.WEB3D_PREVIEW_PORT ?? 4174);

export default defineConfig({
  testDir: "./e2e/perf",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 10 * 60_000,
  reporter: process.env.CI ? [["list"], ["html", { open: "never", outputFolder: "playwright-report-perf" }]] : "list",
  outputDir: "test-results-perf",
  use: {
    baseURL: `http://127.0.0.1:${PORT}/3d/`,
    reducedMotion: "no-preference",
    colorScheme: "light",
    launchOptions: { args: SOFTWARE_GL_ARGS },
  },
  webServer: {
    command: `npx vite preview --port ${PORT} --strictPort --host 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}/3d/`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
