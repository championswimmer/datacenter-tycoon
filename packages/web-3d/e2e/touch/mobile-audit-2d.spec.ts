import { expect, test, type Page } from "@playwright/test";
import { installSave } from "../support/browser";
import { SHOWCASE_LIQUID_HALL_ID, buildShowcase } from "../support/showcase";
import { PHONES, auditScreen, drag, findScrollers, tappableProblems, type ScreenAudit } from "../support/touch";

/**
 * The 2D client (served from `packages/web` on its own port by `playwright.config.ts`) shares the start screen and the
 * tutorial with the 3D client, so the same phone audit runs against it: real touch, 390×844 and 360×640.
 */
const BASE_2D = `http://127.0.0.1:${process.env.WEB3D_PREVIEW_PORT_2D ?? 4175}/`;
const state = buildShowcase();

const FLOOR = '[data-testid="floor-view"]';

/** Save + "tutorial seen" before boot, load the game, then route to the hyperscale (liquid-cooled from the start) floor. */
async function openLiquidFloor(page: Page): Promise<void> {
  await installSave(page.context(), state);
  await page.context().addInitScript(() => window.localStorage.setItem("datacenter-tycoon:tutorial-v1", "seen"));
  await page.goto(BASE_2D);
  const name = page.getByRole("textbox").first();
  if (await name.isVisible().catch(() => false)) await name.fill("Tester");
  await page.getByRole("button", { name: /load game/i }).first().click();
  // The start screen is a <main> too, and loading a save is async (IndexedDB, #50): wait for the start screen to be gone.
  await page.getByRole("button", { name: /load game/i }).first().waitFor({ state: "detached" });
  await page.waitForSelector("main");
  await page.evaluate((id) => { window.location.hash = `#/dc/${id}/floor`; }, SHOWCASE_LIQUID_HALL_ID);
  await page.waitForSelector(`${FLOOR} [data-pipe-branch]`, { timeout: 30_000 });
  await page.waitForTimeout(300);
}

function report(audits: ScreenAudit[]): void {
  const lines = audits.flatMap((a) => a.problems.map((p) => `${a.screen}: ${p}`));
  expect(lines, lines.join("\n")).toEqual([]);
}

for (const phone of PHONES) {
  test.describe(`2D touch audit ${phone.name}`, () => {
    test.use({ viewport: { width: phone.width, height: phone.height }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });

    test("start screen and leaderboard", async ({ page }) => {
      const audits: ScreenAudit[] = [];
      await page.goto(BASE_2D);
      await page.waitForSelector("main");
      await page.waitForTimeout(500);
      audits.push(await auditScreen(page, "2D start (new game)", null));
      await page.getByRole("button", { name: /view leaderboard/i }).tap();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.waitForTimeout(500);
      audits.push(await auditScreen(page, "2D leaderboard dialog", '[role="dialog"]'));
      report(audits);
    });

    test("start screen with a saved game", async ({ page }) => {
      test.setTimeout(120_000);
      const audits: ScreenAudit[] = [];
      await installSave(page.context(), state);
      await page.goto(BASE_2D);
      await page.waitForSelector("main");
      await page.waitForTimeout(500);
      audits.push(await auditScreen(page, "2D start (saved game)", null));
      await expect(page.getByRole("button", { name: /load game/i })).toBeVisible();
      report(audits);
    });

    test("liquid-cooled floor: pipes do not block taps or swipe-scrolling", async ({ page }) => {
      test.setTimeout(120_000);
      await openLiquidFloor(page);

      // One decorative branch per mounted slot (hyperscale: 8 rows x 25, windowed: only the cards near the screen mount),
      // every piece of it inert to touch.
      const inert = await page.evaluate(`(function () {
        var branches = Array.prototype.slice.call(document.querySelectorAll('${FLOOR} [data-pipe-branch]'));
        var slots = document.querySelectorAll('${FLOOR} [data-slot-label]').length;
        var bad = [];
        branches.forEach(function (b) {
          [null, "::before", "::after"].forEach(function (pseudo) {
            if (getComputedStyle(b, pseudo).pointerEvents !== "none") bad.push("branch" + (pseudo || ""));
          });
        });
        var lists = Array.prototype.slice.call(document.querySelectorAll('${FLOOR} [class*="mobileSlotListPlumbed"]'));
        lists.forEach(function (l) {
          ["::before", "::after"].forEach(function (pseudo) {
            if (getComputedStyle(l, pseudo).pointerEvents !== "none") bad.push("trunk" + pseudo);
          });
        });
        var buttons = Array.prototype.slice.call(document.querySelectorAll('${FLOOR} button[aria-label^="Empty slot"]'));
        var small = buttons.filter(function (b) { var r = b.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).length;
        return { branches: branches.length, slots: slots, lists: lists.length, bad: bad, small: small,
          pageOverflowX: document.documentElement.scrollWidth - window.innerWidth };
      })()`) as { branches: number; slots: number; lists: number; bad: string[]; small: number; pageOverflowX: number };
      expect(inert.branches).toBeGreaterThan(0);
      expect(inert.branches, "the 200-card floor is windowed on a phone").toBeLessThan(120);
      expect(inert.branches).toBe(inert.slots);
      expect(inert.lists).toBe(8);
      expect(inert.bad).toEqual([]);
      expect(inert.small, "empty slots under the 44px tap target").toBe(0);
      expect(inert.pageOverflowX, "pipes in the gutter must not add horizontal page scroll").toBeLessThanOrEqual(0);

      // Every control is hit-testable at its centre (nothing, pipes included, covers it).
      const problems = await tappableProblems(page, FLOOR);
      expect(problems.map((p) => `${p.target}: ${p.problem}`)).toEqual([]);

      // Swipe-scrolling still works with the finger starting on a slot card (200 cards: a few swipes are enough).
      // (the tap check above scrolled the list around: bring it back to the top first). The scroller is the DC view column
      // that holds the header and the floor, so look at the whole page, not only inside the floor.
      const longest = async () => (await findScrollers(page, null)).filter((s) => s.maxScroll > 1000).sort((a, b) => b.maxScroll - a.maxScroll)[0];
      await page.evaluate(`document.querySelectorAll('*').forEach(function (e) { if (e.scrollTop > 0 && e.scrollHeight > e.clientHeight) e.scrollTop = 0; })`);
      const scroller = await longest();
      expect(scroller && scroller.x >= 0, "a finger can start a swipe on the floor list").toBeTruthy();
      let top = scroller!.scrollTop;
      for (let i = 0; i < 4; i += 1) {
        await drag(page, scroller!.x, scroller!.yLow, scroller!.yHigh);
        await page.waitForTimeout(60);
        const now = (await longest())!.scrollTop;
        expect(now, `swipe ${i + 1} moved the floor`).toBeGreaterThan(top + 20);
        top = now;
      }
      await page.screenshot({ path: process.env.LIQUID_SHOT_DIR ? `${process.env.LIQUID_SHOT_DIR}/liquid-floor-${phone.name}.png` : undefined });
    });

    test("new game: tutorial modal steps", async ({ page }) => {
      test.setTimeout(120_000);
      const audits: ScreenAudit[] = [];
      await page.goto(BASE_2D);
      await page.getByRole("textbox").first().fill("Phone");
      await page.getByRole("button", { name: /^play$/i }).first().tap();
      const tutorial = page.getByRole("dialog", { name: /how to play/i });
      await expect(tutorial).toBeVisible({ timeout: 30_000 });
      for (let step = 1; step < 40; step += 1) {
        await page.waitForTimeout(150);
        audits.push(await auditScreen(page, `2D tutorial step ${step}`, '[role="dialog"]'));
        const finish = tutorial.getByRole("button", { name: /^finish$/i });
        if (await finish.count()) {
          await finish.tap();
          break;
        }
        await tutorial.getByRole("button", { name: /^next$/i }).tap();
      }
      await expect(tutorial).toHaveCount(0);
      report(audits);
    });
  });
}

test.describe("2D liquid floor at desktop width", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("pipe trunks span every slot column (hyperscale, 25 columns, windowed)", async ({ page }) => {
    test.setTimeout(120_000);
    await openLiquidFloor(page);
    const measure = () =>
      page.evaluate(`(function () {
        var rowsEl = document.querySelector('${FLOOR} [data-floor-rows]');
        var rows = Array.prototype.slice.call(rowsEl.children);
        var first = rows.filter(function (r) { return r.querySelector("[data-pipe-branch]"); })[0];
        var slots = Array.prototype.slice.call(first.children).filter(function (c) { return c.hasAttribute("data-slot-position"); });
        var a = slots[0].getBoundingClientRect(), b = slots[1].getBoundingClientRect();
        return {
          scroller: rowsEl.parentElement.scrollLeft,
          rowCount: rows.length,
          placeholders: rows.filter(function (r) { return r.hasAttribute("data-placeholder"); }).length,
          firstRowSlots: slots.length,
          firstPosition: Number(slots[0].dataset.slotPosition),
          lastPosition: Number(slots[slots.length - 1].dataset.slotPosition),
          firstLeft: a.left, firstWidth: a.width, pitch: b.left - a.left,
          lastRight: slots[slots.length - 1].getBoundingClientRect().right,
          rowWidth: first.getBoundingClientRect().width,
          trunks: rows.map(function (r) { return { trunk: parseFloat(getComputedStyle(r, "::before").width), ret: parseFloat(getComputedStyle(r, "::after").width) }; })
        };
      })()`) as Promise<{
        scroller: number; rowCount: number; placeholders: number; firstRowSlots: number; firstPosition: number; lastPosition: number;
        firstLeft: number; firstWidth: number; pitch: number; lastRight: number; rowWidth: number;
        trunks: Array<{ trunk: number; ret: number }>;
      }>;

    const left = await measure();
    expect(left.rowCount).toBe(8);
    // Windowed: not every column of the 25-wide hall is mounted at 1440px, and the first column is.
    expect(left.firstPosition).toBe(0);
    expect(left.firstRowSlots).toBeLessThan(25);
    expect(left.firstRowSlots).toBeGreaterThan(10);
    // The trunks span all 25 columns in every row, mounted or a placeholder: 24 pitches plus one slot.
    const fullSpan = 24 * left.pitch + left.firstWidth;
    left.trunks.forEach((t, row) => {
      expect(Math.abs(t.trunk - fullSpan), `row ${row} supply trunk ${t.trunk} vs ${fullSpan}`).toBeLessThanOrEqual(1);
      expect(Math.abs(t.ret - fullSpan), `row ${row} return trunk ${t.ret} vs ${fullSpan}`).toBeLessThanOrEqual(1);
    });
    // Tracks really do overflow the row box here, so this guards the case a width:100% trunk would get wrong.
    expect(fullSpan).toBeGreaterThan(left.rowWidth);

    // Scroll the hall sideways: the far columns mount and the trunk still ends exactly at the last slot.
    await page.evaluate(`(function () { var s = document.querySelector('${FLOOR} [data-floor-rows]').parentElement; s.scrollLeft = s.scrollWidth; })()`);
    // The windowing follows scroll events one animation frame later: poll (a fixed wait raced in WebKit with a 3x-DPR canvas).
    await expect.poll(async () => (await measure()).lastPosition, { timeout: 10_000 }).toBe(24);
    const right = await measure();
    expect(right.scroller).toBeGreaterThan(0);
    expect(right.lastPosition).toBe(24);
    const trunkRight = left.firstLeft - right.scroller + right.trunks[0]!.trunk;
    expect(Math.abs(trunkRight - right.lastRight), "supply trunk ends at the last slot").toBeLessThanOrEqual(1);
    if (process.env.LIQUID_SHOT_DIR) await page.screenshot({ path: `${process.env.LIQUID_SHOT_DIR}/liquid-floor-1440.png` });
  });

  test("keyboard focus reaches slots that are not mounted and scrolls them into view (hyperscale)", async ({ page }) => {
    test.setTimeout(120_000);
    await openLiquidFloor(page);
    const slot = (row: number, position: number) =>
      page.locator(`${FLOOR} [data-slot-row="${row}"][data-slot-position="${position}"]`);
    await expect(slot(0, 24)).toHaveCount(0);

    await slot(0, 0).locator("xpath=descendant-or-self::button").first().focus();
    await page.keyboard.press("End");
    await expect(slot(0, 24)).toHaveCount(1);
    await expect(slot(0, 24).locator("xpath=descendant-or-self::button").first()).toBeFocused();
    await expect(slot(0, 24).locator("xpath=descendant-or-self::button").first()).toBeInViewport();

    await page.keyboard.press("ArrowDown");
    await expect(slot(1, 24).locator("xpath=descendant-or-self::button").first()).toBeFocused();
    await page.keyboard.press("Home");
    await expect(slot(1, 0).locator("xpath=descendant-or-self::button").first()).toBeFocused();
    await expect(slot(1, 0).locator("xpath=descendant-or-self::button").first()).toBeInViewport();
  });
});
