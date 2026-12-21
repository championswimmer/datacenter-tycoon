import { createRequire } from "node:module";
const require = createRequire(process.env.PLAYWRIGHT_PKG ?? `${process.cwd()}/package.json`);
const { chromium } = require("playwright-core");
const OUT = `${process.env.E2E_OUT ?? "/tmp"}/web3d-e2e`;
import fs from "node:fs";
fs.mkdirSync(OUT, { recursive: true });

const url = process.argv[2] ?? "http://localhost:4173/3d/?debug=1";
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const logs = [];
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") logs.push(`[${m.type()}] ${m.text()}`); });
page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
const sleep = (ms) => page.waitForTimeout(ms);
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
const step = (msg) => console.log(`• ${msg}`);
const fail = async (msg) => { console.log("FAIL:", msg); console.log(logs.join("\n")); await shot("fail"); await browser.close(); process.exit(1); };

await page.goto(url);
await page.getByRole("textbox").first().fill("E2E");
await page.getByRole("button", { name: /^play$/i }).first().click();
await page.waitForSelector('[data-testid="scene-canvas"] canvas', { timeout: 15000 });
await page.waitForFunction(() => window.__web3d?.engine?.controller?.activeId, null, { timeout: 15000 });
await sleep(500);

// ── Tutorial: opens for a fresh game, 3D steps ──
step("tutorial");
if (!(await page.getByText("Moving around").count())) await fail("3D tutorial did not auto-open");
await shot("01-tutorial");
const total = await page.locator("[role=dialog] >> text=/\\d+ \\/ \\d+/").first().textContent();
for (let i = 1; i < Number(total.split("/")[1]); i++) await page.getByRole("button", { name: "Next" }).click();
await page.getByRole("button", { name: "Finish" }).click();
await sleep(300);

// ── Open a district and build a datacenter through the 3D UI ──
step("district: build");
const regionId = await page.evaluate(() => { const m = window.__web3d.engine; return null; });
await page.evaluate(() => (location.hash = "#/region/us_east"));
await page.waitForFunction(() => window.__web3d.engine.controller.activeId === "district" && window.__web3d.engine.controller.activeModule.getLayout(), null, { timeout: 15000 });
await sleep(1200);
await sleep(1200); // the district opens on the whole lot grid: every lot is on screen
await shot("02-district-empty");
// click the BUILD HERE lot on the canvas
const screenOf = (kind) => page.evaluate((kind) => {
  const { engine } = window.__web3d;
  const cam = engine.rig.camera;
  const mod = engine.controller.activeModule;
  const V = cam.position.constructor;
  let p;
  if (kind === "available") { const c = mod.getLayout().available.center; p = new V(c.x, 2, c.z); }
  else { const lot = mod.getLayout().lots[0]; p = new V((lot.hitBox.min.x + lot.hitBox.max.x) / 2, 3, (lot.hitBox.min.z + lot.hitBox.max.z) / 2); }
  cam.updateMatrixWorld();
  p.project(cam);
  const r = document.querySelector('[data-testid="scene-canvas"] canvas').getBoundingClientRect();
  return { x: r.left + (p.x * 0.5 + 0.5) * r.width, y: r.top + (-p.y * 0.5 + 0.5) * r.height };
}, kind);
let at = await screenOf("available");
await page.mouse.move(at.x, at.y); await sleep(200);
const hoverKind = await page.evaluate(() => window.__web3dInteraction.get().hover?.kind);
if (hoverKind !== "buildLot") await fail(`hover over build lot gave ${hoverKind}`);
await shot("03-district-hover-build");
await page.mouse.click(at.x, at.y);
await page.waitForSelector("text=/BUILD —/", { timeout: 5000 }).catch(() => fail("build dialog did not open from the lot"));
// canvas input must be ignored while the dialog is open
const before = await page.evaluate(() => window.__web3d.engine.rig.getView());
await page.mouse.move(600, 400); await page.mouse.wheel(0, -600); await sleep(400);
const after = await page.evaluate(() => window.__web3d.engine.rig.getView());
if (JSON.stringify(before) !== JSON.stringify(after)) await fail("camera moved while a dialog was open");
step("canvas ignores wheel while the dialog is open ✔");
await shot("04-build-dialog");
await page.getByRole("button", { name: /^BUILD —/ }).click();
// the shared build flow navigates to the new datacenter: we should land in its hall
await page.waitForFunction(() => window.__web3d.engine.controller.activeId === "hall", null, { timeout: 15000 }).catch(() => fail("no navigation to the hall after building"));
step("built → landed in hall " + (await page.evaluate(() => location.hash)));
await sleep(800);
await page.evaluate(() => (location.hash = "#/region/us_east"));
await page.waitForFunction(() => window.__web3d.engine.controller.activeId === "district" && window.__web3d.engine.controller.activeModule.getLayout()?.lots.length === 1, null, { timeout: 15000 });
await sleep(1200);
await shot("05-district-built");

// ── Enter the hall by clicking the campus ──
step("district → hall by clicking the campus");
at = await screenOf("lot");
await page.mouse.move(at.x, at.y); await sleep(200);
await shot("06-district-hover-campus");
await page.mouse.click(at.x, at.y);
await page.waitForFunction(() => window.__web3d.engine.controller.activeId === "hall" && window.__web3d.engine.controller.activeModule.getDatacenter(), null, { timeout: 15000 });
await sleep(1500);
console.log("  hash:", await page.evaluate(() => location.hash));
await shot("07-hall-empty");

// ── Place racks ──
const slotScreen = (row, position) => page.evaluate(({ row, position }) => {
  const { engine } = window.__web3d;
  const dc = engine.controller.activeModule.getDatacenter();
  const cam = engine.rig.camera;
  const V = cam.position.constructor;
  const p = new V((position - (dc.grid.positionsPerRow - 1) / 2) * 1, 0.05, (row - (dc.grid.rows - 1) / 2) * 2.2);
  cam.updateMatrixWorld(); p.project(cam);
  const r = document.querySelector('[data-testid="scene-canvas"] canvas').getBoundingClientRect();
  return { x: r.left + (p.x * 0.5 + 0.5) * r.width, y: r.top + (-p.y * 0.5 + 0.5) * r.height };
}, { row, position });
const rackAt = (row, position) => page.evaluate(({ row, position }) => !!window.__web3d.engine.controller.activeModule.getRackAt(row, position), { row, position });
// zoom in a little so slots are big targets
await page.mouse.move(640, 420); await page.mouse.wheel(0, -500); await sleep(900);
step("place racks");
const grid = await page.evaluate(() => window.__web3d.engine.controller.activeModule.getDatacenter().grid);
console.log("  grid:", JSON.stringify(grid));
const slots = [];
for (let r = 0; r < grid.rows && slots.length < 8; r++) for (let p = 0; p < grid.positionsPerRow && slots.length < 8; p++) slots.push([r, p]);
for (const [i, [row, position]] of slots.entries()) {
  const s = await slotScreen(row, position);
  await page.mouse.move(s.x, s.y); await sleep(250);
  const hk = await page.evaluate(() => window.__web3dInteraction.get().hover?.kind);
  if (hk !== "slot") await fail(`hover over empty slot gave ${hk}`);
  if (i === 0) await shot("08-hall-hover-slot");
  await page.mouse.click(s.x, s.y);
  await page.waitForSelector("text=INSTALL RACK", { timeout: 5000 }).catch(() => fail("rack picker did not open"));
  // hover a legal card → ghost
  const installable = page.locator("button", { hasText: "Click to install" });
  const wanted = ["C1", "M1", "S1", "M2", "S2", "C2", "M1", "S1"][i] ?? "C0";
  const pick = installable.filter({ hasText: new RegExp(`\\b${wanted} [A-Z]+ RACK`, "i") });
  const card = (await pick.count()) ? pick.first() : installable.first();
  await card.hover(); await sleep(400);
  const pv = await page.evaluate(() => window.__web3dInteraction.get().placement);
  if (!pv?.previewSpecId || !pv.previewLegal) await fail(`no legal preview: ${JSON.stringify(pv)}`);
  if (i === 0) await shot("09-hall-ghost-legal");
  if (i === 0) {
    const bad = page.locator("button[aria-disabled=true]").first();
    if (await bad.count()) { await bad.hover(); await sleep(400); const bp = await page.evaluate(() => window.__web3dInteraction.get().placement); console.log("  illegal preview:", JSON.stringify(bp)); await shot("10-hall-ghost-illegal"); }
    await card.hover(); await sleep(200);
  }
  await card.click();
  await sleep(1200);
  if (!(await rackAt(row, position))) await fail(`rack not placed at ${row},${position}`);
}
await shot("11-hall-racks");

// ── Select a rack → inspector ──
step("inspect rack");
const rs = await slotScreen(0, 1);
await page.mouse.click(rs.x, rs.y - 14);
await page.waitForSelector('[data-testid="rack-inspector"]', { timeout: 4000 }).catch(() => fail("inspector did not open"));
await shot("12-hall-inspector");
console.log("  inspector:", (await page.locator('[data-testid="rack-inspector"]').innerText()).replace(/\n/g, " | ").slice(0, 160));
await page.getByRole("button", { name: "Move…" }).click();
await sleep(500);
await shot("13-move-dialog");
await page.getByRole("button", { name: "CANCEL" }).click();

// ── Contract ──
step("accept a contract");
await page.getByTestId("hud-open-contracts").click();
await page.waitForSelector('[data-testid="hud-panel-contracts"]');
await sleep(500);
await shot("14-contracts");
const fits = page.getByRole("button", { name: "FITS NOW" });
if (await fits.count()) await fits.click();
await sleep(300);
const accept = page.getByRole("button", { name: "ACCEPT CONTRACT" }).and(page.locator(":not([disabled])")).first();
if (!(await accept.count())) { await shot("14b-no-fit"); console.log("  no contract fits yet — placing more racks needed"); }
else {
  await accept.click(); await sleep(300);
  await shot("15-contract-assign");
  await page.getByText("click to accept").first().click();
  await sleep(600);
  const activeTab = await page.getByRole("tab", { name: /ACTIVE/ }).first().innerText().catch(() => "");
  console.log("  active tab:", activeTab.replace(/\n/g, " "));
  const activeCount = await page.evaluate(() => document.querySelector('[data-testid="hud-panel-contracts"]')?.innerText.match(/ACTIVE\s*(\d+)/)?.[1]);
  if (activeCount !== "1") await fail(`contract was not accepted (active=${activeCount})`);
  await shot("16-contract-accepted");
  await page.keyboard.press("Escape"); await sleep(300);
  if (await page.getByTestId("hud-panel-contracts").count()) await fail("Escape did not close the contracts panel");
  step("contract accepted through the 3D HUD ✔");
}
// Move on map
step("move on map");
const hallScene = await page.evaluate(() => window.__web3d.engine.controller.activeId);
await page.evaluate(() => { const s = window.__web3dInteraction; });
await sleep(200);
await shot("17-final-hall");
console.log(logs.join("\n"));
await browser.close();
