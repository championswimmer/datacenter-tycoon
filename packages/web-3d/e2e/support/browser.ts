import "./globals.js";
import { chromium, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import type { GameState } from "@datacenter-tycoon/game-logic";
import { seedSave } from "./saves.js";

/** Software GL (SwiftShader) so headless Chromium on a CI runner without a GPU still gets WebGL2. */
export const SOFTWARE_GL_ARGS = [
  "--use-gl=angle",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
  "--ignore-gpu-blocklist",
  "--no-sandbox",
];

/**
 * Whether this browser can create a WebGL2 context at all. Headless Chromium has SwiftShader (`SOFTWARE_GL_ARGS`) and Playwright's
 * WebKit has a software renderer, but Playwright's Firefox build has no WebGL in the CI image (neither `webgl.force-enabled` nor
 * the software prefs change it), so 3D specs ask first and skip with a reason instead of timing out on a missing canvas.
 */
export async function webglAvailable(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    try {
      return Boolean(document.createElement("canvas").getContext("webgl2"));
    } catch {
      return false;
    }
  });
}

/** `test.skip` for a spec that needs the 3D scene, when this engine has no WebGL2 (call right after `page` is available). */
export async function skipWithoutWebGL(page: Page): Promise<void> {
  const ok = await webglAvailable(page);
  test.skip(!ok, `${page.context().browser()?.browserType().name() ?? "this browser"} headless has no WebGL2, so the 3D scene cannot render`);
}

export function launchChromium(): Promise<Browser> {
  return chromium.launch({ args: SOFTWARE_GL_ARGS, executablePath: process.env.CHROME_PATH || undefined });
}

/**
 * Writes the save before the app boots, in the `localStorage` format `persist.ts` migrates into IndexedDB on first load (#50;
 * that migration is what this exercises). Once per tab: a later reload must not re-seed an older copy over newer autosaves
 * (the migration would also keep the newer IndexedDB copy, but there is no reason to rely on that).
 */
export async function installSave(context: BrowserContext, state: GameState): Promise<void> {
  const save = seedSave(state);
  await context.addInitScript((seed) => {
    if (!window.sessionStorage.getItem("e2e:save-seeded")) {
      window.sessionStorage.setItem("e2e:save-seeded", "1");
      window.localStorage.setItem(seed.gameKey, seed.gameJson);
      window.localStorage.setItem(seed.indexKey, seed.indexJson);
    }
  }, save);
}

export interface OpenGameOptions {
  /** App URL (with `/3d/` base), e.g. `http://127.0.0.1:4174/3d/`. */
  baseUrl: string;
  /** Extra query flags, e.g. `{ quality: "low", tod: "0.5" }`. `debug=1` is always set. */
  query?: Record<string, string>;
  /** Hash route to start on, e.g. `#/dc/dc-1`. */
  hash?: string;
  playerName?: string;
}

/** Start screen → "Load Game" → the 3D scene is up and the engine is registered on `window.__web3d`. */
export async function openSavedGame(page: Page, options: OpenGameOptions): Promise<void> {
  const params = new URLSearchParams({ debug: "1", ...options.query });
  await page.goto(`${options.baseUrl}?${params.toString()}${options.hash ?? ""}`);
  const name = page.getByRole("textbox").first();
  if (await name.isVisible().catch(() => false)) await name.fill(options.playerName ?? "Tester");
  await page.getByRole("button", { name: /load game/i }).first().click();
  await page.waitForSelector('[data-testid="scene-canvas"] canvas', { timeout: 30_000 });
  await page.waitForFunction(() => Boolean(window.__web3d?.engine?.controller?.activeId), null, { timeout: 30_000 });
}

/** Resolves once the scene is on screen and nothing is moving: no transition, camera at its goal, assets idle. */
export async function waitForSceneSettled(page: Page, sceneId: "world" | "district" | "hall", timeoutMs = 60_000): Promise<void> {
  await page.waitForFunction(
    (id) => {
      const web3d = window.__web3d;
      if (!web3d) return false;
      const { engine } = web3d;
      const idle = !engine.isTransitioning && !engine.rig.isAnimating();
      const module = engine.controller.activeModule as unknown as { getLayout?: () => unknown } | null;
      const ready = id !== "district" || Boolean(module?.getLayout?.());
      return engine.controller.activeId === id && idle && ready;
    },
    sceneId,
    { timeout: timeoutMs },
  );
  // Two animation frames: the last invalidate has been rendered, and fonts are in.
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

export async function goToRoute(page: Page, hash: string, sceneId: "world" | "district" | "hall"): Promise<void> {
  await page.evaluate((h) => {
    window.location.hash = h;
  }, hash);
  await waitForSceneSettled(page, sceneId);
}
