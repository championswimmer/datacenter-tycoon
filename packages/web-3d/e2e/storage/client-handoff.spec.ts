import { expect, test, type Page } from "@playwright/test";
import { installSave, skipWithoutWebGL } from "../support/browser";
import { buildShowcase } from "../support/showcase";

const ORIGIN = `http://127.0.0.1:${process.env.WEB3D_PREVIEW_PORT ?? 4174}`;
const BASE_2D = `${ORIGIN}/2d/`;
const SAVE_PREFIX = "datacenter-tycoon:save-v1";

interface SavedGameSnapshot {
  game: { speed: number };
  datacenters: Array<{ placements: unknown[] }>;
}

async function savedGameState(page: Page, gameId: string): Promise<SavedGameSnapshot> {
  return page.evaluate(async ({ prefix, id }) => {
    const request = indexedDB.open("datacenter-tycoon", 1);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onupgradeneeded = () => request.result.createObjectStore("kv");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const raw = await new Promise<string>((resolve, reject) => {
      const get = db.transaction("kv", "readonly").objectStore("kv").get(`${prefix}:${id}`);
      get.onsuccess = () => resolve(String(get.result));
      get.onerror = () => reject(get.error);
    });
    db.close();
    const parsed = JSON.parse(raw) as
      | { save?: { state: SavedGameSnapshot } }
      | { state: SavedGameSnapshot };
    if ("save" in parsed && parsed.save) return parsed.save.state;
    return (parsed as { state: SavedGameSnapshot }).state;
  }, { prefix: SAVE_PREFIX, id: gameId });
}

async function rackCount(page: Page, gameId: string): Promise<number> {
  const state = await savedGameState(page, gameId);
  return state.datacenters.reduce(
    (total, datacenter) => total + datacenter.placements.length,
    0,
  );
}

test("an in-game switch opens the exact saved session in both directions on one origin", async ({ page }) => {
  test.setTimeout(120_000);
  await skipWithoutWebGL(page);
  const state = buildShowcase();
  await installSave(page.context(), state);
  await page.context().addInitScript(() => window.localStorage.setItem("datacenter-tycoon:tutorial-v1", "seen"));

  await page.goto(BASE_2D);
  await page.getByRole("button", { name: /load game/i }).first().click();
  await page.evaluate(() => { window.location.hash = "#/dc/dc-garage/floor"; });
  await page.waitForSelector('[data-testid="floor-view"]');
  const beforePlacement = await page.getByRole("button", { name: /^Decommission .* Rack$/ }).count();

  await page.locator('[data-testid="rack-palette"] [data-spec-id="C0"]').click();
  await page.getByRole("button", { name: /^Empty slot .* place C0 Compute Rack$/ }).first().click();
  await expect(page.getByRole("button", { name: /^Decommission .* Rack$/ })).toHaveCount(beforePlacement + 1);
  await page.getByTitle("1× speed").click();
  await expect.poll(() => savedGameState(page, state.gameId).then((saved) => saved.game.speed)).toBe(1);

  const racksAfterPlacement = await rackCount(page, state.gameId);
  await page.getByTestId("topbar-play-in-3d-link").click();
  await page.waitForURL((url) => url.origin === ORIGIN && url.pathname === "/");
  await page.waitForSelector('[data-testid="scene-canvas"] canvas', { timeout: 30_000 });
  expect(await rackCount(page, state.gameId)).toBe(racksAfterPlacement);
  expect((await savedGameState(page, state.gameId)).game.speed).toBe(1);

  await page.getByTestId("hud-view-2d-link").click();
  await page.waitForURL((url) => url.origin === ORIGIN && url.pathname === "/2d/");
  await page.waitForSelector('[data-testid="floor-view"]');
  expect(await rackCount(page, state.gameId)).toBe(racksAfterPlacement);
  expect((await savedGameState(page, state.gameId)).game.speed).toBe(1);
});
