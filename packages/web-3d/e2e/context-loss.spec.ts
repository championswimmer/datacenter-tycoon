import { expect, test, type Page } from "@playwright/test";
import { goToRoute, installSave, openSavedGame } from "./support/browser";
import { SHOWCASE_HALL_ID, buildShowcase } from "./support/showcase";

/**
 * WebGL context loss in a real browser (#90, #159), in every scene. `engine/contextLoss.ts` and its unit tests
 * (`rendererFactory.test.ts`) cover the timing logic; this checks the wiring end to end with `WEBGL_lose_context`:
 *
 *  1. lost, then restored by the browser: the same renderer draws again, the "recovering" notice goes away, the game is untouched;
 *  2. lost and never restorable: the guard nudges, gives up, the canvas is remounted with a fresh renderer (still no reload,
 *     state intact); after 3 remounts in a minute the Reload prompt appears, and reloading loads the save.
 *
 * `?debug=1` exposes the renderer as `window.__web3d.gl` (a three.js `WebGLRenderer`; its GL context is `gl.getContext()`),
 * `renderer.info.render.frame` counts rendered frames.
 */
const state = buildShowcase();
const regionId = String(state.map.regions[0]!.id);

type SceneName = "world" | "district" | "hall";
const SCENES: Array<{ scene: SceneName; hash: string }> = [
  { scene: "world", hash: "#/world" },
  { scene: "district", hash: `#/region/${regionId}` },
  { scene: "hall", hash: `#/dc/${SHOWCASE_HALL_ID}` },
];

/** Same budget as `SceneCanvas` (remounts per minute before the Reload prompt). */
const MAX_REMOUNTS = 3;

async function openScene(page: Page, baseURL: string, scene: SceneName, hash: string) {
  await installSave(page.context(), state);
  await openSavedGame(page, { baseUrl: baseURL, query: { quality: "low" }, hash: "#/world" });
  await goToRoute(page, "#/world", "world");
  // Players reach a hall through its district (see scenes.spec.ts).
  if (scene === "hall") await goToRoute(page, `#/region/${regionId}`, "district");
  if (scene !== "world") await goToRoute(page, hash, scene);
}

/**
 * What the game holds, read from the render model the engine was last given (the store itself is not exposed). The game is
 * paused, so this only changes if something rebuilt or replaced the state.
 */
function gameSnapshot(page: Page) {
  return page.evaluate(() => {
    const model = (window.__web3d!.engine.controller as unknown as {
      model: { tick: number; subtick: number; game: unknown; racks: Map<string, unknown>; datacenters: Map<string, unknown>; regions: Map<string, unknown> };
    }).model;
    return {
      tick: model.tick,
      subtick: model.subtick,
      game: model.game,
      racks: [...model.racks.keys()].sort(),
      datacenters: [...model.datacenters.keys()].sort(),
      regions: [...model.regions.keys()].sort(),
    };
  });
}

/** Tags the current renderer so a later call can tell whether it is the same instance or a fresh one. */
async function tagRenderer(page: Page, tag: string) {
  await page.evaluate((t) => ((window.__web3d!.gl as unknown as { __tag?: string }).__tag = t), tag);
}
const rendererTag = (page: Page) => page.evaluate(() => (window.__web3d?.gl as unknown as { __tag?: string } | undefined)?.__tag ?? null);

const frameCount = (page: Page) => page.evaluate(() => window.__web3d!.gl.info.render.frame);

/** Asks for a frame and waits until the renderer has drawn one more. */
async function renderOneFrame(page: Page) {
  const before = await frameCount(page);
  await expect
    .poll(
      async () => {
        await page.evaluate(() => window.__web3d!.engine.requestFrame());
        return (await frameCount(page)) > before;
      },
      { timeout: 15_000, message: "the renderer drew a frame" },
    )
    .toBe(true);
}

/** Share of canvas pixels that differ from the most common colour (a blank canvas is 0), from a real screenshot of it. */
async function drawnShare(page: Page): Promise<number> {
  const png = await page.locator('[data-testid="scene-canvas"] canvas').first().screenshot();
  return page.evaluate(async (b64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${b64}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const counts = new Map<number, number>();
    for (let i = 0; i < data.length; i += 4) {
      const key = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const total = data.length / 4;
    return 1 - Math.max(...counts.values()) / total;
  }, png.toString("base64"));
}

/** `loseContext()` on the live renderer's GL context. Resolves once the page has asked for the loss. */
function loseContext(page: Page) {
  return page.evaluate(() => {
    const ext = window.__web3d!.gl.getContext().getExtension("WEBGL_lose_context");
    if (!ext) throw new Error("WEBGL_lose_context is not available");
    // `getExtension` returns null once the context is lost: keep the handle for `restoreContext()`.
    (window as unknown as { __loseContext?: WEBGL_lose_context }).__loseContext = ext;
    ext.loseContext();
  });
}

for (const { scene, hash } of SCENES) {
  test.describe(`context loss: ${scene}`, () => {
    test("lost then restored: the scene draws again on the same renderer and the game is unchanged", async ({ page, baseURL }) => {
      await openScene(page, baseURL!, scene, hash);
      await tagRenderer(page, "before");
      const before = await gameSnapshot(page);
      const drawnBefore = await drawnShare(page);
      expect(drawnBefore, "the scene is on screen before the loss").toBeGreaterThan(0.05);

      await loseContext(page);
      await expect(page.getByRole("status").filter({ hasText: /context lost/i })).toBeVisible();
      expect(await page.evaluate(() => window.__web3d!.gl.getContext().isContextLost())).toBe(true);

      // The browser hands the context back (what a phone does when the tab returns), well inside the guard's 2 s wait.
      await page.evaluate(() => (window as unknown as { __loseContext: WEBGL_lose_context }).__loseContext.restoreContext());
      await expect(page.getByRole("status").filter({ hasText: /context lost/i })).toBeHidden();
      expect(await page.evaluate(() => window.__web3d!.gl.getContext().isContextLost())).toBe(false);

      // three re-creates `renderer.info` on restore, so its frame counter restarts: count from here, not from before the loss.
      await renderOneFrame(page);
      expect(await rendererTag(page), "restored in place: no remount, no reload").toBe("before");
      expect(await page.getByRole("alert").filter({ hasText: /could not be recovered/i }).count()).toBe(0);
      await page.waitForTimeout(300); // let the frame reach the compositor
      expect(await drawnShare(page), "the canvas is not blank again").toBeGreaterThan(0.05);
      expect(await gameSnapshot(page)).toEqual(before);
      expect(new URL(page.url()).hash).toBe(hash);

      // Past the guard's restore delay and unrecoverable delay: nothing late fires and swaps the renderer.
      await page.waitForTimeout(5500);
      expect(await rendererTag(page)).toBe("before");
      expect(await gameSnapshot(page)).toEqual(before);
    });

    test("never restorable: the canvas is remounted, then the Reload prompt appears, and reloading loads the save", async ({ page, baseURL }) => {
      test.setTimeout(240_000);
      // A context the browser will not give back: `restoreContext()` (the guard's nudge) does nothing while this is set.
      await page.context().addInitScript(() => {
        const original = WebGL2RenderingContext.prototype.getExtension;
        WebGL2RenderingContext.prototype.getExtension = function (this: WebGL2RenderingContext, name: string) {
          const ext = (original as (this: WebGL2RenderingContext, name: string) => unknown).call(this, name);
          if (name !== "WEBGL_lose_context" || !ext) return ext;
          return new Proxy(ext as WEBGL_lose_context, {
            get(target, prop) {
              if (prop === "restoreContext") return () => undefined;
              const value = Reflect.get(target, prop) as unknown;
              return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
            },
          });
        } as unknown as typeof original;
      });
      await openScene(page, baseURL!, scene, hash);
      const before = await gameSnapshot(page);
      const reload = page.getByRole("button", { name: "Reload" });

      // Each unrecoverable loss costs ~5 s (2 s wait + nudge + 3 s) and remounts the canvas with a fresh renderer.
      for (let remount = 1; remount <= MAX_REMOUNTS; remount += 1) {
        await tagRenderer(page, `lost-${remount}`);
        await loseContext(page);
        await expect(page.getByRole("status").filter({ hasText: /context lost/i })).toBeVisible();
        await expect.poll(() => rendererTag(page), { timeout: 30_000, message: `remount ${remount}: a fresh renderer` }).toBeNull();
        await expect(page.getByRole("status").filter({ hasText: /context lost/i })).toBeHidden();
        await expect(reload).toHaveCount(0);
        // The new renderer works, on the same route, with the same game.
        await waitForScene(page, scene);
        await renderOneFrame(page);
        expect(await gameSnapshot(page)).toEqual(before);
        expect(new URL(page.url()).hash).toBe(hash);
      }
      expect(await drawnShare(page), "the remounted canvas draws").toBeGreaterThan(0.05);

      // One more within the minute: out of remounts → Reload prompt, no more recovery attempts.
      await tagRenderer(page, "last");
      await loseContext(page);
      await expect(page.getByRole("alert").filter({ hasText: /could not be recovered/i })).toBeVisible({ timeout: 30_000 });
      await expect(reload).toBeVisible();
      expect(await rendererTag(page)).toBe("last");

      // Reload: the page comes back on the start screen and "Load Game" brings the same game back, drawing.
      await page.reload();
      await page.getByRole("button", { name: /load game/i }).first().click();
      await page.waitForSelector('[data-testid="scene-canvas"] canvas', { timeout: 30_000 });
      await waitForScene(page, scene);
      await renderOneFrame(page);
      expect(await gameSnapshot(page)).toEqual(before);
      expect(await page.getByRole("alert").filter({ hasText: /could not be recovered/i }).count()).toBe(0);
      await page.waitForTimeout(300);
      expect(await drawnShare(page)).toBeGreaterThan(0.05);
    });
  });
}

async function waitForScene(page: Page, scene: SceneName) {
  await page.waitForFunction(
    (id) => {
      const web3d = window.__web3d;
      return Boolean(web3d) && web3d!.engine.controller.activeId === id && !web3d!.engine.isTransitioning && !web3d!.engine.rig.isAnimating();
    },
    scene,
    { timeout: 60_000 },
  );
}
