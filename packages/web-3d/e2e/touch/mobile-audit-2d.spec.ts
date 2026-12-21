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

      // One decorative branch per slot (hyperscale: 8 rows x 25), every piece of it inert to touch.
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
      expect(inert.branches).toBe(200);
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

  test("pipe trunks span every slot column (hyperscale, 25 columns)", async ({ page }) => {
    test.setTimeout(120_000);
    await openLiquidFloor(page);
    const rows = (await page.evaluate(`(function () {
      var out = [];
      var seen = new Set();
      document.querySelectorAll('${FLOOR} [data-pipe-branch]').forEach(function (b) {
        var row = b.parentElement.parentElement;
        if (seen.has(row)) return;
        seen.add(row);
        var slots = Array.prototype.slice.call(row.children).filter(function (c) { return c.querySelector("[data-pipe-branch]"); });
        var first = slots[0].getBoundingClientRect(), last = slots[slots.length - 1].getBoundingClientRect();
        var trunk = parseFloat(getComputedStyle(row, "::before").width), ret = parseFloat(getComputedStyle(row, "::after").width);
        out.push({ slots: slots.length, span: last.right - first.left, trunk: trunk, ret: ret, rowWidth: row.getBoundingClientRect().width });
      });
      return out;
    })()`)) as Array<{ slots: number; span: number; trunk: number; ret: number; rowWidth: number }>;
    expect(rows).toHaveLength(8);
    for (const row of rows) {
      expect(row.slots).toBe(25);
      expect(Math.abs(row.trunk - row.span), `supply trunk ${row.trunk} vs slots ${row.span}`).toBeLessThanOrEqual(1);
      expect(Math.abs(row.ret - row.span), `return trunk ${row.ret} vs slots ${row.span}`).toBeLessThanOrEqual(1);
    }
    // Tracks really do overflow the row box here, so this guards the case a width:100% trunk would get wrong.
    expect(rows[0]!.span).toBeGreaterThan(rows[0]!.rowWidth);
    if (process.env.LIQUID_SHOT_DIR) await page.screenshot({ path: `${process.env.LIQUID_SHOT_DIR}/liquid-floor-1440.png` });
  });
});
