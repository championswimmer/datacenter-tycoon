#!/usr/bin/env node
/**
 * Asset size-budget check (#120). Sums the download weight of every model/texture file shipped from
 * `packages/web-3d/public` and exits 1 when it exceeds the budget (default 8 MiB, the initial-download budget of #157).
 *
 *   npm run assets:check -w @datacenter-tycoon/web-3d
 *   ASSET_BUDGET_BYTES=4000000 node scripts/assets/check-size.mjs [dir]
 */
import { readdirSync, statSync, existsSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_BUDGET_BYTES = 8 * 1024 * 1024;
/** Extensions that count toward the budget (models, buffers, textures, transcoders). */
export const ASSET_EXTENSIONS = new Set([".glb", ".gltf", ".bin", ".ktx2", ".basis", ".webp", ".png", ".jpg", ".jpeg", ".hdr", ".wasm"]);

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

/** Pure(ish) budget check: returns the files, the total and whether the budget holds. */
export function checkAssetBudget(dir, budgetBytes = DEFAULT_BUDGET_BYTES) {
  const files = [];
  if (existsSync(dir)) {
    for (const file of walk(dir)) {
      if (!ASSET_EXTENSIONS.has(extname(file).toLowerCase())) continue;
      files.push({ file: relative(dir, file), bytes: statSync(file).size });
    }
  }
  files.sort((a, b) => b.bytes - a.bytes);
  const total = files.reduce((sum, f) => sum + f.bytes, 0);
  return { files, total, budgetBytes, ok: total <= budgetBytes };
}

const fmt = (n) => `${(n / 1024).toFixed(1)} kB`;

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const here = dirname(fileURLToPath(import.meta.url));
  const dir = resolve(process.argv[2] ?? join(here, "../../public"));
  const budget = Number(process.env.ASSET_BUDGET_BYTES ?? DEFAULT_BUDGET_BYTES);
  const result = checkAssetBudget(dir, budget);
  for (const f of result.files.slice(0, 10)) console.log(`  ${fmt(f.bytes).padStart(12)}  ${f.file}`);
  console.log(`${result.files.length} asset file(s), ${fmt(result.total)} of ${fmt(budget)} budget (${((result.total / budget) * 100).toFixed(1)}%)`);
  if (!result.ok) {
    console.error(`Asset budget exceeded by ${fmt(result.total - budget)}. Optimise (npm run assets:optimize) or raise the budget deliberately.`);
    process.exit(1);
  }
}
