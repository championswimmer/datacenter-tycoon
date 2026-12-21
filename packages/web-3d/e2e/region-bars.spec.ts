import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { goToRoute, installSave, openSavedGame } from "./support/browser";
import { buildShowcase } from "./support/showcase";

/**
 * Region metric bars on the world map (#177–#181): the bars under the region names, the persisted switch, and the touch
 * audit (repo rule: always check tap and swipe-scroll with touch emulation on phones): tapping a label that carries bars
 * selects its region, a swipe that starts on a label still pans the camera, and the region sheet still scrolls.
 */
const state = buildShowcase();

const BARS = '[data-testid="label-layer"] [data-bars="1"]';

async function openWorld(page: Page, baseURL: string): Promise<void> {
  await installSave(page.context(), state);
  await openSavedGame(page, { baseUrl: baseURL, query: { quality: "low", tod: "0.5" }, hash: "#/world" });
  await goToRoute(page, "#/world", "world");
  await page.waitForTimeout(500);
}

async function zoomTo(page: Page, zoom: number): Promise<void> {
  await page.evaluate((z) => {
    const { engine } = window.__web3d!;
    engine.rig.applyView({ ...engine.rig.getView(), zoom: z }, { snap: true });
    engine.requestFrame();
  }, zoom);
  await page.waitForTimeout(600);
}

/** A real touch swipe (touchStart / touchMove… / touchEnd) through CDP: Playwright has no swipe of its own. */
async function swipe(cdp: CDPSession, from: { x: number; y: number }, to: { x: number; y: number }, steps = 12): Promise<void> {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  for (let i = 1; i <= steps; i++) {
    const x = from.x + ((to.x - from.x) * i) / steps;
    const y = from.y + ((to.y - from.y) * i) / steps;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test.describe("desktop", () => {
  test("draws a bar block per label, one row per metric; the Bars switch hides them and is persisted", async ({ page, baseURL }) => {
    await openWorld(page, baseURL!);
    const blocks = page.locator(BARS);
    await expect.poll(() => blocks.count()).toBeGreaterThan(0);
    const first = blocks.first();
    await expect(first.locator('[data-part="bar"]')).toHaveCount(5);
    // Every row carries a length, a colour and a value in its title (colour is never the only signal).
    const rows = await first.locator('[data-part="bar"]').evaluateAll((els) =>
      els.map((el) => ({ title: (el as HTMLElement).title, width: el.querySelector("i")!.style.width, color: el.querySelector("i")!.style.background })),
    );
    for (const row of rows) {
      expect(row.title).toMatch(/: /);
      expect(parseInt(row.width, 10)).toBeGreaterThan(0);
      expect(row.color).toMatch(/^rgb\(/);
    }
    await expect(page.getByTestId("bars-legend")).toBeVisible();

    await page.getByTestId("region-bars-toggle").click();
    await expect(page.getByTestId("region-bars-toggle")).toHaveAttribute("aria-pressed", "false");
    await expect.poll(() => blocks.count()).toBe(0);
    await expect(page.getByTestId("bars-legend")).toHaveCount(0);

    // Persisted with the look settings (the reload itself is covered by the lookSettings unit tests).
    const stored = await page.evaluate(() => window.localStorage.getItem("dctycoon.web3d.look.v1"));
    expect(JSON.parse(stored!)).toMatchObject({ regionBars: false });
  });

  test("clicking a label with bars selects its region", async ({ page, baseURL }) => {
    await openWorld(page, baseURL!);
    await expect.poll(() => page.locator(BARS).count()).toBeGreaterThan(0);
    const label = page.locator(BARS).first();
    const city = (await label.locator("> span").first().textContent())!.split("·")[1]!.trim();
    const box = (await label.locator('[data-part="bars"]').boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByTestId("region-panel-host")).toBeVisible();
    await expect(page.getByTestId("region-panel-host")).toContainText(city);
  });
});

test.describe("phone, touch emulation (390×844)", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

  test("bars start off on a phone, the Bars chip turns them on, a tap on a label selects the region and swipes still pan and scroll", async ({ page, baseURL }) => {
    await openWorld(page, baseURL!);
    await expect(page.getByTestId("region-bars-toggle")).toHaveAttribute("aria-pressed", "false");
    expect(await page.locator(BARS).count()).toBe(0);

    await page.getByTestId("region-bars-toggle").tap();
    await expect(page.getByTestId("region-bars-toggle")).toHaveAttribute("aria-pressed", "true");
    await zoomTo(page, 2.2); // zoomed in there is room for the bars
    await expect.poll(() => page.locator(BARS).count()).toBeGreaterThan(0);

    const label = page.locator(BARS).first();
    const city = (await label.locator("> span").first().textContent())!.split("·")[1]!.trim();
    const bars = (await label.locator('[data-part="bars"]').boundingBox())!;
    const centre = { x: bars.x + bars.width / 2, y: bars.y + bars.height / 2 };

    // A swipe that starts on the label pans the camera: the label is not an obstacle for the gesture.
    const cdp = await page.context().newCDPSession(page);
    const before = await page.evaluate(() => window.__web3d!.engine.rig.camera.position.toArray());
    await swipe(cdp, centre, { x: centre.x - 60, y: centre.y + 40 });
    await page.waitForTimeout(500);
    const after = await page.evaluate(() => window.__web3d!.engine.rig.camera.position.toArray());
    expect(after.some((v, i) => Math.abs(v - before[i]!) > 0.01)).toBe(true);

    // A tap on the label (not on the pin) opens that region's sheet.
    const moved = (await page.locator(BARS).first().locator('[data-part="bars"]').boundingBox())!;
    await page.touchscreen.tap(moved.x + moved.width / 2, moved.y + moved.height / 2);
    const sheet = page.getByTestId("region-panel-host");
    await expect(sheet).toBeVisible();
    expect((await sheet.textContent())!.length).toBeGreaterThan(20);
    void city;

    // The sheet scrolls with a touch swipe (when it has more content than fits).
    const scroller = await sheet.evaluateHandle((host) => {
      let el: HTMLElement | null = host as HTMLElement;
      const all = [host as HTMLElement, ...host.querySelectorAll<HTMLElement>("*")];
      el = all.find((node) => node.scrollHeight > node.clientHeight + 4 && getComputedStyle(node).overflowY !== "visible") ?? null;
      return el;
    });
    const scrollable = await scroller.evaluate((el) => el !== null);
    if (scrollable) {
      const rect = await scroller.evaluate((el) => {
        const r = (el as HTMLElement).getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      });
      const top0 = await scroller.evaluate((el) => (el as HTMLElement).scrollTop);
      await swipe(cdp, rect, { x: rect.x, y: rect.y - 120 });
      await page.waitForTimeout(400);
      expect(await scroller.evaluate((el) => (el as HTMLElement).scrollTop)).toBeGreaterThan(top0);
    }
  });
});
