#!/usr/bin/env node
/**
 * Optimise hand-made GLBs with glTF-Transform (#120).
 *
 *   npm run assets:optimize -w @datacenter-tycoon/web-3d
 *
 * Input:  packages/web-3d/assets-src/**\/*.glb   (exported from Blender with export_blend.py, or downloaded CC0 kits)
 * Output: packages/web-3d/public/models/**\/*.glb
 *
 * The 3D client currently ships NO .glb files (every model is procedural, see src/render), so this is a no-op until the
 * first hand-made piece lands. `@gltf-transform/cli` is deliberately NOT a dependency (it pulls in sharp and native
 * encoders); it is fetched on demand via `npx` when there is something to optimise. Pin the version below.
 *
 * Pipeline per file:  dedup → weld → palette (merge flat-coloured materials into one atlas) → instance → join →
 *                     meshopt compression (decoded by MeshoptDecoder, see the asset loader #95) → textures to WebP/KTX2.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const GLTF_TRANSFORM_CLI = "@gltf-transform/cli@4";
const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, "../..");
const srcDir = join(pkgRoot, "assets-src");
const outDir = join(pkgRoot, "public/models");

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.name.toLowerCase().endsWith(".glb")) yield full;
  }
}

const inputs = existsSync(srcDir) ? [...walk(srcDir)] : [];
if (inputs.length === 0) {
  console.log("assets:optimize — nothing to do (no assets-src/**/*.glb; all current models are procedural).");
  process.exit(0);
}

if (process.argv.includes("--dry-run")) {
  for (const input of inputs) console.log(`would optimise ${relative(pkgRoot, input)}`);
  process.exit(0);
}

let failed = false;
for (const input of inputs) {
  const output = join(outDir, relative(srcDir, input));
  mkdirSync(dirname(output), { recursive: true });
  console.log(`optimise ${relative(pkgRoot, input)} → ${relative(pkgRoot, output)}`);
  const result = spawnSync(
    "npx",
    ["--yes", GLTF_TRANSFORM_CLI, "optimize", input, output, "--compress", "meshopt", "--texture-compress", "webp", "--palette", "true", "--instance", "true", "--join", "true", "--weld", "true"],
    { stdio: "inherit" },
  );
  if (result.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
