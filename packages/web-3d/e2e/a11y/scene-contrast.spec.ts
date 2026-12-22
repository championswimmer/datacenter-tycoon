import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { PERFORMANCE_FIXTURE_PROFILES, createCustomPerformanceFixture } from "@datacenter-tycoon/game-logic/perf/fixtures";
import { goToRoute, installSave, openSavedGame, skipWithoutWebGL } from "../support/browser";
import { collectTextRuns, requiredRatio, worstContrast, type Pixels, type TextRun } from "../support/contrast";
import { paused } from "../support/saves";

/**
 * Contrast of text over the rendered scene, by day and by night (world, district, hall).
 *
 * `theme/sunny.test.ts` audits the theme's CSS tokens against each other. Nothing checked what the player actually
 * reads: HUD text and the in-world labels (region names with metric bars, datacenter names, repair and breach alerts)
 * floating over a WebGL canvas whose pixels change with the scene, the camera and the time of day. Two checks per scene:
 *
 *  1. axe-core's `color-contrast` rule on the DOM. axe cannot see through to a canvas, so everything over the scene comes
 *     back as "incomplete" rather than a pass or a failure; opaque panels are judged properly.
 *  2. A pixel audit (`support/contrast.ts`): every visible text run (labels and HUD) is listed with its colour and its
 *     translucent backing layers, the page is screenshotted with the DOM hidden (canvas only), and the text is composited
 *     over every canvas pixel in its box. The WORST pixel must reach 4.5:1 (3:1 for large text: ≥ 24 px, or ≥ 18.66 px bold).
 *
 * Day is `?tod=0.5` (noon, sun pinned) and night is `?tod=0.9`. Only the district has a day/night cycle (the world is
 * always noon and the hall is lit like an office), so the world and hall rows double as a check that `?tod` stays inert there.
 *
 * The game is the "small" performance fixture: repairing racks and breached contracts, so the alert labels exist.
 */
const fixture = createCustomPerformanceFixture({ ...PERFORMANCE_FIXTURE_PROFILES.small }).state;
// The hall with a repairing rack, whose contracts are breached: every label tone (info, warn, danger) is on screen.
const hall = fixture.datacenters.find((dc) => dc.placements.some((placement) => placement.health === "repairing"))!;
const hallId = String(hall.id);
const regionId = String(hall.regionId);
const state = paused({
  ...fixture,
  activeContracts: fixture.activeContracts.map((contract) =>
    contract.assignedDcId === hall.id ? { ...contract, lifecycleState: "breached", status: "breached" } : contract,
  ),
} as typeof fixture);

type SceneName = "world" | "district" | "hall";
const SCENES: Array<{ name: SceneName; hash: string; minLabels: number }> = [
  { name: "world", hash: "#/world", minLabels: 2 },
  { name: "district", hash: `#/region/${regionId}`, minLabels: 1 },
  { name: "hall", hash: `#/dc/${hallId}`, minLabels: 1 },
];
// A desktop layout in every engine (the WebKit projects default to a phone / tablet viewport, where labels give way by design).
test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });
const TIMES = [
  { name: "day", tod: "0.5" },
  { name: "night", tod: "0.9" },
];

/** Canvas-only pixels: everything but the WebGL canvas is hidden for one screenshot. */
async function canvasPixels(page: Page): Promise<Pixels> {
  const style = await page.addStyleTag({ content: "body * { visibility: hidden !important; } canvas { visibility: visible !important; }" });
  const png = await page.screenshot({ animations: "disabled", caret: "hide" });
  await style.evaluate((node) => (node as Element).remove());
  const decoded = await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    let binary = "";
    for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
    return { width: bitmap.width, height: bitmap.height, base64: btoa(binary) };
  }, png.toString("base64"));
  return { width: decoded.width, height: decoded.height, data: Buffer.from(decoded.base64, "base64") };
}

function describe(run: TextRun, ratio: number, need: number, backdrop: string): string {
  const colour = `rgba(${Math.round(run.color.r)},${Math.round(run.color.g)},${Math.round(run.color.b)},${run.color.a.toFixed(2)})`;
  return `${run.group} ${run.id} "${run.text}" ${run.fontSizePx}px/${run.fontWeight}: ${ratio.toFixed(2)}:1 < ${need}:1 (text ${colour} on ${backdrop})`;
}

interface Audit {
  axeViolations: string[];
  failures: string[];
  labels: number;
  summary: string;
  runs: string[];
}

/** Both checks on whatever is on screen now. */
async function auditPage(page: Page, scene: string): Promise<Audit> {
  // 1. axe-core on the DOM.
  const axe = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
  const axeViolations = axe.violations.flatMap((violation) =>
    violation.nodes.map((node) => `${node.target.join(" ")}: ${node.failureSummary?.split("\n").slice(1).join(" ")} ${node.html.slice(0, 100)}`),
  );

  // 2. The pixel audit.
  const runs = await page.evaluate(collectTextRuns);
  const labels = runs.filter((run) => run.group === "label");
  const pixels = runs.some((run) => run.overCanvas) ? await canvasPixels(page) : null;
  const failures: string[] = [];
  let worstLabel = Infinity;
  for (const run of runs) {
    if (run.unresolved) {
      failures.push(`${run.group} ${run.id} "${run.text}": has a url() background image; contrast cannot be computed`);
      continue;
    }
    const need = requiredRatio(run);
    const worst = worstContrast(run, pixels);
    if (run.group === "label") worstLabel = Math.min(worstLabel, worst.ratio);
    if (process.env.CONTRAST_DEBUG) console.log(`${scene} ${run.group} ${run.id} "${run.text}" ${run.fontSizePx}px ${worst.ratio.toFixed(2)} over=${run.overCanvas}`);
    if (worst.ratio < need) {
      const b = worst.backdrop;
      const where = worst.at ? ` at ${worst.at.x},${worst.at.y}` : "";
      failures.push(describe(run, worst.ratio, need, `rgb(${Math.round(b.r)},${Math.round(b.g)},${Math.round(b.b)})${where}`));
    }
  }
  return {
    axeViolations,
    failures,
    labels: labels.length,
    runs: runs.map((run) => run.text),
    summary: `${runs.length} text runs (${labels.length} labels, worst label ${worstLabel.toFixed(2)}:1), axe incomplete: ${axe.incomplete.length}`,
  };
}

async function openScene(page: Page, baseURL: string, scene: (typeof SCENES)[number], tod: string): Promise<void> {
  await installSave(page.context(), state);
  await openSavedGame(page, { baseUrl: baseURL, query: { quality: "medium", tod }, hash: "#/world" });
  await goToRoute(page, "#/world", "world");
  if (scene.name !== "world") {
    // Players reach a hall through its district (see AGENTS.md "Known quirks").
    if (scene.name === "hall") await goToRoute(page, `#/region/${regionId}`, "district");
    await goToRoute(page, scene.hash, scene.name);
  }
  await page.waitForTimeout(1200); // labels are projected after each rendered frame
}

for (const scene of SCENES) {
  for (const time of TIMES) {
    test(`${scene.name} by ${time.name}: label and HUD text over the scene meets WCAG AA`, async ({ page, baseURL }) => {
      await skipWithoutWebGL(page);
      test.setTimeout(180_000);
      await openScene(page, baseURL!, scene, time.tod);
      const audit = await auditPage(page, `${scene.name}/${time.name}`);
      test.info().annotations.push({ type: "audit", description: audit.summary });
      expect.soft(audit.labels, `scene labels on screen (${audit.runs.join(" | ")})`).toBeGreaterThanOrEqual(scene.minLabels);
      expect.soft(audit.axeViolations, "axe color-contrast violations").toEqual([]);
      expect.soft(audit.failures, "text below WCAG AA over the scene").toEqual([]);
    });
  }
}

// Negative control: the audit is only worth anything if it can fail. Strip the labels' backing plates (what keeps white
// text readable over grass, roofs and water) and the pixel audit must flag them.
test("control: labels without their backing plate are caught", async ({ page, baseURL }) => {
  await skipWithoutWebGL(page);
  test.setTimeout(180_000);
  await openScene(page, baseURL!, SCENES[1]!, "0.5");
  await page.addStyleTag({ content: "[data-label-id] { background: transparent !important; }" });
  const audit = await auditPage(page, "control");
  const labelFailures = audit.failures.filter((failure) => failure.startsWith("label "));
  expect(labelFailures.length, labelFailures.join("\n")).toBeGreaterThan(0);
});
