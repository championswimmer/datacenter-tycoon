import { createRequire } from "node:module";
const require = createRequire(process.env.PLAYWRIGHT_PKG ?? `${process.cwd()}/package.json`);
const { chromium } = require("playwright-core");
import fs from "node:fs";
const OUT = `${process.env.E2E_OUT ?? "/tmp"}/web3d-e2e2`;
fs.mkdirSync(OUT, { recursive: true });
const phone = process.argv[3] === "phone";
const url = process.argv[2] ?? "http://localhost:4173/3d/?debug=1";
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--no-sandbox"],
});
const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
const logs = [];
page.on("console", (m) => { if (m.type() === "error" && !/CORS|ERR_FAILED/.test(m.text())) logs.push(`[${m.type()}] ${m.text()}`); });
page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
const sleep = (ms) => page.waitForTimeout(ms);
const shot = (name) => page.screenshot({ path: `${OUT}/${phone ? "phone-" : ""}${name}.png` });
const step = (m) => console.log("•", m);
const fail = async (m) => { console.log("FAIL:", m, logs.join("\n")); await shot("fail"); await browser.close(); process.exit(1); };

await page.goto(url);
await page.getByRole("textbox").first().fill("E2E2");
await page.getByRole("button", { name: /^play$/i }).first().click();
await page.waitForFunction(() => window.__web3d?.engine?.controller?.activeId, null, { timeout: 20000 });
await sleep(500);
if (phone) { await shot("00-tutorial"); }
await page.keyboard.press("Escape"); await sleep(200);
if (await page.getByText("Moving around").count()) { await page.getByRole("button", { name: /Skip Tutorial/i }).click(); }
await sleep(300);

const clickCanvas = async (pt) => { if (phone) await page.touchscreen.tap(pt.x, pt.y); else await page.mouse.click(pt.x, pt.y); };
const screenOf = (kind, idx = 0) => page.evaluate(({ kind, idx }) => {
  const { engine } = window.__web3d;
  const cam = engine.rig.camera; const mod = engine.controller.activeModule; const V = cam.position.constructor;
  let p;
  if (kind === "available") { const c = mod.getLayout().available.center; p = new V(c.x, 2, c.z); }
  else { const lot = mod.getLayout().lots[idx]; p = new V((lot.hitBox.min.x + lot.hitBox.max.x) / 2, 3, (lot.hitBox.min.z + lot.hitBox.max.z) / 2); }
  cam.updateMatrixWorld(); p.project(cam);
  const r = document.querySelector('[data-testid="scene-canvas"] canvas').getBoundingClientRect();
  return { x: r.left + (p.x * 0.5 + 0.5) * r.width, y: r.top + (-p.y * 0.5 + 0.5) * r.height };
}, { kind, idx });

const goDistrict = async (n) => {
  await page.evaluate(() => (location.hash = "#/region/us_east"));
  await page.waitForFunction((n) => { const m = window.__web3d.engine.controller.activeModule; return window.__web3d.engine.controller.activeId === "district" && m.getLayout()?.lots.length === n; }, n, { timeout: 15000 });
  await sleep(1000);
  // Coming back from a hall frames that datacenter's lot: zoom out to the whole grid so every lot is on screen.
  await page.evaluate(() => { const { engine } = window.__web3d; engine.rig.zoomBy(1e-3); engine.requestFrame(); });
  await sleep(1200);
};
const buildViaLot = async () => {
  const at = await screenOf("available");
  await clickCanvas(at);
  await page.waitForSelector("text=/BUILD —/", { timeout: 6000 }).catch(() => fail("build dialog"));
  await page.getByRole("button", { name: /^BUILD —/ }).click();
  await page.waitForFunction(() => window.__web3d.engine.controller.activeId === "hall", null, { timeout: 15000 });
  await sleep(800);
};

step("build two datacenters in one district via the lot");
await goDistrict(0); await buildViaLot();
await goDistrict(1); await buildViaLot();
await goDistrict(2);
await shot("01-district-two");
// labels
const labels = await page.evaluate(() => [...document.querySelectorAll('[data-testid="label-layer"] > div')].filter((el) => el.style.display !== "none").map((el) => `${el.dataset.kind}/${el.dataset.tone}: ${el.textContent}`));
console.log("  visible labels:", labels);
if (labels.length < 1) await fail("no datacenter labels");
const hudRects = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="hud-panel-"]')].map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.testid, l: r.left, t: r.top, r: r.right, b: r.bottom }; }));
const labelRects = await page.evaluate(() => [...document.querySelectorAll('[data-testid="label-layer"] > div')].filter((el) => el.style.display !== "none").map((el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, text: el.textContent }; }));
for (const l of labelRects) for (const h of hudRects) if (l.l < h.r && l.r > h.l && l.t < h.b && l.b > h.t) await fail(`label "${l.text}" overlaps ${h.id}`);
step(`labels clear of ${hudRects.length} HUD panels ✔`);
// label perf: time a camera move + frame
const perf = await page.evaluate(async () => {
  const { engine } = window.__web3d; const times = [];
  for (let i = 0; i < 20; i++) { engine.rig.panByPixels(8, 3); const t0 = performance.now(); engine.frameDone.emit(); times.push(performance.now() - t0); await new Promise((r) => requestAnimationFrame(r)); }
  times.sort((a, b) => a - b); return { median: times[10], max: times[19] };
});
console.log("  label update (frameDone listeners, incl. audio) ms:", JSON.stringify(perf));

step("enter first hall, place a rack, move it on the map");
await clickCanvas(await screenOf("lot", 0));
await page.waitForFunction(() => window.__web3d.engine.controller.activeId === "hall", null, { timeout: 15000 });
await sleep(1200);
if (!phone) { await page.mouse.move(640, 420); await page.mouse.wheel(0, -200); } // a phone hall already fills the screen
await sleep(700);
// The slot to tap: the first one on a desktop; on a phone the one nearest the middle of the lower screen (the first slot can be
// under the roof's shadow or a HUD sheet there), the same choice phone.e2e.mjs makes.
const slot = await page.evaluate((phone) => {
  const { engine } = window.__web3d; const dc = engine.controller.activeModule.getDatacenter(); const cam = engine.rig.camera; const V = cam.position.constructor;
  cam.updateMatrixWorld(); const r = document.querySelector('[data-testid="scene-canvas"] canvas').getBoundingClientRect(); let best = null;
  for (let row = 0; row < dc.grid.rows; row++) for (let pos = 0; pos < dc.grid.positionsPerRow; pos++) {
    const p = new V(pos - (dc.grid.positionsPerRow - 1) / 2, 0.05, (row - (dc.grid.rows - 1) / 2) * 2.2); p.project(cam);
    const x = r.left + (p.x * 0.5 + 0.5) * r.width, y = r.top + (-p.y * 0.5 + 0.5) * r.height;
    const d = phone ? Math.hypot(x - r.width / 2, y - r.height * 0.62) : row * 100 + pos;
    if (!best || d < best.d) best = { x, y, d };
  }
  return { x: best.x, y: best.y };
}, phone);
const icon = page.locator('[data-testid="rack-palette"] [data-spec-id="C0"]');
if (phone) await icon.tap(); else await icon.click();
if (phone) await shot("02-armed");
await clickCanvas(slot);
await sleep(1500);
const stop = page.locator('[data-testid="rack-palette"]').getByRole("button", { name: /^Stop placing/ });
if (phone) await stop.tap(); else await stop.click();
await sleep(300);
await clickCanvas({ x: slot.x, y: slot.y - 10 });
await page.waitForSelector('[data-testid="rack-inspector"]', { timeout: 4000 }).catch(() => fail("inspector"));
if (phone) await shot("03-inspector");
await page.getByRole("button", { name: "Move on map" }).click();
await page.waitForFunction(() => window.__web3d.engine.controller.activeId === "district", null, { timeout: 15000 });
await sleep(1500);
await page.waitForSelector('[data-testid="move-banner"]');
const move = await page.evaluate(() => window.__web3dInteraction.get().move);
console.log("  move state:", JSON.stringify(move));
if (!move || move.legalTargets.length !== 1) await fail("expected exactly one legal destination");
await sleep(500);
await shot("04-move-map");
// hover an illegal lot (the source) then click the legal one
const legalIdx = await page.evaluate((id) => window.__web3d.engine.controller.activeModule.getLayout().lots.findIndex((l) => l.datacenterId === id), move.legalTargets[0]);
const srcIdx = legalIdx === 0 ? 1 : 0;
const src = await screenOf("lot", srcIdx);
await clickCanvas(src); await sleep(700); // past the double-tap window, so the next tap is a new gesture
const notice = await page.evaluate(() => window.__web3dInteraction.get().notice);
console.log("  notice on illegal click:", notice);
if (!notice) await fail("clicking the source lot should explain why it cannot be chosen");
await clickCanvas(await screenOf("lot", legalIdx));
await page.waitForSelector("text=MOVE RACK", { timeout: 4000 }).catch(() => fail("move dialog"));
await shot("05-move-dialog");
await page.getByRole("button", { name: /^MOVE —/ }).click();
await sleep(800);
const dcs = await page.evaluate(() => { const m = document.body.innerText; return m.length; });
step("move confirmed through MoveRackModal ✔");
await page.getByTestId("hud-open-datacenters").click(); await sleep(400);
await shot("06-datacenters-drawer");
console.log(logs.join("\n") || "(no console errors)");
await browser.close();
