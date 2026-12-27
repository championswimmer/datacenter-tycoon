import { expect, test, type Page } from "@playwright/test";
import { goToRoute, installSave, openSavedGame, skipWithoutWebGL } from "../support/browser";
import { seedSave } from "../support/saves";
import { buildShowcase } from "../support/showcase";
import { PHONES, auditScreen, drag, hasTouchDrag, swipeAcross, type ScreenAudit } from "../support/touch";

/**
 * Region upgrades (phones, real touch), in both clients: tapping the network exchange or the power station opens that
 * region's upgrades, the dialog scrolls and every control is tappable, and a tier can be bought. Also the start screen's
 * answer to a save from another version of the game.
 */
const state = buildShowcase();
const region = state.map.regions[0]!;
const regionId = String(region.id);
const BASE_2D = `http://127.0.0.1:${process.env.WEB3D_PREVIEW_PORT_2D ?? 4175}/`;
const DIALOG = '[role="dialog"]';

/** Where a tap lands on the district's infrastructure building of `kind`, or null while it is off screen or under the HUD. */
const SITE_POINT = `(function (kind) {
  var e = window.__web3d.engine, layout = e.controller.activeModule.getLayout();
  var cam = e.rig.camera; cam.updateMatrixWorld();
  var canvas = document.querySelector('[data-testid="scene-canvas"] canvas');
  var r = canvas.getBoundingClientRect();
  var site = layout.infrastructure.filter(function (s) { return s.kind === kind; })[0];
  var v = new cam.position.constructor((site.rect.minX + site.rect.maxX) / 2, 0, (site.rect.minZ + site.rect.maxZ) / 2).project(cam);
  var x = r.left + (v.x * 0.5 + 0.5) * r.width, y = r.top + (-v.y * 0.5 + 0.5) * r.height;
  return { x: x, y: y, clear: document.elementFromPoint(x, y) === canvas };
})`;

/** Pans the district by finger until the building can be tapped, then taps it. */
async function tapSite(page: Page, kind: "network_switch" | "power_station"): Promise<void> {
  const view = page.viewportSize()!;
  for (let i = 0; i < 14; i += 1) {
    const site = (await page.evaluate(`${SITE_POINT}(${JSON.stringify(kind)})`)) as { x: number; y: number; clear: boolean };
    if (site.clear) {
      await page.touchscreen.tap(site.x, site.y);
      return;
    }
    const dx = Math.max(-120, Math.min(120, view.width / 2 - site.x));
    const dy = Math.max(-120, Math.min(120, view.height / 2 - site.y));
    if (Math.abs(dx) > Math.abs(dy)) await swipeAcross(page, view.height / 2, view.width / 2 - dx / 2, view.width / 2 + dx / 2);
    else await drag(page, view.width / 2, view.height / 2 - dy / 2, view.height / 2 + dy / 2);
    await page.waitForTimeout(300);
  }
  throw new Error(`no finger can reach the ${kind}`);
}

/** Audits the open dialog, buys its first tier and closes it, all by touch. */
async function auditBuyAndClose(page: Page, screen: string, track: string, audits: ScreenAudit[]): Promise<void> {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(400);
  audits.push(await auditScreen(page, screen, DIALOG));
  const card = dialog.getByTestId(`region-upgrade-${track}`);
  // The tap that opened the dialog must not have bought anything through it.
  await expect(card).toContainText("Level 0");
  await card.getByRole("button", { name: /^buy /i }).tap();
  await expect(card).toContainText("Level 1");
  await dialog.getByRole("button", { name: /close/i }).tap();
  await expect(dialog).toBeHidden();
}

function report(audits: ScreenAudit[]): void {
  const lines = audits.flatMap((a) => a.problems.map((p) => `${a.screen}: ${p}`));
  expect(lines, lines.join("\n")).toEqual([]);
}

for (const phone of PHONES) {
  test.describe(`region utilities ${phone.name}`, () => {
    test.use({ viewport: { width: phone.width, height: phone.height }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });

    test("3D: tapping the exchange and the power station opens their upgrades", async ({ page, baseURL }) => {
      test.setTimeout(240_000);
      await page.goto(baseURL!);
      await skipWithoutWebGL(page);
      test.skip(!hasTouchDrag(page), "panning to a building needs raw touch drags");
      await installSave(page.context(), state);
      await page.context().addInitScript(() => window.localStorage.setItem("datacenter-tycoon:tutorial-v1", "seen"));
      await openSavedGame(page, { baseUrl: baseURL!, query: { quality: "low" }, hash: "#/world" });
      await goToRoute(page, `#/region/${regionId}`, "district");
      const audits: ScreenAudit[] = [];
      await tapSite(page, "network_switch");
      await auditBuyAndClose(page, "3D network upgrades", "carrierPeering", audits);
      await tapSite(page, "power_station");
      await auditBuyAndClose(page, "3D power upgrades", "gridCapacity", audits);
      report(audits);
    });

    test("2D: tapping the exchange and the power station opens their upgrades", async ({ page }) => {
      test.setTimeout(240_000);
      await installSave(page.context(), state);
      await page.context().addInitScript(() => window.localStorage.setItem("datacenter-tycoon:tutorial-v1", "seen"));
      await page.goto(BASE_2D);
      const name = page.getByRole("textbox").first();
      if (await name.isVisible().catch(() => false)) await name.fill("Tester");
      await page.getByRole("button", { name: /load game/i }).first().click();
      await page.getByRole("button", { name: /load game/i }).first().waitFor({ state: "detached" });
      await page.evaluate(() => { window.location.hash = "#/map"; });
      await page.getByRole("button", { name: `Select region marker ${region.code}` }).tap();
      const audits: ScreenAudit[] = [];
      await page.getByRole("button", { name: /network switch.*open network upgrades/i }).tap();
      await auditBuyAndClose(page, "2D network upgrades", "carrierPeering", audits);
      await page.getByRole("button", { name: /power station.*open power upgrades/i }).tap();
      await auditBuyAndClose(page, "2D power upgrades", "gridCapacity", audits);
      report(audits);
    });

    for (const [client, url] of [["2D", BASE_2D], ["3D", undefined]] as const) {
      test(`${client}: a save from another version is explained, not loaded`, async ({ page, baseURL }) => {
        const seed = seedSave(state);
        const outdated = { ...(JSON.parse(seed.gameJson) as object), saveVersion: 15 };
        await page.context().addInitScript((s) => {
          window.localStorage.setItem(s.gameKey, s.gameJson);
          window.localStorage.setItem(s.indexKey, s.indexJson);
        }, { ...seed, gameJson: JSON.stringify(outdated) });
        await page.goto(url ?? baseURL!);
        await expect(page.getByText(/can no longer be loaded/)).toBeVisible();
        await expect(page.getByRole("button", { name: /load game/i })).toBeDisabled();
        report([await auditScreen(page, `${client} start screen, old save`, null)]);
      });
    }
  });
}
