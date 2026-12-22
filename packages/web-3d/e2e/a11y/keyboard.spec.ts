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

  // District: the only item is the build lot → the shared build dialog, driven by keys.
  await expect(list).toBeFocused();
  expect(await listItems(page)).toEqual(["Build a datacenter here"]);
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

  // Hall: place racks into the first slots.
  await focusIs(page, list);
  const RACKS = 8;
  let placed = 0;
  for (let i = 0; i < RACKS; i += 1) {
    await page.keyboard.press("Home");
    for (let step = 0; step < i; step += 1) await page.keyboard.press("ArrowRight");
    const label = await page.locator('[role="option"][data-active="true"]').innerText();
    if (!/empty/.test(label)) break; // the hall is full (a garage has 8 slots, and power caps may stop us earlier)
    await page.keyboard.press("Enter");
    await expect(page.getByText("INSTALL RACK")).toBeVisible();
    // Dialogs move focus to their close button on the next frame (`useDialogFocus`); a keyboard user Tabs on from there.
    await expect(page.getByRole("dialog").getByRole("button", { name: "Close" })).toBeFocused();
    expect(await page.getByTestId("selection-status").innerText()).toMatch(/Choosing a rack for Row [A-Z], slot/);
    // Cycle through the installable cards so the fleet has a mix of kinds (contracts ask for different capacities).
    const cards = page.locator("button", { hasText: "Click to install" });
    const count = await cards.count();
    if (count === 0) {
      await page.keyboard.press("Escape"); // nothing more fits (power, cooling or cash): Escape closes the picker
      await expect(page.getByText("INSTALL RACK")).toHaveCount(0);
      break;
    }
    // Resolve the card once (its list re-renders as the ghost preview updates), then Tab-equivalent focus + Enter.
    const name = (await cards.nth(i % count).locator("xpath=.//*[contains(@class,'cardName')]").first().innerText()).trim();
    await press(page, page.locator("button", { hasText: "Click to install" }).filter({ hasText: name }).first());
    await expect(page.getByText("INSTALL RACK")).toHaveCount(0);
    placed += 1;
    // Focus came back to the list.
    await expect(list).toBeFocused();
  }
  expect(placed).toBeGreaterThanOrEqual(2);
  const items = await listItems(page);
  expect(items.slice(0, placed).every((text) => !/empty/.test(text))).toBe(true);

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
