import { expect, test } from "@playwright/test";
import { goToRoute, installSave, openSavedGame } from "./support/browser";
import { SHOWCASE_HALL_ID, buildShowcase } from "./support/showcase";

/**
 * The region view and the datacenter hall are orthographic only, and zooming out past the hall's furthest zoom (a
 * deliberate, sustained overshoot) leaves for the datacenter's region. Behaviour of the threshold itself is unit-tested
 * (`src/engine/zoomOutExit.test.ts`); this checks the wiring in a real browser.
 */
const state = buildShowcase();
const regionId = String(state.map.regions[0]!.id);

async function openHall(page: import("@playwright/test").Page, baseURL: string) {
  await installSave(page.context(), state);
  await openSavedGame(page, { baseUrl: baseURL, query: { quality: "low" }, hash: "#/world" });
  await goToRoute(page, "#/world", "world");
  await goToRoute(page, `#/region/${regionId}`, "district");
  await goToRoute(page, `#/dc/${SHOWCASE_HALL_ID}`, "hall");
}

const projection = (page: import("@playwright/test").Page) =>
  page.evaluate(() => (window as unknown as { __web3d: { engine: { projection: string } } }).__web3d.engine.projection);

test("the hall and the region view are orthographic and have no projection control", async ({ page, baseURL }) => {
  await openHall(page, baseURL!);
  expect(await projection(page)).toBe("orthographic");
  await expect(page.getByRole("button", { name: /perspective|orthographic/i })).toHaveCount(0);
  await goToRoute(page, `#/region/${regionId}`, "district");
  expect(await projection(page)).toBe("orthographic");
  await expect(page.getByRole("button", { name: /perspective|orthographic/i })).toHaveCount(0);
});

test("zooming out past the hall's furthest zoom leaves for its region; a single tick does not", async ({ page, baseURL }) => {
  await openHall(page, baseURL!);
  const canvas = page.locator("canvas").first();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // Zoom to the limit through the rig (not the wheel: a fast burst of wheel events past the limit is itself the exit gesture,
  // and under software GL the burst outlasts the hold), then let the arrival lockout and any streak lapse.
  await page.evaluate(() => {
    const { engine } = window.__web3d!;
    engine.rig.zoomBy(1e-3);
    engine.requestFrame();
  });
  await page.waitForTimeout(2200);
  // One tick at the limit: no navigation.
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(800);
  expect(new URL(page.url()).hash).toBe(`#/dc/${SHOWCASE_HALL_ID}`);
  // A sustained push: navigates to the region.
  // The ticks come from a timer inside the page, not from one Playwright round trip each: on a slow runner (software GL,
  // one core) the round trips drift further apart than the detector's idle reset and the streak never builds up.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const target = document.querySelector("canvas")!;
        const start = location.hash;
        const rect = target.getBoundingClientRect();
        const began = performance.now();
        const timer = setInterval(() => {
          target.dispatchEvent(
            new WheelEvent("wheel", {
              deltaY: 100,
              clientX: rect.x + rect.width / 2,
              clientY: rect.y + rect.height / 2,
              bubbles: true,
              cancelable: true,
            }),
          );
          if (location.hash !== start || performance.now() - began > 8000) {
            clearInterval(timer);
            resolve();
          }
        }, 30);
      }),
  );
  await expect.poll(() => new URL(page.url()).hash, { timeout: 10_000 }).toBe(`#/region/${regionId}`);
  await waitForDistrict(page);
  // No bounce back into the hall.
  await page.waitForTimeout(2000);
  expect(new URL(page.url()).hash).toBe(`#/region/${regionId}`);
  // The region view lands on the lot of the datacenter that was just left, close enough to see it.
  const view = await districtView(page);
  expect(view.target[0]).toBeCloseTo(view.lots[SHOWCASE_HALL_ID]!.x, 1);
  expect(view.target[1]).toBeCloseTo(view.lots[SHOWCASE_HALL_ID]!.z, 1);
  expect(view.distance).toBeLessThan(view.maxDistance * 0.5);
  expect(view.lotOnScreen).toBe(true);
});

for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  // A phone would show lots of ~35 px with the whole grid in view, so it opens zoomed in until a lot is 44 px (`lotTapTargets`).
  const phone = size.width < 768;
  test(`the region view opens on ${phone ? "a tap-sized zoom (a lot is 44 px)" : "the whole lot grid"} at ${size.width}×${size.height}; a datacenter's lot only when you come from its hall`, async ({ page, baseURL }) => {
    await page.setViewportSize(size);
    await installSave(page.context(), state);
    await openSavedGame(page, { baseUrl: baseURL!, query: { quality: "low" }, hash: "#/world" });
    await goToRoute(page, "#/world", "world");
    await goToRoute(page, `#/region/${regionId}`, "district");
    // The phone framing is applied on a frame after the scene settles (software GL is slow): wait for it.
    if (phone) await expect.poll(async () => (await districtView(page)).distance < (await districtView(page)).maxDistance * 0.9, { timeout: 15_000 }).toBe(true);
    const view = await districtView(page);
    if (phone) {
      // Closer than the whole grid (one pinch-out away: maxDistance is still the whole grid), but not a datacenter-sized close-up.
      expect(view.distance).toBeLessThan(view.maxDistance * 0.9);
      expect(view.distance).toBeGreaterThan(view.maxDistance * 0.5);
    } else {
      expect(view.distance).toBeCloseTo(view.maxDistance, 3); // all of it: the furthest zoom-out is the default view
      expect(view.gridCornersOnScreen).toBe(true);
    }
    // Hall and back: the lot framing; the world and back: the whole grid again.
    await goToRoute(page, `#/dc/${SHOWCASE_HALL_ID}`, "hall");
    await goToRoute(page, `#/region/${regionId}`, "district");
    expect((await districtView(page)).distance).toBeLessThan(view.maxDistance * 0.5);
    await goToRoute(page, "#/world", "world");
    await goToRoute(page, `#/region/${regionId}`, "district");
    expect((await districtView(page)).distance).toBeCloseTo(view.distance, 3);
  });
}

interface DistrictView {
  target: [number, number];
  distance: number;
  maxDistance: number;
  lots: Record<string, { x: number; z: number }>;
  lotOnScreen: boolean;
  gridCornersOnScreen: boolean;
}

/** The district camera as the engine holds it, plus where the datacenters' lots and the lot grid project on screen. */
async function districtView(page: import("@playwright/test").Page): Promise<DistrictView> {
  await page.waitForTimeout(500);
  return page.evaluate(
    ({ hallId }) => {
      type Rect = { minX: number; maxX: number; minZ: number; maxZ: number };
      type Layout = { lotGrid: Rect; lotByDatacenter: Map<string, { rect: Rect }> };
      const { rig, controller } = window.__web3d!.engine;
      const layout = (controller.activeModule as unknown as { getLayout(): Layout }).getLayout();
      const state = rig.getState();
      const lots: DistrictView["lots"] = {};
      for (const [id, lot] of layout.lotByDatacenter) lots[id] = { x: (lot.rect.minX + lot.rect.maxX) / 2, z: (lot.rect.minZ + lot.rect.maxZ) / 2 };
      // Orthographic projection by hand (no three.js in the page): view matrix, then the frustum's x / y scale + offset.
      const view = rig.camera.matrixWorldInverse.elements;
      const proj = rig.camera.projectionMatrix.elements;
      const project = (x: number, y: number, z: number): { x: number; y: number } => {
        const cx = view[0]! * x + view[4]! * y + view[8]! * z + view[12]!;
        const cy = view[1]! * x + view[5]! * y + view[9]! * z + view[13]!;
        return { x: proj[0]! * cx + proj[12]!, y: proj[5]! * cy + proj[13]! };
      };
      const inside = (points: { x: number; y: number }[]) => points.every((q) => Math.abs(q.x) <= 1.001 && Math.abs(q.y) <= 1.001);
      const corners = (r: Rect) => [project(r.minX, 0, r.minZ), project(r.maxX, 0, r.minZ), project(r.minX, 0, r.maxZ), project(r.maxX, 0, r.maxZ)];
      const hall = layout.lotByDatacenter.get(hallId);
      return {
        target: state.target,
        distance: state.distance,
        maxDistance: rig.resolvedBounds.maxDistance,
        lots,
        lotOnScreen: hall ? inside(corners(hall.rect)) : false,
        gridCornersOnScreen: inside(corners(layout.lotGrid)),
      };
    },
    { hallId: SHOWCASE_HALL_ID },
  );
}

async function waitForDistrict(page: import("@playwright/test").Page) {
  await page.waitForFunction(
    () => (window as unknown as { __web3d?: { engine: { route: { scene: string } | null; isTransitioning: boolean } } }).__web3d?.engine.route?.scene === "district" && !(window as unknown as { __web3d: { engine: { isTransitioning: boolean } } }).__web3d.engine.isTransitioning,
    undefined,
    { timeout: 30_000 },
  );
}
