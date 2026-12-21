import { expect, test } from "@playwright/test";
import { installSave } from "../support/browser";
import { buildShowcase } from "../support/showcase";
import { PHONES, auditScreen, type ScreenAudit } from "../support/touch";

/**
 * The 2D client (served from `packages/web` on its own port by `playwright.config.ts`) shares the start screen and the
 * tutorial with the 3D client, so the same phone audit runs against it: real touch, 390×844 and 360×640.
 */
const BASE_2D = `http://127.0.0.1:${process.env.WEB3D_PREVIEW_PORT_2D ?? 4175}/`;
const state = buildShowcase();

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
