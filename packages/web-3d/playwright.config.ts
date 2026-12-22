import { defineConfig, devices } from "@playwright/test";
import { SOFTWARE_GL_ARGS } from "./e2e/support/browser";

/**
 * Visual regression (#158). Baselines live in `e2e/visual/__screenshots__` and are generated in the official Playwright
 * Docker image of the same version as `@playwright/test` (see `e2e/README.md`), so fonts and software-GL output match CI.
 */
/** Overridable (`WEB3D_PREVIEW_PORT`) so a local run does not collide with a preview already running on 4174. */
const PORT = Number(process.env.WEB3D_PREVIEW_PORT ?? 4174);
const PORT_2D = Number(process.env.WEB3D_PREVIEW_PORT_2D ?? 4175);

/** What the WebKit and Firefox projects run (everything else, i.e. `visual/` and the Chromium-CDP flows, stays Chromium-only). */
const CROSS_ENGINE_SPECS = /[\\/]e2e[\\/](touch|a11y|storage)[\\/][^\\/]+\.spec\.ts$/;

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  // The nightly throttled-phone trace has its own config (`playwright.perf.config.ts`, `npm run test:perf:phone`).
  testIgnore: "**/perf/**",
  snapshotPathTemplate: "{testDir}/visual/__screenshots__/{arg}{ext}",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 120_000,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  expect: {
    toHaveScreenshot: {
      // Software GL is deterministic on one machine image, but the scenes are large flat-shaded images: allow 1.5 % of
      // pixels to differ (edge AA across Chromium patch levels) and ignore tiny per-channel noise.
      maxDiffPixelRatio: 0.015,
      threshold: 0.2,
      animations: "disabled",
      caret: "hide",
    },
  },
  use: {
    baseURL: `http://127.0.0.1:${PORT}/3d/`,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    colorScheme: "light",
    trace: "retain-on-failure",
  },
  projects: [
    // The reference engine: every spec, including the screenshot baselines (Chromium-only on purpose: one set of PNGs).
    // `SOFTWARE_GL_ARGS` are Chromium switches, so they live here and not in the shared `use`.
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, launchOptions: { args: SOFTWARE_GL_ARGS } },
    },
    // Cross-engine coverage (#193): touch, a11y and storage specs only. Real iOS Safari = WebKit, so these catch what Chromium's
    // touch emulation cannot (IndexedDB behaviour, 100vh/viewport quirks, WebKit event ordering). The baselines in
    // `e2e/visual` never run here, and no per-engine baselines are added.
    { name: "webkit-iphone", testMatch: CROSS_ENGINE_SPECS, use: { ...devices["iPhone 13"], reducedMotion: "reduce", colorScheme: "light" } },
    { name: "webkit-ipad", testMatch: CROSS_ENGINE_SPECS, use: { ...devices["iPad (gen 7)"], reducedMotion: "reduce", colorScheme: "light" } },
    {
      name: "firefox-desktop",
      testMatch: CROSS_ENGINE_SPECS,
      use: { ...devices["Desktop Firefox"], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
    },
  ],
  webServer: [
    {
      command: `npx vite preview --port ${PORT} --strictPort --host 127.0.0.1`,
      url: `http://127.0.0.1:${PORT}/3d/`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      // The 2D client (built with `npm run build:web`), for the shared start screen / tutorial phone audit (touch/mobile-audit-2d).
      command: `npx vite preview --port ${PORT_2D} --strictPort --host 127.0.0.1`,
      cwd: "../web",
      url: `http://127.0.0.1:${PORT_2D}/`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
