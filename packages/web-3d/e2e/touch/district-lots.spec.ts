import { expect, test, type Page } from "@playwright/test";
import { buildDatacenter } from "../../src/testing/gameStates";
import { goToRoute, installSave, openSavedGame, skipWithoutWebGL } from "../support/browser";
import { buildShowcase } from "../support/showcase";
import { PHONES, drag, hasTouchDrag } from "../support/touch";

/**
 * District lot labels and lot tap targets (phones, real touch input). The whole lot grid is ~1.1 km wide, so a lot is only ~35 px on a
 * phone when everything is in view:
 *  - the default view opens on a zoom where a lot is ≥ 44 px (and a tap anywhere on a lot, a campus's meadow included, selects it);
 *  - labels never overlap, at the default view and with the whole grid in view (the old view showed "Hyperscale Campus" under "Warehouse Datacenter");
 *  - every campus is still named in the Selection list when its label gave way, and a swipe over the grid still pans.
 * Desktop keeps the exact picking and the full names.
 */
const showcase = buildShowcase();
const regionId = String(showcase.map.regions[0]!.id);
/** The showcase plus six more garages, so the whole-grid view is crowded (nine campuses on a 40-lot grid). */
let crowded = showcase;
for (let i = 0; i < 6; i += 1) crowded = buildDatacenter(crowded, `dc-extra-${i}`, "garage", regionId as never);

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Page-side helpers as source (the specs' transformer would otherwise inject helpers the browser lacks). */
const LOTS = `(function () {
  var e = window.__web3d.engine, m = e.controller.activeModule, layout = m.getLayout();
  var cam = e.rig.camera; cam.updateMatrixWorld();
  var canvas = document.querySelector('[data-testid="scene-canvas"] canvas').getBoundingClientRect();
  function px(x, z) { var v = new cam.position.constructor(x, 0, z).project(cam); return { x: canvas.left + (v.x * 0.5 + 0.5) * canvas.width, y: canvas.top + (-v.y * 0.5 + 0.5) * canvas.height }; }
  function box(rect) {
    var c = [px(rect.minX, rect.minZ), px(rect.maxX, rect.minZ), px(rect.maxX, rect.maxZ), px(rect.minX, rect.maxZ)];
    var xs = c.map(function (p) { return p.x; }), ys = c.map(function (p) { return p.y; });
    return { left: Math.min.apply(null, xs), right: Math.max.apply(null, xs), top: Math.min.apply(null, ys), bottom: Math.max.apply(null, ys) };
  }
  function item(kind, id, rect, at) { var b = box(rect); return { kind: kind, id: id, box: b, at: at || px((rect.minX + rect.maxX) / 2, (rect.minZ + rect.maxZ) / 2) }; }
  return []
    .concat(layout.lots.map(function (l) { return item("datacenter", l.datacenterId, l.rect, null); }))
    .concat(layout.freeLots.map(function (l) { return item("free", l.lotId, l.rect, null); }))
    .concat(layout.infrastructure.map(function (s) { return item("infra", s.lotId, s.rect, null); }));
})()`;

interface LotScreen {
  kind: "datacenter" | "free" | "infra";
  id: string;
  box: Box;
  at: { x: number; y: number };
}

const lotsOnScreen = (page: Page): Promise<LotScreen[]> => page.evaluate(LOTS) as Promise<LotScreen[]>;

/** Visible in-world labels: text and box. */
async function visibleLabels(page: Page): Promise<{ text: string; box: Box }[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-testid="label-layer"] > div'))
      .filter((el) => el.style.display !== "none")
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { text: el.textContent ?? "", box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } };
      }),
  );
}

function overlapping(labels: { text: string; box: Box }[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < labels.length; i += 1) {
    for (let j = i + 1; j < labels.length; j += 1) {
      const a = labels[i]!.box;
      const b = labels[j]!.box;
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) out.push(`"${labels[i]!.text}" overlaps "${labels[j]!.text}"`);
    }
  }
  return out;
}

/** `zoomedIn`: wait for the engine to apply the phone framing (it runs on a frame after the scene is settled; software GL is slow). */
async function openDistrict(page: Page, baseURL: string, state: typeof showcase, zoomedIn = true): Promise<void> {
  await installSave(page.context(), state);
  await openSavedGame(page, { baseUrl: baseURL, query: { quality: "low", tod: "0.5" }, hash: "#/world" });
  await goToRoute(page, "#/world", "world");
  await goToRoute(page, `#/region/${regionId}`, "district");
  if (zoomedIn) await expect.poll(() => page.evaluate(() => window.__web3d!.engine.rig.getView().zoom), { timeout: 15_000 }).toBeGreaterThan(1.05);
  await page.waitForTimeout(900);
}

async function zoomTo(page: Page, zoom: number): Promise<void> {
  await page.evaluate((z) => {
    const { engine } = window.__web3d!;
    engine.rig.applyView({ ...engine.rig.getView(), zoom: z }, { snap: true });
    engine.requestFrame();
  }, zoom);
  await page.waitForTimeout(700);
}

/** A free spot of the canvas (not under a HUD control) for a lot at `at`. */
const onCanvas = (page: Page, at: { x: number; y: number }): Promise<boolean> =>
  page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName === "CANVAS", at);

const height = (b: Box): number => b.bottom - b.top;
const width = (b: Box): number => b.right - b.left;

for (const phone of PHONES) {
  test.describe(`district lots on a phone ${phone.name}`, () => {
    test.use({ viewport: { width: phone.width, height: phone.height }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });

    test("opens with every lot at least 44 px, labels apart, and the whole grid one zoom-out away", async ({ page, baseURL }) => {
      await skipWithoutWebGL(page);
      await openDistrict(page, baseURL!, showcase);
      const lots = await lotsOnScreen(page);
      expect(lots.length).toBeGreaterThan(30);
      for (const lot of lots) {
        expect(Math.min(width(lot.box), height(lot.box)), `${lot.kind} ${lot.id}`).toBeGreaterThanOrEqual(43.5);
      }
      const labels = await visibleLabels(page);
      expect(labels.length).toBeGreaterThan(0);
      expect(overlapping(labels)).toEqual([]);
      // Short names at this zoom (a lot is ~50 px wide; "Warehouse Datacenter" is ~150 px).
      expect(labels.every((l) => l.text.length <= 13)).toBe(true);

      await zoomTo(page, 0.01);
      const all = await lotsOnScreen(page);
      expect(Math.min(...all.map((l) => height(l.box)))).toBeLessThan(44);
      for (const lot of all) {
        expect(lot.box.left, "grid left edge").toBeGreaterThanOrEqual(-60);
        expect(lot.box.right, "grid right edge").toBeLessThanOrEqual(phone.width + 60);
      }
      expect(overlapping(await visibleLabels(page))).toEqual([]);
    });

    test("labels never overlap with nine campuses on the grid, at the default view and with the whole grid in view", async ({ page, baseURL }) => {
      await skipWithoutWebGL(page);
      await openDistrict(page, baseURL!, crowded);
      for (const zoom of [undefined, 0.01, 0.6]) {
        if (zoom !== undefined) await zoomTo(page, zoom);
        const labels = await visibleLabels(page);
        expect(labels.length, `zoom ${zoom}`).toBeGreaterThan(2);
        expect(overlapping(labels), `zoom ${zoom}`).toEqual([]);
      }
    });

    test("a label that gave way still has its campus named in the Selection list", async ({ page, baseURL }) => {
      await skipWithoutWebGL(page);
      await openDistrict(page, baseURL!, crowded);
      await zoomTo(page, 0.01);
      const shown = (await visibleLabels(page)).length;
      await page.getByRole("button", { name: /selection list/i }).tap();
      const options = page.getByRole("option");
      await expect.poll(() => options.count()).toBeGreaterThanOrEqual(9);
      const names = await options.allTextContents();
      for (const dc of crowded.datacenters) expect(names.some((n) => n.includes(dc.name)), dc.name).toBe(true);
      expect(shown).toBeLessThanOrEqual(crowded.datacenters.length);
    });

    test("a tap anywhere on a free lot builds on THAT lot, and a tap on a campus's meadow enters it", async ({ page, baseURL }) => {
      await skipWithoutWebGL(page);
      test.setTimeout(120_000);
      await openDistrict(page, baseURL!, showcase);
      const lots = await lotsOnScreen(page);
      // Free lots whose middle is on the canvas (not under the top bar or a panel), a few of them, not the default one only.
      const free: LotScreen[] = [];
      for (const lot of lots.filter((l) => l.kind === "free")) {
        if (free.length >= 4) break;
        if (lot.at.x > 20 && lot.at.x < phone.width - 20 && lot.at.y > 130 && lot.at.y < phone.height * 0.55 && (await onCanvas(page, lot.at))) free.push(lot);
      }
      expect(free.length).toBeGreaterThanOrEqual(3);
      for (const lot of free) {
        await page.touchscreen.tap(lot.at.x, lot.at.y);
        const dialog = page.getByRole("dialog");
        await expect(dialog, `lot ${lot.id}`).toBeVisible();
        await expect(page.locator("#new-dc-lot")).toHaveValue(lot.id);
        await dialog.getByRole("button", { name: /close modal/i }).tap();
        await expect(dialog).toHaveCount(0);
      }
      // The meadow of a campus's lot, away from its building: still that campus.
      const dc = lots.find((l) => l.kind === "datacenter" && l.at.y > 130 && l.at.y < phone.height * 0.55 && l.at.x > 20 && l.at.x < phone.width - 20)!;
      const rim = { x: dc.box.left + (dc.box.right - dc.box.left) * 0.5, y: dc.box.top + (dc.box.bottom - dc.box.top) * 0.18 };
      await page.touchscreen.tap(rim.x, rim.y);
      await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(new RegExp(`#/dc/${dc.id}`));
    });

    test("a swipe that starts on a lot pans the view instead of selecting it", async ({ page, baseURL }) => {
      test.skip(!hasTouchDrag(page), "needs a raw touch drag (CDP, Chromium only): Playwright's touchscreen can only tap on WebKit and Firefox");
      await skipWithoutWebGL(page);
      await openDistrict(page, baseURL!, showcase);
      const lots = await lotsOnScreen(page);
      const start = lots.find((l) => l.kind === "free" && l.at.y > 330 && l.at.y < 520 && l.at.x > 80 && l.at.x < phone.width - 80)!;
      const before = await page.evaluate(() => window.__web3d!.engine.rig.getState().target.join(","));
      await drag(page, start.at.x, start.at.y, start.at.y - 90);
      await page.waitForTimeout(500);
      const after = await page.evaluate(() => window.__web3d!.engine.rig.getState().target.join(","));
      expect(after).not.toBe(before);
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });

    test("a tap on an infrastructure lot names it", async ({ page, baseURL }) => {
      await skipWithoutWebGL(page);
      await openDistrict(page, baseURL!, showcase);
      await zoomTo(page, 0.01);
      const lots = await lotsOnScreen(page);
      const infra = lots.find((l) => l.kind === "infra" && l.at.y > 130 && l.at.y < phone.height * 0.6 && l.at.x > 20 && l.at.x < phone.width - 20)!;
      await page.touchscreen.tap(infra.at.x, infra.at.y);
      // Every infrastructure lot answers the tap: the utility buildings open their upgrades, the cooling plant is only named.
      const named = async (): Promise<boolean> => (await visibleLabels(page)).some((l) => /power station|network switch|substation|cooling plant/i.test(l.text));
      await expect.poll(async () => (await named()) || (await page.getByRole("dialog", { name: /upgrades/i }).count()) > 0).toBe(true);
    });
  });
}

test.describe("district lots on a desktop", () => {
  // A desktop layout, whatever the project's device (the WebKit projects default to a phone / tablet viewport).
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });
  test("keeps full names and exact picking", async ({ page, baseURL }) => {
    await skipWithoutWebGL(page);
    await openDistrict(page, baseURL!, showcase, false);
    await page.waitForTimeout(1200);
    const labels = await visibleLabels(page);
    expect(overlapping(labels)).toEqual([]);
    expect(labels.some((l) => l.text.length > 13)).toBe(true);
    const lots = await lotsOnScreen(page);
    expect(Math.min(...lots.map((l) => height(l.box)))).toBeGreaterThan(70);
    // The meadow of a campus's lot, away from the building, is not the campus on a desktop.
    const dc = lots.find((l) => l.kind === "datacenter")!;
    await page.mouse.click(dc.box.left + width(dc.box) * 0.5, dc.box.top + height(dc.box) * 0.12);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.location.hash)).not.toMatch(/#\/dc\//);
  });
});
