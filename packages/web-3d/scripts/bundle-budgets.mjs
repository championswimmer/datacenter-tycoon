/**
 * Download budgets for the built 3D client (#157). Reads `dist/` (run `npm run build -w @datacenter-tycoon/web-3d`):
 *
 *   npm run bundle:budgets -w @datacenter-tycoon/web-3d
 *
 * - "Initial" = what the browser fetches before the game screen can show: `index.html`, the entry script and every
 *   module it statically imports (`modulepreload`), stylesheets, and the fonts / images those reference. three.js, R3F,
 *   drei, the post-processing chain, the scenes and the Basis/GLTF decoders are lazy (`import()` from `GameScreen`) and
 *   must never appear here: a check asserts the initial chunks contain no `WebGLRenderer`.
 * - Sizes are *transfer* estimates: gzip for text (js/css/html/wasm/json/svg), raw for already-compressed fonts/images.
 *   Hosts (GitHub Pages) serve gzip; brotli would be smaller still.
 * - Hard budget (issue #157): initial ≤ 8 MB. Tighter regression budgets sit ~15 % above the measured size at the time
 *   they were set; raise them deliberately, in the same PR as the change that needs it.
 *
 * Prints a table and, on CI, a size report to the job summary. Exit 1 on any breach.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const DIST = path.resolve(process.argv.find((a) => a.startsWith("--dist="))?.slice(7) ?? "dist");
const KB = 1024;
const MB = 1024 * KB;

export const BUDGETS = {
  /** Issue #157: the absolute ceiling for the first load on mobile. */
  initialHardBytes: 8 * MB,
  // Regression budgets: measured 2026-12 (initial ≈ 826 kB incl. both banner images and every font subset, JS 158 kB gzip, everything ≈ 1.80 MB incl. world.glb) + ~15 %.
  initialBytes: 940 * KB,
  initialJsBytes: 175 * KB,
  totalBytes: 2_075 * KB,
  /** The largest single lazy chunk (vendor-three today). */
  largestLazyChunkBytes: 335 * KB,
};

const TEXT = /\.(js|mjs|css|html|wasm|json|svg|txt)$/i;
const fmt = (n) => (n >= MB ? `${(n / MB).toFixed(2)} MB` : `${(n / KB).toFixed(1)} kB`);

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}
const transfer = (file) => {
  const buf = fs.readFileSync(file);
  return TEXT.test(file) ? zlib.gzipSync(buf, { level: 9 }).byteLength : buf.byteLength;
};
const rel = (file) => path.relative(DIST, file).split(path.sep).join("/");

if (!fs.existsSync(path.join(DIST, "index.html"))) {
  console.error(`[bundle] ${DIST}/index.html not found. Run \`npm run build -w @datacenter-tycoon/web-3d\` first.`);
  process.exit(1);
}

const all = walk(DIST);
const byRel = new Map(all.map((f) => [rel(f), f]));
const html = fs.readFileSync(path.join(DIST, "index.html"), "utf8");

/** Resolves a URL found in html/js/css (absolute with base, or relative to `from`) to a dist file, if it is one. */
function resolveRef(ref, fromFile) {
  const clean = ref.split(/[?#]/)[0];
  const candidates = [];
  const baseMatch = clean.match(/^\/[^/]+\/(.*)$/); // "/3d/assets/x.js" -> "assets/x.js"
  if (baseMatch) candidates.push(baseMatch[1]);
  if (clean.startsWith("./") || clean.startsWith("../")) candidates.push(rel(path.resolve(path.dirname(fromFile), clean)));
  candidates.push(clean.replace(/^\//, ""));
  return candidates.find((c) => byRel.has(c));
}

const initial = new Set(["index.html"]);
const queue = [];
const add = (file) => {
  if (file && !initial.has(file)) {
    initial.add(file);
    queue.push(file);
  }
};
for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) add(resolveRef(m[1], path.join(DIST, "index.html")));

while (queue.length) {
  const file = queue.shift();
  const abs = byRel.get(file);
  const text = /\.(js|css)$/.test(file) ? fs.readFileSync(abs, "utf8") : "";
  if (file.endsWith(".js")) {
    // Static imports only: `import"./x.js"`, `from"./x.js"`. Dynamic `import("./x.js")` and the `__vite__mapDeps` list are lazy.
    for (const m of text.matchAll(/(?:from|import)\s*"(\.\/[^"]+\.js)"/g)) add(resolveRef(m[1], abs));
    // Fonts / images the entry code references by URL (the banner art on the start screen).
    for (const m of text.matchAll(/"(\/[^"]*assets\/[^"]+\.(?:woff2?|jpe?g|png|webp|svg|gif|avif))"/g)) add(resolveRef(m[1], abs));
  }
  if (file.endsWith(".css")) for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) add(resolveRef(m[1], abs));
}

const rows = all
  .map((f) => ({ file: rel(f), raw: fs.statSync(f).size, bytes: transfer(f), initial: initial.has(rel(f)) }))
  .sort((a, b) => b.bytes - a.bytes);
const sum = (list) => list.reduce((t, r) => t + r.bytes, 0);
const initialRows = rows.filter((r) => r.initial);
const lazyRows = rows.filter((r) => !r.initial);
const initialJs = initialRows.filter((r) => r.file.endsWith(".js"));
const totals = { initial: sum(initialRows), initialJs: sum(initialJs), all: sum(rows), largestLazy: lazyRows.find((r) => r.file.endsWith(".js"))?.bytes ?? 0 };

const failures = [];
const check = (label, actual, budget) => {
  const ok = actual <= budget;
  if (!ok) failures.push(`${label}: ${fmt(actual)} > ${fmt(budget)}`);
  return { label, actual: fmt(actual), budget: fmt(budget), status: ok ? "PASS" : "FAIL" };
};
const checks = [
  check("Initial download (hard, issue #157)", totals.initial, BUDGETS.initialHardBytes),
  check("Initial download (regression)", totals.initial, BUDGETS.initialBytes),
  check("Initial JS (gzip)", totals.initialJs, BUDGETS.initialJsBytes),
  check("Everything in dist", totals.all, BUDGETS.totalBytes),
  check("Largest lazy JS chunk", totals.largestLazy, BUDGETS.largestLazyChunkBytes),
];
// three.js must stay out of the first download.
const leaked = initialJs.filter((r) => /WebGLRenderer/.test(fs.readFileSync(byRel.get(r.file), "utf8")));
for (const r of leaked) failures.push(`three.js (WebGLRenderer) found in initial chunk ${r.file}: keep runtime three imports out of the HUD / start screen`);

console.table(checks);
console.log("Initial files:");
console.table(initialRows.map((r) => ({ file: r.file, raw: fmt(r.raw), transfer: fmt(r.bytes) })));
console.log("Lazy files:");
console.table(lazyRows.map((r) => ({ file: r.file, raw: fmt(r.raw), transfer: fmt(r.bytes) })));

if (process.env.GITHUB_STEP_SUMMARY) {
  const md = [
    "### 3D client download size",
    "",
    "| Budget | Actual | Limit | |",
    "|---|---:|---:|---|",
    ...checks.map((c) => `| ${c.label} | ${c.actual} | ${c.budget} | ${c.status === "PASS" ? "✅" : "❌"} |`),
    "",
    `<details><summary>Files (transfer size: gzip for text, raw for fonts/images)</summary>\n`,
    "| File | Raw | Transfer | Loaded |",
    "|---|---:|---:|---|",
    ...rows.map((r) => `| ${r.file} | ${fmt(r.raw)} | ${fmt(r.bytes)} | ${r.initial ? "initial" : "lazy"} |`),
    "\n</details>\n",
  ].join("\n");
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
}

if (failures.length) {
  console.error("[bundle] budget breach:\n- " + failures.join("\n- "));
  process.exit(1);
}
console.log(`[bundle] initial ${fmt(totals.initial)} (JS ${fmt(totals.initialJs)}), total ${fmt(totals.all)}: all budgets met`);
