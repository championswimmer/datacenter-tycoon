import { expect, test } from "@playwright/test";
import { reduce } from "@datacenter-tycoon/game-logic";
import { buildDatacenter, createTestGame } from "../../src/testing/gameStates.js";
import { goToRoute, installSave, openSavedGame, skipWithoutWebGL } from "../support/browser";
import { emptyHallSlots, hallRackAt, tapIcon } from "../support/build";
import { paused } from "../support/saves";
import { PHONES, auditScreen } from "../support/touch";

/**
 * First-rack nudge (new games start paused): after the first rack the "start the clock" callout shows under the top bar.
 * On phones it must not overlap the bar, keep ≥ 44 px tap targets, pass the touch audit, and Start must run the clock.
 * Uses a paused save with an empty hall (a loaded save never fires the nudge on mount, only on the 0 → 1 rack transition).
 */
const HALL = "dc-nudge";
const state = paused(reduce(buildDatacenter(createTestGame(), HALL, "garage"), { type: "SetSpeed", speed: 0 }));

for (const phone of PHONES) {
  test.describe(`start-clock nudge ${phone.name}`, () => {
    test.use({ viewport: { width: phone.width, height: phone.height }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });

    test("appears after the first rack, clear of the top bar, and Start runs the clock", async ({ page, baseURL }) => {
      test.setTimeout(120_000);
      await skipWithoutWebGL(page);
      await installSave(page.context(), state);
      await openSavedGame(page, { baseUrl: baseURL!, query: { quality: "low" }, hash: "#/world" });
      await goToRoute(page, "#/world", "world");
      await goToRoute(page, `#/dc/${HALL}`, "hall");
      await page.waitForTimeout(600);
      await expect(page.getByTestId("start-timeline-nudge-start")).toHaveCount(0);

      await tapIcon(page, "C0");
      const [slot] = await emptyHallSlots(page, 1);
      await page.touchscreen.tap(slot!.x, slot!.y);
      await expect.poll(() => hallRackAt(page, slot!)).toBe("C0");

      const nudge = page.getByTestId("start-timeline-nudge");
      const start = page.getByTestId("start-timeline-nudge-start");
      await expect(start).toBeVisible();
      await page.waitForTimeout(500);

      const bar = (await page.getByTestId("hud-panel-top").locator("header").boundingBox())!;
      const box = (await nudge.locator("> div").boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(phone.width);
      for (const control of [start, page.getByTestId("start-timeline-nudge-dismiss")]) {
        const b = (await control.boundingBox())!;
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(b.width).toBeGreaterThanOrEqual(44);
      }

      const audit = await auditScreen(page, "start nudge", '[data-testid="start-timeline-nudge"]');
      expect(audit.problems, audit.problems.join("\n")).toEqual([]);

      await start.tap();
      await expect(start).toHaveCount(0);
      await expect(page.getByTitle("1× speed")).toHaveAttribute("aria-pressed", "true");
    });
  });
}
