import { expect, test, type Page } from "@playwright/test";
import { goToRoute, installSave, openSavedGame } from "./support/browser";
import { barStatus, emptyHallSlots, ghostShown, hallRackAt, hallRacks, paletteIcon } from "./support/build";
import { SHOWCASE_HALL_ID, SHOWCASE_LIQUID_HALL_ID, buildShowcase } from "./support/showcase";

/**
 * The hall's build bar with a mouse: hovering an icon shows its specs, the armed rack follows the pointer as a ghost,
 * clicks keep placing it, a right drag pans without stopping and a right click stops.
 */
const state = buildShowcase();
const regionId = String(state.map.regions[0]!.id);

test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });

test("desktop hall: tooltip, ghost, place, right-click cancels", async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  await installSave(page.context(), state);
  await openSavedGame(page, { baseUrl: baseURL!, query: { quality: "low" }, hash: "#/world" });
  await goToRoute(page, "#/world", "world");
  await goToRoute(page, `#/region/${regionId}`, "district");
  await goToRoute(page, `#/dc/${SHOWCASE_HALL_ID}`, "hall");

  const icon = paletteIcon(page, "C1");
  await icon.hover();
  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText("kW");
  await expect(tooltip).toContainText("$50,000");
  await expect(tooltip).toContainText("Click to build");

  await icon.click();
  await expect(icon).toHaveAttribute("aria-pressed", "true");
  const before = (await hallRacks(page)).length;
  const [first, second] = await emptyHallSlots(page, 2);

  await page.mouse.move(first!.x, first!.y);
  await expect.poll(() => ghostShown(page)).toBe(true);
  await expect(tooltip).toHaveCount(0);

  await page.mouse.click(first!.x, first!.y);
  await expect.poll(() => hallRackAt(page, first!)).toBe("C1");
  await page.mouse.move(second!.x, second!.y);
  await expect.poll(() => ghostShown(page)).toBe(true);
  await page.mouse.click(second!.x, second!.y);
  await expect.poll(() => hallRackAt(page, second!)).toBe("C1");
  expect((await hallRacks(page)).length).toBe(before + 2);
  await expect(icon).toHaveAttribute("aria-pressed", "true");

  // Right-drag is a camera pan: still building afterwards.
  await page.mouse.move(640, 300);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(760, 340, { steps: 6 });
  await page.mouse.up({ button: "right" });
  await expect(icon).toHaveAttribute("aria-pressed", "true");

  const [next] = await emptyHallSlots(page, 1);
  await page.mouse.move(next!.x, next!.y);
  await expect.poll(() => ghostShown(page)).toBe(true);
  await page.mouse.click(next!.x, next!.y, { button: "right" });
  await expect(icon).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => ghostShown(page)).toBe(false);
  await expect(barStatus(page)).toContainText("Pick a rack, then click slots");

  // Nothing armed: a click says so instead of placing.
  await page.mouse.click(next!.x, next!.y);
  await expect(barStatus(page)).toContainText("Pick a rack from the build bar first");
  expect((await hallRacks(page)).length).toBe(before + 2);
});

/** The 2D client (its own preview server, `playwright.config.ts`), on the 25-column hyperscale floor. */
async function openWideFloor(page: Page): Promise<void> {
  await installSave(page.context(), state);
  await page.context().addInitScript(() => window.localStorage.setItem("datacenter-tycoon:tutorial-v1", "seen"));
  await page.goto(`http://127.0.0.1:${process.env.WEB3D_PREVIEW_PORT_2D ?? 4175}/`);
  await page.getByRole("button", { name: /load game/i }).first().click();
  await page.getByRole("button", { name: /load game/i }).first().waitFor({ state: "detached" });
  await page.evaluate((id) => { window.location.hash = `#/dc/${id}/floor`; }, SHOWCASE_LIQUID_HALL_ID);
  await page.waitForSelector('[data-testid="floor-view"] [data-slot-row]');
}

test.describe("2D floor on a laptop-sized window", () => {
  // A 1366×768 laptop leaves a browser about this much page.
  test.use({ viewport: { width: 1366, height: 650 } });

  test("the wide hall's horizontal scrollbar is on screen above the build bar", async ({ page }) => {
    await openWideFloor(page);
    const measure = () =>
      page.evaluate(() => {
        const grid = document.querySelector('[data-testid="floor-view"]')!.firstElementChild!.firstElementChild as HTMLElement;
        const bar = document.querySelector('[data-testid="rack-palette"]')!.getBoundingClientRect();
        const box = grid.getBoundingClientRect();
        return { top: box.top, bottom: box.bottom, barTop: bar.top, barBottom: bar.bottom, overflowX: grid.scrollWidth - grid.clientWidth };
      });
    const layout = await measure();
    expect(layout.overflowX, "25 columns overflow sideways").toBeGreaterThan(0);
    // The scrollbar is at the bottom edge of the scroll box: that edge must be visible, not under or behind the bar.
    expect(layout.bottom).toBeLessThanOrEqual(layout.barTop + 1);
    expect(layout.bottom - layout.top, "room for at least two rows").toBeGreaterThan(180);
    expect(layout.barBottom).toBeLessThanOrEqual(650);
  });

  test("a held Enter places one rack", async ({ page }) => {
    await openWideFloor(page);
    const racks = page.getByRole("button", { name: /^Decommission .* Rack$/ });
    await paletteIcon(page, "C0").click();
    const slot = page.locator('[data-testid="floor-view"] button[aria-label^="Empty slot"]').first();
    await slot.focus();
    const before = await racks.count();
    // Playwright marks a `down` on an already pressed key as a repeat, which is what holding the key sends.
    for (let i = 0; i < 5; i += 1) await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(racks).toHaveCount(before + 1);
    await page.keyboard.press("Enter");
    await expect(racks).toHaveCount(before + 2);
  });
});
