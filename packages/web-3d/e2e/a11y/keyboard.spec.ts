import { expect, test, type Locator, type Page } from "@playwright/test";
import { skipWithoutWebGL } from "../support/browser";

/**
 * Keyboard-only play (#160): a new game through the whole build loop — start screen, world → district → build a datacenter →
 * hall → place racks → inspect a rack → accept a contract — without ever using the pointer. Anything not reachable with
 * Tab / arrows / Enter / Escape fails this test. (`page.mouse` is never touched; `focus()` + a key press is how a keyboard
 * user "arrives" at a control, and the assertion on `document.activeElement` proves the control is focusable.)
 */
test.use({ reducedMotion: "reduce" });

async function focusIs(page: Page, target: Locator): Promise<void> {
  await target.focus();
  const focused = await target.evaluate((el) => el === document.activeElement);
  const info = focused ? "" : await page.evaluate(() => `${document.activeElement?.tagName} ${(document.activeElement as HTMLElement)?.innerText?.slice(0, 60)}`);
  expect(focused, `control is keyboard-focusable (focus is on: ${info})`).toBe(true);
}

async function press(page: Page, target: Locator, key = "Enter"): Promise<void> {
  await focusIs(page, target);
  await page.keyboard.press(key);
}

async function tabTo(page: Page, matches: (text: string) => boolean, max = 40): Promise<void> {
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press("Tab");
    const text = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.innerText ?? "");
    if (matches(text.trim())) return;
  }
  throw new Error("Tab never reached the expected control");
}

async function activeScene(page: Page): Promise<string | null> {
  return page.evaluate(() => window.__web3d?.engine.controller.activeId ?? null);
}

async function listItems(page: Page): Promise<string[]> {
  return page.getByRole("option").allInnerTexts();
}

test("full build loop with the keyboard only", async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  await skipWithoutWebGL(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(`${baseURL}?debug=1&quality=low`);
  // Start screen: type a name, Tab to Play, Enter.
  await page.getByRole("textbox").first().focus();
  await page.keyboard.type("Keys");
  await tabTo(page, (text) => /^play$/i.test(text));
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => Boolean(window.__web3d?.engine.controller.activeId), null, { timeout: 60_000 });

  // The tutorial opens for a fresh game: Escape closes it (modal dialogs are Escape-dismissable).
  const tutorial = page.getByRole("dialog");
  if (await tutorial.count()) {
    await page.keyboard.press("Escape");
    if (await tutorial.count()) {
      await tabTo(page, (text) => /skip|close|finish/i.test(text));
      await page.keyboard.press("Enter");
    }
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }

  // World: open the selection list with L, choose the first region.
  await page.keyboard.press("l");
  const list = page.getByRole("listbox");
  await expect(list).toBeFocused();
  expect(await listItems(page)).not.toHaveLength(0);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__web3d?.engine.controller.activeId === "district", null, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Datacenters" })).toBeVisible();

  // District with no datacenters yet: the build lot, then the utility buildings.
  await expect(list).toBeFocused();
  const district = await listItems(page);
  expect(district[0]).toBe("Build a datacenter here");
  expect(district.slice(1).join(" ")).toMatch(/power upgrades[^]*network upgrades|network upgrades[^]*power upgrades/);

  // The last entry is a utility: Enter opens its upgrades, Escape closes only the dialog (not the district) and focus returns.
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  const upgrades = page.getByRole("dialog", { name: /upgrades/i });
  await expect(upgrades).toBeVisible();
  await expect(upgrades.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(upgrades).toBeHidden();
  await expect(list).toBeFocused();
  expect(await page.evaluate(() => window.__web3d?.engine.controller.activeId)).toBe("district");

  // Back to the build lot → the shared build dialog, driven by keys.
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  const buildDialog = page.getByRole("dialog");
  await expect(buildDialog).toBeVisible();
  await expect(buildDialog.locator(":focus")).toHaveCount(1); // the dialog moved focus inside (next frame)
  const build = buildDialog.getByRole("button", { name: /^BUILD —/ }).first();
  await press(page, build);
  // Building navigates to the new datacenter's hall.
  await page.waitForFunction(() => window.__web3d?.engine.controller.activeId === "hall", null, { timeout: 60_000 });
  await expect(page.getByRole("heading", { name: "Racks and slots" })).toBeVisible();
  await page.waitForFunction(() => Boolean((window.__web3d?.engine.controller.activeModule as unknown as { getDatacenter?: () => unknown })?.getDatacenter?.()), null, { timeout: 30_000 });

  // Hall: Tab from the list to the build bar, pick a rack there, then place with Enter from the list.
  await focusIs(page, list);
  const onBar = () => page.evaluate(() => document.activeElement?.getAttribute("data-spec-id") ?? null);
  for (let i = 0; i < 20 && (await onBar()) === null; i += 1) await page.keyboard.press("Tab");
  expect(await onBar(), "Tab reaches the build bar").toBe("C0");
  const barText = page.locator('[data-testid="rack-palette"]').getByRole("status");
  // Cycle through the kinds so the fleet has a mix (contracts ask for different capacities).
  // Seven, so one of the garage's eight slots stays free and building is still on when the loop ends.
  const wanted = ["C0", "M0", "S0", "C1", "M1", "S1", "C0"];
  const BAR_ORDER = ["C0", "C1", "C2", "C3", "M0", "M1", "M2", "M3", "S0", "S1", "S2", "S3", "G0", "G1", "G2", "G3"];
  let placed = 0;
  for (const [i, specId] of wanted.entries()) {
    // B jumps to the bar (to the armed icon); arrows walk it; Enter arms. An already armed type is left alone.
    if (i > 0) await page.keyboard.press("b");
    await page.keyboard.press("Home");
    for (let step = 0; step < BAR_ORDER.indexOf(specId); step += 1) await page.keyboard.press("ArrowRight");
    expect(await onBar()).toBe(specId);
    const icon = page.locator(`[data-spec-id="${specId}"]`);
    if ((await icon.getAttribute("aria-disabled")) === "true") break; // power, cooling or a full hall
    if ((await icon.getAttribute("aria-pressed")) !== "true") await page.keyboard.press("Enter");
    await expect(icon).toHaveAttribute("aria-pressed", "true");
    await expect(barText).toContainText(`Placing ${specId}`);

    await page.keyboard.press("l"); // back to the (still open) list
    await expect(list).toBeFocused();
    await page.keyboard.press("Home");
    for (let step = 0; step < i; step += 1) await page.keyboard.press("ArrowRight");
    const label = await page.locator('[role="option"][data-active="true"]').innerText();
    if (!/empty/.test(label)) break; // a garage has 8 slots
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("selection-status")).toHaveText(new RegExp(`^Placed ${specId} at Row [A-Z], slot \\d+\\.$`));
    await expect(list).toBeFocused();
    placed += 1;
  }
  expect(placed).toBeGreaterThanOrEqual(2);
  const items = await listItems(page);
  expect(items.slice(0, placed).every((text) => !/empty/.test(text))).toBe(true);
  // Escape stops building; Enter on an empty slot then places nothing and says why.
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="rack-palette"] [aria-pressed="true"]')).toHaveCount(0);
  await expect(list).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(barText).toContainText("Pick a rack from the build bar first");
  expect((await listItems(page)).filter((text) => !/empty/.test(text))).toHaveLength(placed);
  // Arm again (B, Enter) and fill the last slot: building stops by itself, and the rack is still announced.
  await page.keyboard.press("b");
  const last = await onBar();
  await page.keyboard.press("Enter");
  await page.keyboard.press("l");
  await expect(list).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.locator('[role="option"][data-active="true"]')).toContainText("empty");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("selection-status")).toHaveText(new RegExp(`^Placed ${last} at Row [A-Z], slot \\d+\\.$`));
  await expect(barText).toContainText(`Stopped placing ${last}`);

  // Inspect the second rack.
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("rack-inspector")).toBeVisible();
  await expect(page.getByRole("option", { selected: true })).toContainText("Row A, slot 2");
  expect(await page.getByTestId("selection-status").innerText()).toMatch(/Selected Row A, slot 2/);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("rack-inspector")).toHaveCount(0);

  // Contracts: open the panel from the HUD menu and accept an offer that fits.
  await press(page, page.getByTestId("hud-open-contracts"));
  await expect(page.getByTestId("hud-panel-contracts")).toBeVisible();
  await expect(page.getByTestId("hud-panel-contracts").locator(":focus")).toHaveCount(1);
  const fits = page.getByRole("button", { name: "FITS NOW" }).and(page.locator(":not([disabled])"));
  if (await fits.count()) await press(page, fits.first());
  const accept = page.getByRole("button", { name: "ACCEPT CONTRACT" }).and(page.locator(":not([disabled])")).first();
  const canAccept = (await accept.count()) > 0;
  test.info().annotations.push({ type: "contract", description: canAccept ? "accepted with the keyboard" : "no offer fits the new racks yet" });
  if (canAccept) {
    await press(page, accept);
    // The assignment step offers the datacenter to serve it from.
    const assign = page.getByText("click to accept").first();
    const assignButton = assign.locator("xpath=ancestor-or-self::button[1]");
    await press(page, assignButton);
    await expect(page.getByTestId("hud-panel-contracts")).toContainText(/ACTIVE\s*1/);
  }
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("hud-panel-contracts")).toHaveCount(0);

  expect(errors).toEqual([]);
  expect(await activeScene(page)).toBe("hall");
});
