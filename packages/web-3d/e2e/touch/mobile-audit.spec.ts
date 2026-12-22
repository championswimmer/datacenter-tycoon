import { expect, test, type Page } from "@playwright/test";
import { goToRoute, installSave, openSavedGame, skipWithoutWebGL, webglAvailable } from "../support/browser";
import { emptyHallSlots, hallRackAt, hallRacks, paletteIcon, stopButton, tapIcon } from "../support/build";
import { SHOWCASE_HALL_ID, buildShowcase } from "../support/showcase";
import { PHONES, auditScreen, type ScreenAudit } from "../support/touch";

/**
 * Mobile tap-and-scroll audit (3D client). For every screen a phone player meets, at 390×844 and at a small 360×640:
 *  - every button / link / input is hit by `elementFromPoint` at its centre (nothing covers it, nothing clips it),
 *  - every scrollable area (the page, a dialog body, a long list) can be **swiped** with real touch input to its last pixel,
 *    and the last control in it is then on screen,
 *  - the page never clips content with `overflow: hidden` (what made the start card unreachable on small phones).
 * The 2D client's start screen is audited by `mobile-audit-2d.spec.ts` (same helpers).
 */
const state = buildShowcase();
const regionId = String(state.map.regions[0]!.id);

function report(audits: ScreenAudit[]): void {
  const lines = audits.flatMap((a) => a.problems.map((p) => `${a.screen}: ${p}`));
  expect(lines, lines.join("\n")).toEqual([]);
}

async function openPanel(page: Page, testId: string, title: RegExp): Promise<void> {
  await page.getByTestId(testId).tap();
  await expect(page.getByRole("dialog", { name: title }).or(page.getByRole("heading", { name: title }).first())).toBeVisible();
  await page.waitForTimeout(400);
}

/** Screen point (CSS px) just under a region's label anchor, i.e. on its pin. */
async function regionPoint(page: Page, regionId: string): Promise<{ x: number; y: number }> {
  return (await page.evaluate(`(function () {
    var e = window.__web3d.engine, a = e.controller.activeModule.getRegionAnchor(${JSON.stringify(regionId)});
    var cam = e.rig.camera; cam.updateMatrixWorld();
    var v = new cam.position.constructor(a.x, a.y - 4.5, a.z).project(cam);
    var r = document.querySelector('[data-testid="scene-canvas"] canvas').getBoundingClientRect();
    return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height };
  })()`)) as { x: number; y: number };
}

async function openGame(page: Page, baseURL: string, hash = "#/world"): Promise<void> {
  await installSave(page.context(), state);
  await openSavedGame(page, { baseUrl: baseURL, query: { quality: "low" }, hash });
  await goToRoute(page, "#/world", "world");
  await page.waitForTimeout(600);
}

for (const phone of PHONES) {
  test.describe(`touch audit ${phone.name}`, () => {
    test.use({ viewport: { width: phone.width, height: phone.height }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });

    test("start screen: new game, load game, leaderboard", async ({ page, baseURL }) => {
      const audits: ScreenAudit[] = [];
      await page.goto(`${baseURL}?debug=1`);
      await page.waitForSelector("main");
      await page.waitForTimeout(500);
      audits.push(await auditScreen(page, "start (new game)", null));
      // Tapping the name field must focus it (the soft keyboard opens on a real phone), not scroll the page away.
      await page.getByRole("textbox").first().tap();
      await expect(page.getByRole("textbox").first()).toBeFocused();
      await page.getByRole("button", { name: /view leaderboard/i }).tap();
      const board = page.getByRole("dialog");
      await expect(board).toBeVisible();
      await page.waitForTimeout(500);
      audits.push(await auditScreen(page, "leaderboard dialog", '[role="dialog"]'));
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      report(audits);
    });

    test("start screen with a saved game (load game)", async ({ page, baseURL }) => {
      await installSave(page.context(), state);
      await page.goto(`${baseURL}?debug=1`);
      await page.waitForSelector("main");
      await page.waitForTimeout(500);
      const audit = await auditScreen(page, "start (saved game)", null);
      await expect(page.getByRole("button", { name: /load game/i })).toBeVisible();
      report([audit]);
      await page.getByRole("button", { name: /load game/i }).first().tap();
      if (await webglAvailable(page)) await page.waitForSelector('[data-testid="scene-canvas"] canvas', { timeout: 30_000 });
      else test.info().annotations.push({ type: "no-webgl", description: "start screen audited; the 3D scene after Load game needs WebGL2, which this engine lacks" });
    });

    test("new game: tutorial modal, every step, Next / Skip", async ({ page, baseURL }) => {
      await skipWithoutWebGL(page);
      const audits: ScreenAudit[] = [];
      await page.goto(`${baseURL}?debug=1&quality=low`);
      await page.getByRole("textbox").first().fill("Phone");
      await page.getByRole("button", { name: /^play$/i }).first().tap();
      await page.waitForSelector('[data-testid="scene-canvas"] canvas', { timeout: 60_000 });
      const tutorial = page.getByRole("dialog", { name: /how to play/i });
      await expect(tutorial).toBeVisible();
      for (let step = 1; step < 40; step += 1) {
        await page.waitForTimeout(150);
        audits.push(await auditScreen(page, `tutorial step ${step}`, '[role="dialog"]'));
        const finish = tutorial.getByRole("button", { name: /^finish$/i });
        if (await finish.count()) {
          await finish.tap();
          break;
        }
        await tutorial.getByRole("button", { name: /^next$/i }).tap();
      }
      await expect(tutorial).toHaveCount(0);
      report(audits);
      // Skip also works with a finger: reopen from the "?" button.
      await page.getByRole("button", { name: /tutorial|help|how to play/i }).first().tap();
      await expect(tutorial).toBeVisible();
      await tutorial.getByRole("button", { name: /skip tutorial/i }).tap();
      await expect(tutorial).toHaveCount(0);
    });

    test("HUD, management panels, settings, credits and the selection list", async ({ page, baseURL }) => {
      await skipWithoutWebGL(page);
      // The longest audit: on a small phone the hall's selection list is short (the build bar is below it) and takes dozens of swipes.
      test.setTimeout(300_000);
      const audits: ScreenAudit[] = [];
      await installSave(page.context(), state);
      await openSavedGame(page, { baseUrl: baseURL!, query: { quality: "low" }, hash: "#/world" });
      await goToRoute(page, "#/world", "world");
      await page.waitForTimeout(800);
      audits.push(await auditScreen(page, "world HUD", '[data-testid="hud"]'));
      await goToRoute(page, `#/region/${regionId}`, "district");
      await page.waitForTimeout(600);
      audits.push(await auditScreen(page, "district HUD", '[data-testid="hud"]'));
      await goToRoute(page, `#/dc/${SHOWCASE_HALL_ID}`, "hall");
      await page.waitForTimeout(600);
      audits.push(await auditScreen(page, "hall HUD", '[data-testid="hud"]'));

      const panels: Array<[id: string, screen: string]> = [
        ["hud-open-datacenters", "datacenters"],
        ["hud-open-contracts", "contracts"],
        ["hud-open-finances", "finances"],
        ["hud-open-log", "log"],
        ["hud-open-resources", "resources"],
      ];
      for (const [testId, screen] of panels) {
        await page.getByTestId(testId).tap();
        const dialog = page.locator('[role="dialog"][aria-modal="true"], [role="complementary"]').first();
        await expect(dialog).toBeVisible();
        await page.waitForTimeout(500);
        audits.push(await auditScreen(page, `${screen} panel`, '[role="dialog"][aria-modal="true"]'));
        // The close button works with a finger.
        await page.getByRole("button", { name: /^close /i }).first().tap();
        await expect(page.locator('[role="dialog"][aria-modal="true"]')).toHaveCount(0);
      }

      await page.getByRole("button", { name: /selection list/i }).tap();
      await expect(page.getByTestId("selection-list")).toBeVisible();
      await page.waitForTimeout(300);
      audits.push(await auditScreen(page, "selection list", '[data-testid="selection-list"]'));
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: "Display settings" }).tap();
      await expect(page.getByTestId("settings-panel")).toBeVisible();
      await page.waitForTimeout(300);
      audits.push(await auditScreen(page, "settings panel", '[data-testid="settings-panel"]'));
      await page.getByTestId("open-credits").tap();
      await expect(page.getByTestId("credits-panel")).toBeVisible();
      await page.waitForTimeout(300);
      audits.push(await auditScreen(page, "credits panel", '[data-testid="credits-panel"]'));
      report(audits);
    });

    test("world: tapping a region (also beside its pin) opens the region panel and the build modal", async ({ page, baseURL }) => {
      await skipWithoutWebGL(page);
      test.setTimeout(120_000);
      const audits: ScreenAudit[] = [];
      await openGame(page, baseURL!);
      const pin = await regionPoint(page, "us_east");
      // Beside the pin, not on it: the forgiving hit area must still select a region. Pick an offset (about 17 px away) whose
      // point is on the canvas and not on a HUD button.
      let tapped = false;
      for (const [dx, dy] of [[14, 10], [-14, 10], [14, -10], [-14, -10], [0, 17], [0, -17], [17, 0], [-17, 0]] as const) {
        const onCanvas = await page.evaluate(
          `(function () { var e = document.elementFromPoint(${pin.x + dx}, ${pin.y + dy}); return !!e && e.tagName === "CANVAS"; })()`,
        );
        if (!onCanvas) continue;
        await page.touchscreen.tap(pin.x + dx, pin.y + dy);
        tapped = true;
        break;
      }
      expect(tapped, "a free spot beside the pin").toBe(true);
      await expect(page.getByTestId("region-panel-host")).toBeVisible();
      await page.waitForTimeout(500);
      audits.push(await auditScreen(page, "region panel", '[data-testid="region-panel-host"]'));
      await page.getByRole("button", { name: /build here/i }).tap();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.waitForTimeout(400);
      audits.push(await auditScreen(page, "new datacenter modal (region panel)", '[role="dialog"]'));
      await page.keyboard.press("Escape");
      report(audits);
    });

    test("district: new datacenter modal from the build lot", async ({ page, baseURL }) => {
      await skipWithoutWebGL(page);
      test.setTimeout(120_000);
      const audits: ScreenAudit[] = [];
      await openGame(page, baseURL!);
      await goToRoute(page, `#/region/${regionId}`, "district");
      await page.waitForTimeout(500);
      audits.push(await auditScreen(page, "district panel", '[data-testid="hud-panel-district"]'));
      await page.getByRole("button", { name: /build datacenter here/i }).tap();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.waitForTimeout(400);
      audits.push(await auditScreen(page, "new datacenter modal (district)", '[role="dialog"]'));
      report(audits);
    });

    test("hall: build bar, rack inspector, move rack modal and upgrade review", async ({ page, baseURL }) => {
      await skipWithoutWebGL(page);
      test.setTimeout(180_000);
      const audits: ScreenAudit[] = [];
      await openGame(page, baseURL!);
      await goToRoute(page, `#/region/${regionId}`, "district");
      await goToRoute(page, `#/dc/${SHOWCASE_HALL_ID}`, "hall");
      await page.waitForTimeout(600);
      const bar = '[data-testid="build-palette"]';
      await expect(page.locator(bar)).toBeVisible();
      audits.push(await auditScreen(page, "build bar (idle)", bar));
      await tapIcon(page, "C0");
      await expect(paletteIcon(page, "C0")).toHaveAttribute("aria-pressed", "true");
      audits.push(await auditScreen(page, "build bar (armed)", bar));
      const racksBefore = (await hallRacks(page)).length;
      const [empty] = await emptyHallSlots(page, 1);
      await page.touchscreen.tap(empty!.x, empty!.y);
      await expect.poll(() => hallRackAt(page, empty!)).toBe("C0");
      expect((await hallRacks(page)).length).toBe(racksBefore + 1);
      // The whole HUD with a rack armed: the bar (now with a status line and ✕) must not cover another control.
      audits.push(await auditScreen(page, "hall HUD while building", '[data-testid="hud"]'));
      await stopButton(page).tap();
      await expect(paletteIcon(page, "C0")).toHaveAttribute("aria-pressed", "false");

      const hall = state.datacenters.find((dc) => String(dc.id) === SHOWCASE_HALL_ID)!;
      const rack = hall.placements[0]!;
      await page.evaluate(
        `window.__web3dInteraction.select({ kind: "rack", datacenterId: ${JSON.stringify(SHOWCASE_HALL_ID)}, rackId: ${JSON.stringify(String(rack.id))}, row: ${rack.row}, position: ${rack.position} })`,
      );
      await expect(page.getByTestId("rack-inspector")).toBeVisible();
      await page.waitForTimeout(400);
      audits.push(await auditScreen(page, "rack inspector", '[data-testid="rack-inspector"]'));
      await page.getByTestId("rack-inspector").getByRole("button", { name: /^move…$/i }).tap();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.waitForTimeout(400);
      audits.push(await auditScreen(page, "move rack modal", '[role="dialog"]'));
      await page.keyboard.press("Escape");
      await page.evaluate("window.__web3dInteraction.endMove(); window.__web3dInteraction.select(null)");

      await page.getByTestId("hud-open-resources").tap();
      await expect(page.getByRole("dialog", { name: /datacenter/i })).toBeVisible();
      await page.waitForTimeout(500);
      const review = page.getByRole("button", { name: /^review /i }).first();
      await review.scrollIntoViewIfNeeded();
      await review.tap();
      const upgrade = '[aria-labelledby="upgrade-confirmation-title"]';
      await expect(page.locator(upgrade)).toBeVisible();
      await page.waitForTimeout(400);
      audits.push(await auditScreen(page, "upgrade review modal", upgrade));
      report(audits);
    });
  });
}
