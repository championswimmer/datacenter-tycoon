import { expect, test, type Page } from "@playwright/test";
import { goToRoute, installSave, openSavedGame, skipWithoutWebGL } from "../support/browser";
import {
  BAR,
  BAR_SPEC_IDS,
  barStatus,
  emptyHallSlots,
  hallRackAt,
  hallRacks,
  paletteIcon,
  stopButton,
  swipeToIcon,
  tapIcon,
} from "../support/build";
import { SHOWCASE_HALL_ID, buildShowcase } from "../support/showcase";
import { PHONES } from "../support/touch";

/**
 * The rack build bar on phones, in both clients, with real touch: it is there on load, every rack type can be swiped to and
 * is a ≥ 44 px target, a tapped type stays armed while two slots are tapped, ✕ stops, and a blocked type says why.
 * The showcase warehouse is air cooled, so every tier 3 rack is blocked there.
 */
const state = buildShowcase();
const regionId = String(state.map.regions[0]!.id);
const BASE_2D = `http://127.0.0.1:${process.env.WEB3D_PREVIEW_PORT_2D ?? 4175}/`;
const BLOCKED = "C3";
const BLOCKED_REASON = /Tier 3 requires liquid cooling/;

/** The bar is on screen as the screen opens: nothing scrolled, its first icon fully visible and on top. */
async function expectBarOnLoad(page: Page): Promise<void> {
  // Not `ratio: 1`: a sticky bar on a fractional layout position reports 0.9997.
  await expect(page.locator(BAR)).toBeInViewport({ ratio: 0.99 });
  await expect(barStatus(page)).toContainText("Tap a rack, then tap slots");
  await expect.poll(async () => (await swipeToIcon(page, BAR_SPEC_IDS[0]!)).reachable).toBe(true);
}

/** Forwards through the whole bar, then back to the first icon, by swiping only. */
async function expectEveryIconSwipeable(page: Page): Promise<void> {
  expect(BAR_SPEC_IDS).toHaveLength(16);
  for (const id of [...BAR_SPEC_IDS, BAR_SPEC_IDS[0]!]) {
    const view = await swipeToIcon(page, id);
    expect(view.width, `${id} tap target width`).toBeGreaterThanOrEqual(44);
    expect(view.height, `${id} tap target height`).toBeGreaterThanOrEqual(44);
  }
}

async function expectArmed(page: Page, id: string): Promise<void> {
  await expect(paletteIcon(page, id)).toHaveAttribute("aria-pressed", "true");
  await expect(barStatus(page)).toContainText(`Placing ${id}`);
  const stop = (await stopButton(page).boundingBox())!;
  expect(Math.min(stop.width, stop.height), "✕ tap target").toBeGreaterThanOrEqual(44);
  // A phone's default tap flash is a square box behind the rounded icon (where the engine has one at all).
  const flash = await paletteIcon(page, id).evaluate((el) => getComputedStyle(el).getPropertyValue("-webkit-tap-highlight-color"));
  expect(["", "rgba(0, 0, 0, 0)", "transparent"]).toContain(flash);
}

async function expectDisarmed(page: Page): Promise<void> {
  await expect(page.locator(`${BAR} [aria-pressed="true"]`)).toHaveCount(0);
  await expect(stopButton(page)).toHaveCount(0);
}

async function expectBlockedReason(page: Page): Promise<void> {
  await tapIcon(page, BLOCKED);
  await expect(barStatus(page)).toContainText(BLOCKED_REASON);
  await expect(paletteIcon(page, BLOCKED)).toHaveAttribute("aria-disabled", "true");
  await expectDisarmed(page);
}

async function openHall(page: Page, baseURL: string): Promise<void> {
  await installSave(page.context(), state);
  await openSavedGame(page, { baseUrl: baseURL, query: { quality: "low" }, hash: "#/world" });
  await goToRoute(page, "#/world", "world");
  await goToRoute(page, `#/region/${regionId}`, "district");
  await goToRoute(page, `#/dc/${SHOWCASE_HALL_ID}`, "hall");
  await page.waitForTimeout(600);
}

async function openFloor(page: Page): Promise<void> {
  await installSave(page.context(), state);
  await page.context().addInitScript(() => window.localStorage.setItem("datacenter-tycoon:tutorial-v1", "seen"));
  await page.goto(BASE_2D);
  await page.getByRole("button", { name: /load game/i }).first().tap();
  await page.getByRole("button", { name: /load game/i }).first().waitFor({ state: "detached" });
  await page.evaluate((id) => { window.location.hash = `#/dc/${id}/floor`; }, SHOWCASE_HALL_ID);
  await page.waitForSelector('[data-testid="floor-view"]');
  await page.waitForTimeout(500);
}

/** The first `count` empty floor slots, as `[row, position]`. */
async function emptyFloorSlots(page: Page, count: number): Promise<Array<[string, string]>> {
  const slots = await page
    .locator('[data-testid="floor-view"] button[aria-label^="Empty slot"]')
    .evaluateAll((buttons) => buttons.map((b) => [b.getAttribute("data-slot-row")!, b.getAttribute("data-slot-position")!] as [string, string]));
  expect(slots.length).toBeGreaterThanOrEqual(count);
  return slots.slice(0, count);
}

for (const phone of PHONES) {
  test.describe(`build bar ${phone.name}`, () => {
    test.use({ viewport: { width: phone.width, height: phone.height }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });

    test("3D hall: swipe to every rack, arm, place two, stop, blocked reason", async ({ page, baseURL }) => {
      await skipWithoutWebGL(page);
      test.setTimeout(240_000);
      await openHall(page, baseURL!);
      await expectBarOnLoad(page);
      await expectEveryIconSwipeable(page);

      const before = (await hallRacks(page)).length;
      await tapIcon(page, "C1");
      await expectArmed(page, "C1");

      for (let placed = 1; placed <= 2; placed += 1) {
        const [slot] = await emptyHallSlots(page, 1);
        await page.touchscreen.tap(slot!.x, slot!.y);
        await expect.poll(() => hallRackAt(page, slot!)).toBe("C1");
        expect((await hallRacks(page)).length).toBe(before + placed);
        await expectArmed(page, "C1");
      }

      await stopButton(page).tap();
      await expectDisarmed(page);
      const [free] = await emptyHallSlots(page, 1);
      await page.touchscreen.tap(free!.x, free!.y);
      await expect(barStatus(page)).toContainText("Pick a rack from the build bar first");
      expect((await hallRacks(page)).length).toBe(before + 2);

      await expectBlockedReason(page);
    });

    test("2D floor: swipe to every rack, arm, place two, stop, blocked reason", async ({ page }) => {
      test.setTimeout(240_000);
      await openFloor(page);
      await expectBarOnLoad(page);
      await expectEveryIconSwipeable(page);

      const slots = await emptyFloorSlots(page, 3);
      const cell = ([row, position]: [string, string]) =>
        page.locator(`[data-testid="floor-view"] [data-slot-row="${row}"][data-slot-position="${position}"]`);
      const racks = page.getByRole("button", { name: /^Decommission .* Rack$/ });
      const before = await racks.count();

      await tapIcon(page, "C1");
      await expectArmed(page, "C1");
      for (const [i, slot] of slots.slice(0, 2).entries()) {
        await cell(slot).tap();
        await expect(cell(slot).getByRole("button", { name: /^Decommission .* Rack$/ })).toHaveCount(1);
        await expect(cell(slot)).toContainText("C1");
        await expect(racks).toHaveCount(before + i + 1);
        await expectArmed(page, "C1");
      }

      await stopButton(page).tap();
      await expectDisarmed(page);
      await cell(slots[2]!).tap();
      await expect(barStatus(page)).toContainText("Pick a rack from the build bar first");
      await expect(racks).toHaveCount(before + 2);

      await expectBlockedReason(page);
    });
  });
}
