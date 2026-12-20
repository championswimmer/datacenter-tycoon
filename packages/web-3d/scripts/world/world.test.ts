import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { REGION_CATALOG } from "@datacenter-tycoon/game-logic";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Mesh } from "three";
import type { Topology } from "topojson-specification";
import { describe, expect, it } from "vitest";
import { lonLatToMapPx, mapPxToLonLat, pctToWorld, WORLD_DEPTH, WORLD_WIDTH } from "../../src/scenes/world/mapProjection";
import { classifyBiome } from "./biomes";
import { buildWorld, createRegionWarp, regionPinWorld } from "./buildWorld";
import { REGION_CITIES } from "./cities";
import { writeGlb } from "./glb";
import { refine, signedArea, simplifyRing, type Pt } from "./polygons";
import { createWarp, solveLinear } from "./warp";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const topology = JSON.parse(readFileSync(require.resolve("world-atlas/land-110m.json"), "utf8")) as Topology;
const GLB_PATH = resolve(here, "../../public/models/world.glb");

describe("map projection (#124)", () => {
  it("round-trips lon/lat through the 2D map's pixel space", () => {
    const px = lonLatToMapPx(-77.49, 39.04);
    const back = mapPxToLonLat(px.x, px.y);
    expect(back.lon).toBeCloseTo(-77.49, 6);
    expect(back.lat).toBeCloseTo(39.04, 6);
  });

  it("puts the percent coordinates on the ground rectangle", () => {
    expect(pctToWorld(50, 50)).toEqual({ x: 0, z: 0 });
    expect(pctToWorld(0, 0)).toEqual({ x: -WORLD_WIDTH / 2, z: -WORLD_DEPTH / 2 });
    expect(pctToWorld(100, 100)).toEqual({ x: WORLD_WIDTH / 2, z: WORLD_DEPTH / 2 });
  });
});

describe("region warp (#124)", () => {
  it("covers all eight catalog regions", () => {
    expect(Object.keys(REGION_CITIES).sort()).toEqual(Object.keys(REGION_CATALOG).sort());
  });

  it("lands every region city exactly on its Region.coordinates pin", () => {
    const warp = createRegionWarp();
    for (const [id, city] of Object.entries(REGION_CITIES)) {
      const p = lonLatToMapPx(city.lon, city.lat);
      const [x, y] = warp(p.x, p.y);
      const { coordinates } = REGION_CATALOG[id]!;
      expect(x / 10).toBeCloseTo(coordinates.x, 4);
      expect(y / 5).toBeCloseTo(coordinates.y, 4);
    }
  });

  it("leaves far-away points alone and solves linear systems", () => {
    const warp = createWarp([{ from: { x: 0, y: 0 }, to: { x: 10, y: 0 } }], 20);
    expect(warp(0, 0)).toEqual([10, 0]);
    const [fx] = warp(400, 400);
    expect(fx).toBeCloseTo(400, 6);
    expect(solveLinear([[2, 0], [0, 4]], [2, 8])).toEqual([1, 2]);
    expect(() => solveLinear([[0, 0], [0, 0]], [1, 1])).toThrow();
  });
});

describe("polygon helpers", () => {
  const square: Pt[] = [[0, 0], [10, 0], [10, 10], [0, 10]];

  it("computes signed areas and simplifies collinear points", () => {
    expect(signedArea(square)).toBe(100);
    expect(signedArea([...square].reverse())).toBe(-100);
    const noisy: Pt[] = [[0, 0], [5, 0.01], [10, 0], [10, 5], [10, 10], [5, 10.01], [0, 10], [0, 5]];
    expect(simplifyRing(noisy, 0.5)).toHaveLength(4);
  });

  it("refines conforming: area is conserved and no edge stays long", () => {
    const mesh = refine({ vertices: [[0, 0], [16, 0], [0, 16], [16, 16]], triangles: [[0, 1, 2], [1, 3, 2]] }, 5);
    const area = mesh.triangles.reduce((sum, [a, b, c]) => {
      const [pa, pb, pc] = [mesh.vertices[a]!, mesh.vertices[b]!, mesh.vertices[c]!];
      return sum + Math.abs((pb[0] - pa[0]) * (pc[1] - pa[1]) - (pc[0] - pa[0]) * (pb[1] - pa[1])) / 2;
    }, 0);
    expect(area).toBeCloseTo(256, 6);
    for (const [a, b, c] of mesh.triangles) {
      for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
        const p = mesh.vertices[u]!;
        const q = mesh.vertices[v]!;
        expect(Math.hypot(p[0] - q[0], p[1] - q[1])).toBeLessThanOrEqual(5 + 1e-9);
      }
    }
  });
});

describe("biomes", () => {
  it("classifies a few landmarks", () => {
    expect(classifyBiome(20, 25)).toBe("desert"); // Sahara
    expect(classifyBiome(-60, 75)).toBe("snow"); // Greenland
    expect(classifyBiome(-62, -5)).toBe("tropical"); // Amazon
    expect(classifyBiome(-70, -30)).toBe("mountain"); // Andes
    expect(classifyBiome(2, 47)).toBe("temperate"); // France
  });
});

describe("world mesh build (#124)", () => {
  const built = buildWorld(topology);

  it("is deterministic", () => {
    const again = buildWorld(topology);
    expect(Buffer.from(again.mesh.positions.buffer).equals(Buffer.from(built.mesh.positions.buffer))).toBe(true);
    expect(again.mesh.indices).toEqual(built.mesh.indices);
  });

  it("keeps every region pin on land at its warped city position", () => {
    for (const id of Object.keys(REGION_CITIES)) {
      expect(built.cityPositions[id]!.x).toBeCloseTo(regionPinWorld(id).x, 3);
      expect(built.cityPositions[id]!.z).toBeCloseTo(regionPinWorld(id).z, 3);
    }
  });

  it("produces a modest, well-formed mesh inside the map rectangle", () => {
    const { positions, indices, normals, uvs } = built.mesh;
    expect(positions.length / 3).toBe(normals.length / 3);
    expect(positions.length / 3).toBe(uvs.length / 2);
    for (const index of indices) expect(index).toBeLessThan(positions.length / 3);
    let minX = Infinity;
    let maxX = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      minX = Math.min(minX, positions[i]!);
      maxX = Math.max(maxX, positions[i]!);
    }
    expect(minX).toBeGreaterThan(-WORLD_WIDTH / 2 - 25);
    expect(maxX).toBeLessThan(WORLD_WIDTH / 2 + 25);
    expect(built.stats.polygons).toBeGreaterThan(20);
  });

  it("round-trips through a GLB that GLTFLoader parses", async () => {
    const glb = writeGlb({ name: "world-land", ...built.mesh });
    const gltf = await new Promise<{ scene: { children: Mesh[] } }>((ok, fail) =>
      new GLTFLoader().parse(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer, "", ok as never, fail),
    );
    const mesh = gltf.scene.children[0]!;
    expect(mesh.geometry.getAttribute("position").count).toBe(built.mesh.positions.length / 3);
    expect(mesh.geometry.getIndex()!.count).toBe(built.mesh.indices.length);
    expect(mesh.geometry.getAttribute("normal").getY(0)).toBeCloseTo(built.mesh.normals[1]! / 127, 2);
  });
});

describe("committed world.glb asset (#124)", () => {
  it("stays under 300 kB", () => {
    expect(statSync(GLB_PATH).size).toBeLessThan(300 * 1024);
  });

  it("matches what the build script produces (regenerate with `npm run world:build`)", () => {
    const built = buildWorld(topology);
    const glb = writeGlb({
      name: "world-land",
      ...built.mesh,
      extras: {
        source: "Natural Earth 110m land via world-atlas@" + (JSON.parse(readFileSync(resolve(dirname(require.resolve("world-atlas/land-110m.json")), "package.json"), "utf8")) as { version: string }).version + " (public domain)",
        worldWidth: WORLD_WIDTH,
        worldDepth: WORLD_DEPTH,
        landHeight: 1.2,
        curveDrop: 4,
      },
    });
    expect(readFileSync(GLB_PATH).equals(Buffer.from(glb))).toBe(true);
  });
});
