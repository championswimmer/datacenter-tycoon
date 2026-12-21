import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const DIST_DIR = path.resolve("dist");
const DIST_ASSETS_DIR = path.join(DIST_DIR, "assets");
const STRICT_MODE = process.argv.includes("--strict");

const BUDGETS = {
  // Largest single JS chunk. Route-level code splitting (#48) took it from ~172.7 kB (when React 19 had pushed the
  // single-bundle budget from 150 to 175 kB, #83) to ~123 kB, so the budget returns to the original 150 kB.
  jsGzipBytes: 150 * 1024,
  cssGzipBytes: 30 * 1024,
  imageBytes: 1100 * 1024,
  // Initial load (#48): what index.html pulls in before the start screen shows (entry script + its static imports +
  // stylesheets); lazy route/dialog chunks are excluded. ~15 % above the measured size when set.
  initialJsGzipBytes: 140 * 1024,
  initialCssGzipBytes: 18 * 1024,
};

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(2)} kB`;
  }
  return `${bytes} B`;
}

function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const resolved = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return listFiles(resolved);
    }
    return [resolved];
  });
}

function gzipSize(filePath) {
  return zlib.gzipSync(fs.readFileSync(filePath)).byteLength;
}

/**
 * Files the browser fetches before first paint: the scripts / modulepreloads / stylesheets `index.html` references, plus
 * every chunk those scripts import statically. Dynamic `import()` targets (the lazy chunks) are not followed.
 */
function initialLoadFiles() {
  const indexPath = path.join(DIST_DIR, "index.html");
  if (!fs.existsSync(indexPath)) {
    return [];
  }
  const html = fs.readFileSync(indexPath, "utf8");
  const refs = [...html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="([^"]+)"[^>]*>/g)]
    .filter((match) => !/rel="(?:icon|apple-touch-icon|manifest|canonical|alternate)"/.test(match[0]))
    .map((match) => match[1]);
  const seen = new Set();
  const queue = refs
    .filter((ref) => /\.(?:js|css)$/.test(ref))
    .map((ref) => path.join(DIST_DIR, ref.replace(/^\//, "")));
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file) || !fs.existsSync(file)) {
      continue;
    }
    seen.add(file);
    if (file.endsWith(".js")) {
      const code = fs.readFileSync(file, "utf8");
      // Static imports only: `import"./x.js"`, `import{a}from"./x.js"`, `export*from"./x.js"`; never `import("./x.js")`.
      for (const match of code.matchAll(/(?:\bimport|\bexport)\s*(?:[\w*${}\s,]*?\bfrom\s*)?"(\.[^"]+\.js)"/g)) {
        queue.push(path.resolve(path.dirname(file), match[1]));
      }
    }
  }
  return [...seen];
}

function sumGzip(files) {
  return files.reduce((total, filePath) => total + gzipSize(filePath), 0);
}

function selectLargest(files) {
  if (files.length === 0) {
    return null;
  }
  return files
    .map((filePath) => ({
      file: path.relative(process.cwd(), filePath),
      rawBytes: fs.statSync(filePath).size,
      gzipBytes: gzipSize(filePath),
    }))
    .sort((a, b) => b.rawBytes - a.rawBytes)[0];
}

if (!fs.existsSync(DIST_ASSETS_DIR)) {
  console.error(`[perf-budgets] Missing build output at ${DIST_ASSETS_DIR}. Run \`npm run build -w @datacenter-tycoon/web\` first.`);
  process.exit(1);
}

const files = listFiles(DIST_ASSETS_DIR);
const jsAsset = selectLargest(files.filter((file) => file.endsWith(".js")));
const cssAsset = selectLargest(files.filter((file) => file.endsWith(".css")));
const imageAsset = selectLargest(files.filter((file) => /\.(png|jpe?g|webp|gif|svg)$/i.test(file)));

const checks = [
  jsAsset && {
    label: "Largest JS asset (gzip)",
    file: jsAsset.file,
    actualBytes: jsAsset.gzipBytes,
    budgetBytes: BUDGETS.jsGzipBytes,
  },
  cssAsset && {
    label: "Largest CSS asset (gzip)",
    file: cssAsset.file,
    actualBytes: cssAsset.gzipBytes,
    budgetBytes: BUDGETS.cssGzipBytes,
  },
  imageAsset && {
    label: "Largest image asset (raw)",
    file: imageAsset.file,
    actualBytes: imageAsset.rawBytes,
    budgetBytes: BUDGETS.imageBytes,
  },
].filter(Boolean);

const initialFiles = initialLoadFiles();
const initialJs = initialFiles.filter((file) => file.endsWith(".js"));
const initialCss = initialFiles.filter((file) => file.endsWith(".css"));
if (initialJs.length > 0) {
  checks.push({
    label: "Initial-load JS (gzip, entry + static imports)",
    file: initialJs.map((file) => path.relative(process.cwd(), file)).join(", "),
    actualBytes: sumGzip(initialJs),
    budgetBytes: BUDGETS.initialJsGzipBytes,
  });
}
if (initialCss.length > 0) {
  checks.push({
    label: "Initial-load CSS (gzip)",
    file: initialCss.map((file) => path.relative(process.cwd(), file)).join(", "),
    actualBytes: sumGzip(initialCss),
    budgetBytes: BUDGETS.initialCssGzipBytes,
  });
}

if (checks.length === 0) {
  console.error("[perf-budgets] No JS/CSS/image assets found in dist/assets.");
  process.exit(1);
}

const rows = checks.map((check) => ({
  budget: check.label,
  file: check.file,
  actual: formatBytes(check.actualBytes),
  target: formatBytes(check.budgetBytes),
  status: check.actualBytes <= check.budgetBytes ? "PASS" : STRICT_MODE ? "FAIL" : "WARN",
}));

console.table(rows);

const failures = checks.filter((check) => check.actualBytes > check.budgetBytes);
if (failures.length > 0) {
  const prefix = STRICT_MODE ? "[perf-budgets] Failing budget(s):" : "[perf-budgets] Warning budget(s) exceeded:";
  console.warn(prefix);
  for (const failure of failures) {
    console.warn(`- ${failure.label}: ${formatBytes(failure.actualBytes)} > ${formatBytes(failure.budgetBytes)} (${failure.file})`);
  }
}

if (STRICT_MODE && failures.length > 0) {
  process.exit(1);
}
