import { expect, test, type Page } from "@playwright/test";
import { installSave } from "../support/browser";
import { buildShowcase } from "../support/showcase";

/**
 * Save storage (#50) in a real browser, against the 2D client (`playwright.config.ts` serves `packages/web` on its own port):
 *  - an old `localStorage` save (the format the e2e seeding helper writes, i.e. what players had before) is migrated into
 *    IndexedDB on first load, and only then removed from `localStorage`;
 *  - a rack placed in the game survives a reload because it was saved to IndexedDB (not `localStorage`);
 *  - a brand-new game saves to IndexedDB too.
 */
const BASE_2D = `http://127.0.0.1:${process.env.WEB3D_PREVIEW_PORT_2D ?? 4175}/`;
const GARAGE_FLOOR = "#/dc/dc-garage/floor";
const SAVE_PREFIX = "datacenter-tycoon:save-v1";

interface StorageSnapshot {
  localStorageSaveKeys: string[];
  idbKeys: string[];
  idbIndex: Array<{ gameId: string; tick: number }>;
  rackCountByGame: Record<string, number>;
}

/** What is actually stored, read straight from the browser (not through the app's own persistence module). */
async function snapshotStorage(page: Page): Promise<StorageSnapshot> {
  return page.evaluate(async (prefix) => {
    const localStorageSaveKeys = Object.keys(window.localStorage).filter(
      (key) => key.startsWith(prefix) || key === "datacenter-tycoon:save-index",
    );
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("datacenter-tycoon", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("kv");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const read = <T,>(run: (store: IDBObjectStore) => IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        const request = run(db.transaction("kv", "readonly").objectStore("kv"));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const idbKeys = (await read((store) => store.getAllKeys())) as string[];
    const rawIndex = (await read((store) => store.get("datacenter-tycoon:save-index"))) as string | undefined;
    const idbIndex = rawIndex ? (JSON.parse(rawIndex) as Array<{ gameId: string; tick: number }>) : [];
    const rackCountByGame: Record<string, number> = {};
    for (const entry of idbIndex) {
      const raw = (await read((store) => store.get(`${prefix}:${entry.gameId}`))) as string | undefined;
      // Count rack placements anywhere in the save (envelope or bare format).
      rackCountByGame[entry.gameId] = raw ? (raw.match(/"rackTypeId"|"specId":"[CMSG]\d/g) ?? []).length : -1;
    }
    db.close();
    return { localStorageSaveKeys, idbKeys, idbIndex, rackCountByGame };
  }, SAVE_PREFIX);
}

async function loadGame(page: Page): Promise<void> {
  await page.goto(BASE_2D);
  await page.getByRole("button", { name: /load game/i }).first().click();
  await page.getByRole("button", { name: /load game/i }).first().waitFor({ state: "detached" });
}

const installedRacks = (page: Page) => page.getByRole("button", { name: /^Decommission .* Rack$/ }).count();

test.describe("game saves live in IndexedDB (#50)", () => {
  test("migrates an old localStorage save, then a rack placed in the game survives a reload", async ({ page }) => {
    test.setTimeout(120_000);
    const state = buildShowcase();
    await installSave(page.context(), state);
    await page.context().addInitScript(() => window.localStorage.setItem("datacenter-tycoon:tutorial-v1", "seen"));
    await loadGame(page);

    // Migrated: the save is in IndexedDB, verified and gone from localStorage.
    let storage = await snapshotStorage(page);
    expect(storage.localStorageSaveKeys).toEqual([]);
    expect(storage.idbIndex.map((entry) => entry.gameId)).toEqual([state.gameId]);
    expect(storage.idbKeys).toContain(`${SAVE_PREFIX}:${state.gameId}`);

    // Place a rack in the garage (4 of 8 slots used) through the real UI.
    await page.evaluate((hash) => { window.location.hash = hash; }, GARAGE_FLOOR);
    await page.waitForSelector('[data-testid="floor-view"]');
    const racksBefore = await installedRacks(page);
    expect(racksBefore).toBeGreaterThan(0);
    await page.locator('[data-testid="rack-palette"] [data-spec-id="C0"]').click();
    await expect(page.locator('[data-testid="rack-palette"] [data-spec-id="C0"]')).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: /^Empty slot .* place C0 Compute Rack$/ }).first().click();
    await expect.poll(() => installedRacks(page)).toBe(racksBefore + 1);

    // The autosave lands in IndexedDB, with no localStorage copy.
    await expect.poll(async () => (await snapshotStorage(page)).rackCountByGame[state.gameId]).toBeGreaterThan(
      storage.rackCountByGame[state.gameId] ?? 0,
    );
    storage = await snapshotStorage(page);
    expect(storage.localStorageSaveKeys).toEqual([]);

    // A reload (the start screen offers the save again; the old localStorage seed is not re-applied over it).
    await page.reload();
    await page.getByRole("button", { name: /load game/i }).first().click();
    await page.getByRole("button", { name: /load game/i }).first().waitFor({ state: "detached" });
    await page.evaluate((hash) => { window.location.hash = hash; }, GARAGE_FLOOR);
    await page.waitForSelector('[data-testid="floor-view"]');
    expect(await installedRacks(page)).toBe(racksBefore + 1);
  });

  test("a new game is saved to IndexedDB and offered again after a reload", async ({ page }) => {
    test.setTimeout(120_000);
    await page.context().addInitScript(() => window.localStorage.setItem("datacenter-tycoon:tutorial-v1", "seen"));
    await page.goto(BASE_2D);
    await expect(page.getByRole("button", { name: /^play$/i })).toBeVisible();
    await page.getByRole("textbox").first().fill("Smoke Test");
    await page.getByRole("button", { name: /^play$/i }).click();
    // Changing the speed is an action: any non-tick action autosaves at once.
    await page.getByRole("button", { name: "▶", exact: true }).click();

    await expect.poll(async () => (await snapshotStorage(page)).idbIndex.length).toBe(1);
    expect((await snapshotStorage(page)).localStorageSaveKeys).toEqual([]);

    await page.reload();
    await expect(page.getByRole("button", { name: /load game/i })).toBeVisible();
  });
});

/**
 * IndexedDB that is unusable the way it is on the engines we cannot run in private mode: Safari / WebKit private browsing (old
 * versions) throws on `indexedDB.open`; some webviews and locked-down Firefox profiles have no `indexedDB` or fail the open
 * request. The app must fall back to `localStorage` for saves, with no notice and no lost game.
 */
const IDB_FAILURES = {
  "indexedDB is missing": () => {
    Object.defineProperty(window, "indexedDB", { value: undefined, configurable: true });
  },
  "indexedDB.open throws (WebKit private mode)": () => {
    const failing = { open: () => { throw new DOMException("The operation is insecure.", "SecurityError"); } };
    Object.defineProperty(window, "indexedDB", { value: failing, configurable: true });
  },
  "the open request errors (Firefox private mode / disabled storage)": () => {
    const failing = {
      open: () => {
        const request: { error: DOMException; onerror?: () => void } = { error: new DOMException("A mutation operation was attempted on a database that did not allow mutations.", "InvalidStateError") };
        setTimeout(() => request.onerror?.(), 0);
        return request;
      },
    };
    Object.defineProperty(window, "indexedDB", { value: failing, configurable: true });
  },
} as const;

test.describe("IndexedDB unavailable: saves fall back to localStorage", () => {
  for (const [name, breakIndexedDb] of Object.entries(IDB_FAILURES)) {
    test(`a new game is saved to localStorage and offered again after a reload (${name})`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.context().addInitScript(() => window.localStorage.setItem("datacenter-tycoon:tutorial-v1", "seen"));
      await page.context().addInitScript(breakIndexedDb);
      const warnings: string[] = [];
      page.on("console", (message) => { if (message.type() === "warning") warnings.push(message.text()); });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));

      await page.goto(BASE_2D);
      await expect(page.getByRole("button", { name: /^play$/i })).toBeVisible();
      await page.getByRole("textbox").first().fill("Private Mode");
      await page.getByRole("button", { name: /^play$/i }).click();
      await page.getByRole("button", { name: "▶", exact: true }).click();

      await expect
        .poll(() => page.evaluate((prefix) => Object.keys(window.localStorage).filter((key) => key.startsWith(prefix)).length, SAVE_PREFIX))
        .toBeGreaterThan(0);
      expect(await page.evaluate(() => window.localStorage.getItem("datacenter-tycoon:save-index"))).toContain("Private Mode");
      // Not the "your saves are not being stored" notice: localStorage is a working store.
      await expect(page.getByText(/not (being )?(saved|stored)|cannot save|unable to save/i)).toHaveCount(0);
      expect(warnings.some((text) => text.includes("IndexedDB unavailable, saving to localstorage"))).toBe(true);

      await page.reload();
      await expect(page.getByRole("button", { name: /load game/i })).toBeVisible();
      await page.getByRole("button", { name: /load game/i }).first().click();
      await page.getByRole("button", { name: /load game/i }).first().waitFor({ state: "detached" });
      await page.waitForSelector("main");
      expect(errors).toEqual([]);
    });
  }

  test("an old localStorage save loads and keeps working when IndexedDB is unusable", async ({ page }) => {
    test.setTimeout(120_000);
    const state = buildShowcase();
    await installSave(page.context(), state);
    await page.context().addInitScript(() => window.localStorage.setItem("datacenter-tycoon:tutorial-v1", "seen"));
    await page.context().addInitScript(IDB_FAILURES["indexedDB.open throws (WebKit private mode)"]);
    await loadGame(page);
    // Still in localStorage (nothing to migrate into), and the game is on screen.
    expect(await page.evaluate((prefix) => Object.keys(window.localStorage).filter((key) => key.startsWith(prefix)).length, SAVE_PREFIX)).toBe(1);
    await page.evaluate((hash) => { window.location.hash = hash; }, GARAGE_FLOOR);
    await page.waitForSelector('[data-testid="floor-view"]');
    expect(await installedRacks(page)).toBeGreaterThan(0);
  });
});
