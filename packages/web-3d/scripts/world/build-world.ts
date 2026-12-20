/**
 * `npm run world:build -w @datacenter-tycoon/web-3d` — regenerates `public/models/world.glb` from Natural Earth 110m land
 * (`world-atlas`, public domain). The output is committed; CI/runtime never need the TopoJSON.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Topology } from "topojson-specification";
import { buildWorld } from "./buildWorld";
import { writeGlb } from "./glb";
import { CURVE_DROP, LAND_HEIGHT, WORLD_DEPTH, WORLD_WIDTH } from "../../src/scenes/world/mapProjection";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const topologyPath = require.resolve("world-atlas/land-110m.json");
const topology = JSON.parse(readFileSync(topologyPath, "utf8")) as Topology;
const worldAtlasVersion = (JSON.parse(readFileSync(resolve(dirname(topologyPath), "package.json"), "utf8")) as { version: string }).version;

const { mesh, stats, cityPositions } = buildWorld(topology);
const glb = writeGlb({
  name: "world-land",
  ...mesh,
  extras: {
    source: `Natural Earth 110m land via world-atlas@${worldAtlasVersion} (public domain)`,
    worldWidth: WORLD_WIDTH,
    worldDepth: WORLD_DEPTH,
    landHeight: LAND_HEIGHT,
    curveDrop: CURVE_DROP,
  },
});
const out = resolve(here, "../../public/models/world.glb");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, glb);
console.log(`world.glb: ${(glb.byteLength / 1024).toFixed(1)} kB`, stats);
console.log("city positions (world x/z):", cityPositions);
