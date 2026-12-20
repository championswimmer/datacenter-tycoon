/**
 * Benchmark (#102): main-thread cost of the sim and of the sim → scene bridge at 1k / 5k / 10k racks.
 *
 *   npm run bench:tick -w @datacenter-tycoon/web-3d            # human-readable table
 *   npm run bench:tick -w @datacenter-tycoon/web-3d -- --json  # machine-readable
 *   npm run bench:tick -w @datacenter-tycoon/web-3d -- --racks=5000 --subticks=90 --scenario=healthy-start
 *
 * Requires `npm run build:logic` (game-logic is imported through its package exports, like the app does).
 *
 * What is measured, per rack count:
 * - `subtick`   — `reduce(state, { type: "Subtick" })`: what the tick driver dispatches once per game day. The regular
 *                 days and the monthly-settle day (every 30th, which also settles contracts/opex) are reported apart.
 * - `tick()`    — one full month (30 subtick steps) in one call, for comparison with the older whole-month API.
 * - `project`   — `projectRenderModel` cold (no `prev`) and incremental (with `prev`, as the app calls it).
 * - `sync`      — `RackSceneSync.apply` on the incremental model (box placeholders) cold and incremental.
 * - `frame`     — subtick + incremental project + incremental sync: the main-thread cost of one sim step reaching GPU
 *                 buffers.
 *
 * The Web Worker threshold from the plan is ~4 ms per sim step at 5k racks.
 */
import { performance } from "node:perf_hooks";
import { BoxGeometry, MeshBasicMaterial } from "three";
import { reduce, tick, type GameState } from "@datacenter-tycoon/game-logic";
import {
  PERFORMANCE_FIXTURE_PROFILES,
  createCustomPerformanceFixture,
} from "@datacenter-tycoon/game-logic/perf/fixtures";
import { projectRenderModel } from "../src/model/renderModel.js";
import type { RenderModel } from "../src/model/types.js";
import { RackSceneSync } from "../src/sync/rackSceneSync.js";

const DEFAULT_RACK_COUNTS = [1_000, 5_000, 10_000];
const RACKS_PER_DATACENTER = 125;
const DEFAULT_SUBTICKS = 60;
const WORKER_THRESHOLD_MS = 4;

interface Stats {
  count: number;
  mean: number;
  p50: number;
  p95: number;
  max: number;
}

type Scenario = "repair-heavy" | "healthy-start";

/**
 * `repair-heavy` keeps the fixture's default (every 5th rack starts out repairing, so repair progress rewrites a
 * fifth of all placements every day). `healthy-start` begins with no repairing racks; failures still accrue from
 * rack age during the run, so a few dozen racks are repairing at any time at 5k racks.
 */
const REPAIRING_FREQUENCY: Record<Scenario, number> = {
  "repair-heavy": PERFORMANCE_FIXTURE_PROFILES.stress.repairingRackFrequency,
  "healthy-start": Number.POSITIVE_INFINITY,
};

interface RackCountResult {
  scenario: Scenario;
  racks: number;
  datacenters: number;
  regions: number;
  subtick: Stats;
  monthlySettleSubtick: Stats;
  fullTick: Stats;
  projectCold: Stats;
  projectIncremental: Stats;
  syncCold: Stats;
  syncIncremental: Stats;
  frame: Stats;
  frameWorstCase: number;
  exceedsWorkerThreshold: boolean;
}

function stats(samples: number[]): Stats {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  const sum = sorted.reduce((total, value) => total + value, 0);
  return {
    count: sorted.length,
    mean: sorted.length ? sum / sorted.length : 0,
    p50: at(0.5),
    p95: at(0.95),
    max: sorted.at(-1) ?? 0,
  };
}

function time<T>(fn: () => T): [T, number] {
  const start = performance.now();
  const value = fn();
  return [value, performance.now() - start];
}

function createSync(): RackSceneSync {
  const geometries = new Map<string, BoxGeometry>();
  return new RackSceneSync({
    classify: (rack) => `h${rack.tier}`,
    createGeometry: (key) => {
      const geometry = new BoxGeometry(0.6, 1 + Number(key.slice(1)) * 0.5, 1);
      geometries.set(key, geometry);
      return geometry;
    },
    createMaterial: () => new MeshBasicMaterial(),
    placement: (rack, target) => target.makeTranslation(rack.slot.position * 0.8, 0, rack.slot.row * 1.4),
    color: (rack, target) => target.setRGB(rack.tier / 3, rack.status === "repairing" ? 0.2 : 0.8, 0.5),
    attributes: { aOverlay: 2 },
    writeAttributes: (_rack, overlay) => ({ aOverlay: [overlay?.power ?? 0, overlay?.health ?? 1] }),
  });
}

function benchmarkRackCount(racks: number, subticks: number, scenario: Scenario): RackCountResult {
  const datacenters = Math.ceil(racks / RACKS_PER_DATACENTER);
  const regionCount = Math.min(8, datacenters);
  const fixture = createCustomPerformanceFixture({
    ...PERFORMANCE_FIXTURE_PROFILES.stress,
    regionCount,
    datacentersPerRegion: Math.ceil(datacenters / regionCount),
    racksPerDatacenter: RACKS_PER_DATACENTER,
    repairingRackFrequency: REPAIRING_FREQUENCY[scenario],
  });
  const initial = fixture.state;
  const actualRacks = initial.datacenters.reduce((sum, dc) => sum + dc.placements.length, 0);

  // Warm up JIT on a throwaway chain.
  let warm: GameState = initial;
  for (let i = 0; i < 4; i += 1) warm = reduce(warm, { type: "Subtick" });
  projectRenderModel(warm);

  // Cold projection + sync.
  const projectCold: number[] = [];
  const syncCold: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    const [model, projectMs] = time(() => projectRenderModel(initial));
    projectCold.push(projectMs);
    const sync = createSync();
    const [, syncMs] = time(() => sync.apply(model));
    syncCold.push(syncMs);
    sync.dispose();
  }

  // Chain of daily subticks, measuring every stage the app runs per dispatch.
  const regular: number[] = [];
  const settle: number[] = [];
  const projectIncremental: number[] = [];
  const syncIncremental: number[] = [];
  const frames: number[] = [];
  const sync = createSync();
  let state = initial;
  let model: RenderModel = projectRenderModel(state);
  sync.apply(model);
  for (let step = 0; step < subticks; step += 1) {
    const tickBefore = state.tick;
    const [next, subtickMs] = time(() => reduce(state, { type: "Subtick" }));
    const [nextModel, projectMs] = time(() => projectRenderModel(next, model));
    const [, syncMs] = time(() => sync.apply(nextModel));
    (next.tick !== tickBefore ? settle : regular).push(subtickMs);
    projectIncremental.push(projectMs);
    syncIncremental.push(syncMs);
    frames.push(subtickMs + projectMs + syncMs);
    state = next;
    model = nextModel;
  }
  sync.dispose();

  // Whole-month `tick()` for comparison.
  const fullTick: number[] = [];
  let monthState: GameState = initial;
  for (let i = 0; i < 3; i += 1) {
    const [next, ms] = time(() => tick(monthState));
    fullTick.push(ms);
    monthState = next;
  }

  const subtickStats = stats(regular);
  const frameStats = stats(frames);
  return {
    scenario,
    racks: actualRacks,
    datacenters: initial.datacenters.length,
    regions: initial.map.regions.length,
    subtick: subtickStats,
    monthlySettleSubtick: stats(settle),
    fullTick: stats(fullTick),
    projectCold: stats(projectCold),
    projectIncremental: stats(projectIncremental),
    syncCold: stats(syncCold),
    syncIncremental: stats(syncIncremental),
    frame: frameStats,
    frameWorstCase: frameStats.max,
    exceedsWorkerThreshold: subtickStats.p95 > WORKER_THRESHOLD_MS,
  };
}

function parseArgs(argv: string[]) {
  const options = {
    racks: DEFAULT_RACK_COUNTS,
    subticks: DEFAULT_SUBTICKS,
    json: false,
    scenarios: ["repair-heavy", "healthy-start"] as Scenario[],
  };
  for (const arg of argv) {
    if (arg === "--json") options.json = true;
    else if (arg.startsWith("--racks=")) options.racks = arg.slice(8).split(",").map(Number).filter(Number.isFinite);
    else if (arg.startsWith("--scenario=")) options.scenarios = [arg.slice(11) as Scenario];
    else if (arg.startsWith("--subticks=")) options.subticks = Math.max(31, Number(arg.slice(11)) || DEFAULT_SUBTICKS);
  }
  return options;
}

const fmt = (value: number) => value.toFixed(2).padStart(8);
const row = (label: string, s: Stats) =>
  `  ${label.padEnd(26)}${fmt(s.mean)}${fmt(s.p50)}${fmt(s.p95)}${fmt(s.max)}   (n=${s.count})`;

function printResult(result: RackCountResult): void {
  console.log(`\n${result.racks} racks (${result.scenario}) · ${result.datacenters} datacenters · ${result.regions} regions`);
  console.log(`  ${"ms".padEnd(26)}${"mean".padStart(8)}${"p50".padStart(8)}${"p95".padStart(8)}${"max".padStart(8)}`);
  console.log(row("subtick (day)", result.subtick));
  console.log(row("subtick (monthly settle)", result.monthlySettleSubtick));
  console.log(row("tick() (30 days)", result.fullTick));
  console.log(row("projectRenderModel cold", result.projectCold));
  console.log(row("projectRenderModel incr.", result.projectIncremental));
  console.log(row("RackSceneSync.apply cold", result.syncCold));
  console.log(row("RackSceneSync.apply incr.", result.syncIncremental));
  console.log(row("frame (sub+proj+sync)", result.frame));
  console.log(`  worker threshold (${WORKER_THRESHOLD_MS} ms, p95 of a day step): ${result.exceedsWorkerThreshold ? "EXCEEDED" : "ok"}`);
}

const options = parseArgs(process.argv.slice(2));
const results: RackCountResult[] = [];
for (const scenario of options.scenarios) {
  for (const racks of options.racks) {
    (globalThis as { gc?: () => void }).gc?.();
    results.push(benchmarkRackCount(racks, options.subticks, scenario));
  }
}

if (options.json) {
  console.log(JSON.stringify({ node: process.version, workerThresholdMs: WORKER_THRESHOLD_MS, results }, null, 2));
} else {
  console.log(`bench:tick — node ${process.version}, ${options.subticks} chained daily subticks per size`);
  for (const result of results) printResult(result);
}
