import { expect, test } from "@playwright/test";
import { goToRoute, installSave, openSavedGame } from "../support/browser";
import { SHOWCASE_HALL_ID, SHOWCASE_LIQUID_HALL_ID, buildShowcase } from "../support/showcase";

/**
 * One screenshot per scene and per hall overlay, from the same fixed game (seed 4242, paused clock), the default camera
 * of each scene, `?quality=medium` and `?tod=0.5` (noon, sun pinned). Add a scene by adding a row to SCENES.
 * The world shot uses the scene's default camera: when the world camera framing changes on purpose, regenerate it
 * (`npm run test:visual:docker -- --update-snapshots -g world`).
 */
const state = buildShowcase();
const regionId = String(state.map.regions[0]!.id);

type Overlay = "none" | "power" | "thermal" | "network" | "health";
interface SceneShot {
  name: string;
  scene: "world" | "district" | "hall";
  hash: string;
  overlay?: Overlay;
}

const SCENES: SceneShot[] = [
  { name: "world", scene: "world", hash: "#/world" },
  { name: "district", scene: "district", hash: `#/region/${regionId}` },
  { name: "hall", scene: "hall", hash: `#/dc/${SHOWCASE_HALL_ID}` },
  { name: "hall-liquid", scene: "hall", hash: `#/dc/${SHOWCASE_LIQUID_HALL_ID}` },
  ...(["power", "thermal", "network", "health"] as const).map((overlay) => ({
    name: `hall-overlay-${overlay}`,
    scene: "hall" as const,
    hash: `#/dc/${SHOWCASE_HALL_ID}`,
    overlay,
  })),
];

const OVERLAY_LABEL: Record<Overlay, string> = { none: "Normal", power: "Power", thermal: "Thermal", network: "Network", health: "Health" };

for (const shot of SCENES) {
  test(`${shot.name}`, async ({ page, baseURL }) => {
    await installSave(page.context(), state);
    await openSavedGame(page, { baseUrl: baseURL!, query: { quality: "medium", tod: "0.5" }, hash: "#/world" });
    await goToRoute(page, "#/world", "world");
    if (shot.scene !== "world") {
      // Players reach a hall through its district; a bare world → hall hash jump right after loading is reverted by the HUD's
      // hash bridge (see AGENTS.md "Known quirks"), so the specs walk the same way.
      if (shot.scene === "hall") await goToRoute(page, `#/region/${regionId}`, "district");
      await goToRoute(page, shot.hash, shot.scene);
    }
    if (shot.overlay) {
      await page.getByRole("button", { name: OVERLAY_LABEL[shot.overlay], exact: true }).click();
      await page.waitForTimeout(300);
    }
    // Labels are DOM elements projected after each frame; let them settle.
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot(`${shot.name}.png`);
  });
}
