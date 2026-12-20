/**
 * Render performance budgets (#156): loads the 1k and 5k rack fixtures headlessly in Chromium (software GL) against the
 * built app (`vite preview`, `/3d/` base) and asserts on `renderer.info` per scene and quality tier, plus a leak check
 * across scene round trips (the real-GPU complement of the counting guard in `src/sync`, #100).
 *
 *   npm run build -w @datacenter-tycoon/web-3d && npm run perf:budgets -w @datacenter-tycoon/web-3d
 *   npm run perf:budgets -w @datacenter-tycoon/web-3d -- --json=perf.json --fixtures=1000   # subset / machine output
 *
 * Needs `npm run build:logic` (fixtures) and a Chromium (`npx playwright install --with-deps chromium`, or CHROME_PATH).
 * Draw calls and triangles do not depend on the GPU, so SwiftShader numbers equal real-device numbers; timing is not asserted.
 * Exits 1 when a budget is breached (a table and, on CI, a job summary are printed either way).
 */
import fs from "node:fs";
import type { Page } from "@playwright/test";
import { buildRackFixture, type RackFixture } from "../e2e/support/fixtures.js";
import { installSave, launchChromium, openSavedGame, goToRoute, waitForSceneSettled } from "../e2e/support/browser.js";
import { startPreview } from "../e2e/support/preview.js";
import type { FrameStats } from "../src/scene/DebugProbe.js";

type SceneId = "world" | "district" | "hall";
type Tier = "low" | "medium" | "high";

/** Budgets from issue #156. Desktop tiers (medium, high) share one budget; the phone tier (low) has its own. */
export const BUDGETS = {
  desktop: { drawCalls: 300, triangles: 2_000_000 },
  low: { drawCalls: 150, triangles: 400_000 },
} as const;

const RACK_COUNTS = [1_000, 5_000];
const TIERS: Tier[] = ["high", "medium", "low"];
const SCENES: SceneId[] = ["world", "district", "hall"];
/** Number of world → district → hall → world loops in the leak check; the first one warms caches. */
const LEAK_ROUND_TRIPS = 5;

interface Measurement extends FrameStats {
  fixture: number;
  tier: Tier;
  scene: SceneId;
  budget: { drawCalls: number; triangles: number };
  ok: boolean;
}

interface LeakResult {
  trips: Array<Record<SceneId, { geometries: number; textures: number; programs: number }>>;
  growth: string[];
}

const args = process.argv.slice(2);
const jsonPath = args.find((a) => a.startsWith("--json="))?.slice("--json=".length);
const onlyFixtures = args.find((a) => a.startsWith("--fixtures="))?.slice("--fixtures=".length).split(",").map(Number);
const skipLeak = args.includes("--no-leak");

function routeFor(scene: SceneId, fixture: RackFixture): string {
  if (scene === "world") return "#/world";
  if (scene === "district") return `#/region/${fixture.districtRegionId}`;
  return `#/dc/${fixture.hallId}`;
}

async function measureScene(page: Page): Promise<FrameStats> {
  // Let async work (GLB loads, deferred shadow re-walks, district generation) finish, then measure one clean frame.
  await page.waitForTimeout(400);
  return page.evaluate(() => {
    const probe = window.__web3dProbe;
    if (!probe) throw new Error("window.__web3dProbe is missing (needs ?debug=1)");
    return probe.measureFrame();
  });
}

async function measureFixture(baseUrl: string, fixture: RackFixture, tier: Tier): Promise<Measurement[]> {
  const browser = await launchChromium();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    await installSave(context, fixture.state);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await openSavedGame(page, { baseUrl, query: { quality: tier }, hash: "#/world" });
    const results: Measurement[] = [];
    for (const scene of SCENES) {
      await goToRoute(page, routeFor(scene, fixture), scene);
      const stats = await measureScene(page);
      const budget = tier === "low" ? BUDGETS.low : BUDGETS.desktop;
      results.push({
        ...stats,
        fixture: fixture.racks,
        tier,
        scene,
        budget,
        ok: stats.calls <= budget.drawCalls && stats.triangles <= budget.triangles,
      });
    }
    if (errors.length > 0) throw new Error(`Page errors while measuring ${fixture.racks} racks / ${tier}:\n${errors.join("\n")}`);
    return results;
  } finally {
    await browser.close();
  }
}

/** world → district → hall → world, N times; live geometry / texture / program counts must stop growing after trip 1. */
async function leakCheck(baseUrl: string, fixture: RackFixture): Promise<LeakResult> {
  const browser = await launchChromium();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    await installSave(context, fixture.state);
    const page = await context.newPage();
    await openSavedGame(page, { baseUrl, query: { quality: "medium" }, hash: "#/world" });
    await waitForSceneSettled(page, "world");
    const trips: LeakResult["trips"] = [];
    const sample = async (scene: SceneId) => {
      await goToRoute(page, routeFor(scene, fixture), scene);
      await page.waitForTimeout(500);
      // A rendered frame so lazily created resources exist, then the live counts.
      const stats = await page.evaluate(() => window.__web3dProbe!.measureFrame());
      return { geometries: stats.geometries, textures: stats.textures, programs: stats.programs };
    };
    for (let trip = 0; trip < LEAK_ROUND_TRIPS; trip += 1) {
      const entry = {} as LeakResult["trips"][number];
      for (const scene of ["district", "hall", "world"] as const) entry[scene] = await sample(scene);
      trips.push(entry);
    }
    const growth: string[] = [];
    for (const scene of ["district", "hall", "world"] as const) {
      for (const key of ["geometries", "textures", "programs"] as const) {
        const baseline = trips[1]![scene][key]; // trip 0 warms the caches
        for (let trip = 2; trip < trips.length; trip += 1) {
          if (trips[trip]![scene][key] > baseline) {
            growth.push(`${scene} ${key}: ${baseline} (trip 2) → ${trips[trip]![scene][key]} (trip ${trip + 1})`);
          }
        }
      }
    }
    return { trips, growth };
  } finally {
    await browser.close();
  }
}

function fmt(n: number): string {
  return n.toLocaleString("en-US");
}

function summaryMarkdown(rows: Measurement[], leak: LeakResult | null): string {
  const lines = [
    "### 3D render budgets (`renderer.info`, one frame)",
    "",
    `Desktop (high/medium): ≤ ${BUDGETS.desktop.drawCalls} draw calls, ≤ ${fmt(BUDGETS.desktop.triangles)} triangles · ` +
      `Low tier: ≤ ${BUDGETS.low.drawCalls} draw calls, ≤ ${fmt(BUDGETS.low.triangles)} triangles`,
    "",
    "| Racks | Tier | Scene | Draw calls | Triangles | Geometries | Textures | Programs | |",
    "|---:|---|---|---:|---:|---:|---:|---:|---|",
    ...rows.map(
      (r) =>
        `| ${fmt(r.fixture)} | ${r.tier} | ${r.scene} | ${r.calls} / ${r.budget.drawCalls} | ${fmt(r.triangles)} / ${fmt(r.budget.triangles)} | ${r.geometries} | ${r.textures} | ${r.programs} | ${r.ok ? "✅" : "❌"} |`,
    ),
  ];
  if (leak) {
    lines.push("", `Leak check (${LEAK_ROUND_TRIPS} round trips world → district → hall → world): ${leak.growth.length === 0 ? "✅ no growth after the warm-up trip" : "❌ " + leak.growth.join("; ")}`);
  }
  return lines.join("\n") + "\n";
}

async function main(): Promise<void> {
  const preview = await startPreview(Number(process.env.PERF_PORT ?? 4175));
  const rows: Measurement[] = [];
  let leak: LeakResult | null = null;
  try {
    const counts = onlyFixtures ?? RACK_COUNTS;
    for (const racks of counts) {
      const fixture = buildRackFixture(racks);
      console.log(`[perf] ${racks} racks: ${fixture.state.datacenters.length} datacenters`);
      for (const tier of TIERS) {
        rows.push(...(await withRetry(() => measureFixture(preview.url, fixture, tier))));
      }
    }
    if (!skipLeak) leak = await withRetry(() => leakCheck(preview.url, buildRackFixture(counts[0]!)));
  } finally {
    await preview.close();
  }

  console.table(
    rows.map((r) => ({
      racks: r.fixture,
      tier: r.tier,
      scene: r.scene,
      calls: `${r.calls}/${r.budget.drawCalls}`,
      triangles: `${fmt(r.triangles)}/${fmt(r.budget.triangles)}`,
      geometries: r.geometries,
      textures: r.textures,
      programs: r.programs,
      status: r.ok ? "PASS" : "FAIL",
    })),
  );
  if (leak) {
    console.log(`[perf] leak check: ${leak.growth.length === 0 ? "PASS (no growth after warm-up)" : "FAIL"}`);
    for (const line of leak.growth) console.log(`  - ${line}`);
  }

  const markdown = summaryMarkdown(rows, leak);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  if (jsonPath) fs.writeFileSync(jsonPath, JSON.stringify({ budgets: BUDGETS, rows, leak }, null, 2));

  const failures = rows.filter((r) => !r.ok);
  for (const r of failures) {
    console.error(
      `[perf] FAIL ${r.fixture} racks / ${r.tier} / ${r.scene}: ${r.calls} draw calls (≤ ${r.budget.drawCalls}), ${fmt(r.triangles)} triangles (≤ ${fmt(r.budget.triangles)})`,
    );
  }
  if (failures.length > 0 || (leak && leak.growth.length > 0)) process.exit(1);
  console.log("[perf] all render budgets met");
}

/** One retry: a cold CI runner occasionally loses a SwiftShader context. Budget breaches are not retried (they return, not throw). */
async function withRetry<T>(fn: () => Promise<T>, attempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      console.warn(`[perf] attempt ${attempt}/${attempts} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw lastError;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
