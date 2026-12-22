import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { goToRoute, installSave, openSavedGame } from "../support/browser";
import { buildRackFixture } from "../support/fixtures";

/**
 * Throttled emulated-phone frame-time trace (nightly, non-blocking; `npm run test:perf:phone`). NOT part of the normal
 * `playwright test` run (`playwright.config.ts` ignores `e2e/perf`): it takes minutes and its numbers are not stable enough
 * to gate a PR.
 *
 * A phone-shaped context (390×844, DPR 3, `isMobile`, `hasTouch`) with the main thread slowed 4× through CDP
 * `Emulation.setCPUThrottlingRate`, loading the `?bench=1&stats=1` scenes: the 5k-box performance world and the district /
 * hall of a large rack fixture (continuous rendering with the camera orbiting, so every rAF tick is a rendered frame). The
 * page records `requestAnimationFrame` deltas and long tasks; the test adds `Performance.getMetrics` deltas and writes one
 * JSON report (long-frame counts, p50 / p95 / p99 frame times, fps, the tier and pixel ratio auto mode settled on).
 *
 * Headless Chromium renders with SwiftShader on a CI CPU, so these are NOT real-phone frame rates: the report is for
 * trends (did a change make the same scene slower than last night?). The assertions are sanity bounds only: frames arrived,
 * the page did not hang or throw.
 *
 * Env: `WEB3D_PERF_RACKS` (fixture size, default 1000), `WEB3D_PERF_SECONDS` (sampling window per scene, default 10),
 * `WEB3D_PERF_CPU_RATE` (default 4), `WEB3D_PERF_REPORT` (output path, default `perf-results/phone-throttle.json`).
 */
const RACKS = Number(process.env.WEB3D_PERF_RACKS ?? 1000);
const SAMPLE_SECONDS = Number(process.env.WEB3D_PERF_SECONDS ?? 10);
const CPU_RATE = Number(process.env.WEB3D_PERF_CPU_RATE ?? 4);
const REPORT_PATH = resolve(process.env.WEB3D_PERF_REPORT ?? "perf-results/phone-throttle.json");

/** A frame longer than this is "long" (below 20 fps); "very long" is below 10 fps. */
const LONG_FRAME_MS = 50;
const VERY_LONG_FRAME_MS = 100;

test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
});

interface FrameStats {
  frames: number;
  durationMs: number;
  fps: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  longFrames: number;
  veryLongFrames: number;
}

interface SceneReport {
  scene: string;
  route: string;
  /** rAF deltas over the sampling window. */
  frameTimes: FrameStats;
  /** `PerformanceObserver("longtask")`: main-thread tasks over 50 ms. */
  longTasks: { count: number; totalMs: number; maxMs: number };
  /** `Performance.getMetrics` deltas (seconds of main-thread work) over the window. */
  cdpMetrics: Record<string, number>;
  /** What the scene's own `?stats=1` readout said last, e.g. `12 fps · 83.3 ms`. */
  statsReadout: string | null;
  /** `persistedAutoTier` is only written once auto mode changes tier: `null` = it stayed on the device's start tier (low on phones). */
  quality: { persistedAutoTier: string | null; devicePixelRatio: number; rendererPixelRatio: number | null; coarsePointer: boolean; canvas: string | null };
  drawCalls: number | null;
  triangles: number | null;
}

/** Page-side recorder, passed as a string: the spec transformer injects helpers into serialised functions (see support/touch.ts). */
const START_RECORDING = `(() => {
  const w = window;
  w.__perf = { deltas: [], longTasks: [], stop: false };
  try {
    new PerformanceObserver((list) => { for (const e of list.getEntries()) w.__perf.longTasks.push(e.duration); }).observe({ type: "longtask", buffered: false });
  } catch {}
  let last = performance.now();
  const tick = (now) => {
    w.__perf.deltas.push(now - last);
    last = now;
    if (!w.__perf.stop) requestAnimationFrame(tick);
  };
  requestAnimationFrame((now) => { last = now; requestAnimationFrame(tick); });
})()`;

const STOP_RECORDING = `(() => { window.__perf.stop = true; return { deltas: window.__perf.deltas, longTasks: window.__perf.longTasks }; })()`;

const PAGE_EXTRAS = `(async () => {
  const web3d = window.__web3d;
  const probe = window.__web3dProbe;
  let frame = null;
  try { frame = probe ? await probe.measureFrame() : null; } catch { frame = null; }
  const canvas = document.querySelector('[data-testid="scene-canvas"] canvas');
  let autoTier = null;
  try { autoTier = (JSON.parse(localStorage.getItem("dctycoon.web3d.look.v1") || "null") || {}).autoTier || null; } catch { autoTier = null; }
  const readout = Array.from(document.querySelectorAll("output")).map((o) => o.textContent || "").find((t) => /fps/.test(t));
  return {
    statsReadout: readout || null,
    autoTier,
    devicePixelRatio: window.devicePixelRatio,
    rendererPixelRatio: web3d ? web3d.gl.getPixelRatio() : null,
    coarsePointer: window.matchMedia("(pointer: coarse)").matches,
    canvas: canvas ? canvas.width + "x" + canvas.height : null,
    frame: frame ? { calls: frame.calls, triangles: frame.triangles } : null,
  };
})()`;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index]!;
}

function summariseFrames(deltas: number[]): FrameStats {
  const sorted = [...deltas].sort((a, b) => a - b);
  const total = deltas.reduce((sum, d) => sum + d, 0);
  const round = (n: number): number => Math.round(n * 100) / 100;
  return {
    frames: deltas.length,
    durationMs: round(total),
    fps: total > 0 ? round((deltas.length * 1000) / total) : 0,
    meanMs: deltas.length ? round(total / deltas.length) : 0,
    p50Ms: round(percentile(sorted, 50)),
    p95Ms: round(percentile(sorted, 95)),
    p99Ms: round(percentile(sorted, 99)),
    maxMs: round(sorted[sorted.length - 1] ?? 0),
    longFrames: deltas.filter((d) => d > LONG_FRAME_MS).length,
    veryLongFrames: deltas.filter((d) => d > VERY_LONG_FRAME_MS).length,
  };
}

async function metrics(cdp: CDPSession): Promise<Record<string, number>> {
  const { metrics: list } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(list.map((m) => [m.name, m.value]));
}

/** Cumulative counters that are meaningful as deltas (seconds of work / counts); the rest are point-in-time gauges. */
const DELTA_METRICS = ["TaskDuration", "ScriptDuration", "LayoutDuration", "RecalcStyleDuration", "LayoutCount", "RecalcStyleCount", "V8CompileDuration"];
const GAUGE_METRICS = ["JSHeapUsedSize", "JSHeapTotalSize", "Nodes"];

function metricDeltas(before: Record<string, number>, after: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const name of DELTA_METRICS) if (name in after) out[name] = Math.round(((after[name] ?? 0) - (before[name] ?? 0)) * 1000) / 1000;
  for (const name of GAUGE_METRICS) if (name in after) out[name] = after[name] ?? 0;
  return out;
}

interface PageExtras {
  statsReadout: string | null;
  autoTier: string | null;
  devicePixelRatio: number;
  rendererPixelRatio: number | null;
  coarsePointer: boolean;
  canvas: string | null;
  frame: { calls: number; triangles: number } | null;
}

async function measureScene(page: Page, cdp: CDPSession, scene: string, route: string): Promise<SceneReport> {
  // Let the transition and first frames finish before sampling (under throttling this is slow, and not what is measured).
  await page.waitForTimeout(2_000);
  await page.evaluate(START_RECORDING);
  const before = await metrics(cdp);
  await page.waitForTimeout(SAMPLE_SECONDS * 1000);
  const after = await metrics(cdp);
  const recorded = (await page.evaluate(STOP_RECORDING)) as { deltas: number[]; longTasks: number[] };
  const extras = (await page.evaluate(PAGE_EXTRAS)) as PageExtras;
  const longTasks = recorded.longTasks;
  return {
    scene,
    route,
    frameTimes: summariseFrames(recorded.deltas),
    longTasks: {
      count: longTasks.length,
      totalMs: Math.round(longTasks.reduce((s, d) => s + d, 0)),
      maxMs: Math.round(Math.max(0, ...longTasks)),
    },
    cdpMetrics: metricDeltas(before, after),
    statsReadout: extras.statsReadout,
    quality: {
      persistedAutoTier: extras.autoTier,
      devicePixelRatio: extras.devicePixelRatio,
      rendererPixelRatio: extras.rendererPixelRatio,
      coarsePointer: extras.coarsePointer,
      canvas: extras.canvas,
    },
    drawCalls: extras.frame?.calls ?? null,
    triangles: extras.frame?.triangles ?? null,
  };
}

test("throttled emulated phone: frame timings of the bench world and a large-rack hall", async ({ page, baseURL }, testInfo) => {
  test.setTimeout(10 * 60_000);
  const fixture = buildRackFixture(RACKS);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_RATE });

  await installSave(page.context(), fixture.state);
  // `bench=1&stats=1`: every frame is rendered and the camera orbits (frameloop "always"); quality stays on auto, as on a phone.
  await openSavedGame(page, { baseUrl: baseURL!, query: { bench: "1", stats: "1" }, hash: "#/world" });
  await goToRoute(page, "#/world", "world");

  const scenes: SceneReport[] = [];
  scenes.push(await measureScene(page, cdp, "bench-world", "#/world"));

  // Players reach a hall through its district (a direct world → hall hash jump is reverted by the HUD's hash bridge).
  const districtRoute = `#/region/${fixture.districtRegionId}`;
  await goToRoute(page, districtRoute, "district");
  scenes.push(await measureScene(page, cdp, `district-${RACKS}-racks`, districtRoute));
  const hallRoute = `#/dc/${fixture.hallId}`;
  await goToRoute(page, hallRoute, "hall");
  scenes.push(await measureScene(page, cdp, `hall-${RACKS}-racks`, hallRoute));

  const report = {
    generatedAt: new Date().toISOString(),
    note: "Headless Chromium + SwiftShader on a CPU runner: relative numbers for trend tracking, not real-phone frame rates.",
    emulation: { viewport: "390x844", deviceScaleFactor: 3, isMobile: true, hasTouch: true, cpuThrottlingRate: CPU_RATE },
    config: { racks: RACKS, datacenters: fixture.state.datacenters.length, sampleSeconds: SAMPLE_SECONDS, longFrameMs: LONG_FRAME_MS, veryLongFrameMs: VERY_LONG_FRAME_MS },
    browser: page.context().browser()?.version() ?? null,
    scenes,
    pageErrors: errors,
  };
  mkdirSync(dirname(REPORT_PATH), { recursive: true });
  const json = JSON.stringify(report, null, 2);
  writeFileSync(REPORT_PATH, json);
  await testInfo.attach("phone-throttle-report.json", { body: json, contentType: "application/json" });
  for (const s of scenes) {
    const f = s.frameTimes;
    console.log(
      `[phone-perf] ${s.scene}: ${f.frames} frames, ${f.fps} fps, p50 ${f.p50Ms} ms, p95 ${f.p95Ms} ms, ${f.longFrames} long (>${LONG_FRAME_MS} ms), ${f.veryLongFrames} very long; tier ${s.quality.persistedAutoTier ?? "start (low)"}, dpr ${s.quality.rendererPixelRatio}`,
    );
  }

  // Sanity only (SwiftShader + throttling is far from a real phone): the page rendered, did not hang, and did not throw.
  expect(errors).toEqual([]);
  for (const s of scenes) {
    expect(s.frameTimes.frames, `${s.scene}: rAF kept ticking`).toBeGreaterThan(0);
    expect(s.frameTimes.p50Ms, `${s.scene}: median frame under 5 s`).toBeLessThan(5_000);
    expect(s.quality.coarsePointer, "emulated phone reports a coarse pointer").toBe(true);
  }
});
