import { BufferAttribute, BufferGeometry } from "three";
import { describe, expect, it } from "vitest";
import { REGION_CATALOG } from "@datacenter-tycoon/game-logic";
import { swatchUv } from "../../render/palette";
import { buildMountainGeometry, scatterDecor } from "./decor";
import { buildCityGeometry, buildLandmark, layoutCity, PLINTH_RADIUS } from "./landmarks";
import { buildMarkersGeometry, markerPosition, markerSignature, MAX_MARKERS_PER_REGION } from "./markers";
import { buildFarOceanGeometry, buildOceanGeometry } from "./ocean";
import { WORLD_WIDTH, worldCurve } from "./mapProjection";

/** A flat 40×40 land square split in two top triangles painted with one swatch. */
function flatLand(swatch: Parameters<typeof swatchUv>[0]): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array([0, 1, 0, 40, 1, 0, 0, 1, 40, 40, 1, 40]), 3));
  g.setAttribute("normal", new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
  const [u, v] = swatchUv(swatch);
  g.setAttribute("uv", new BufferAttribute(new Float32Array([u, v, u, v, u, v, u, v]), 2));
  g.setIndex([0, 2, 1, 1, 2, 3]);
  return g;
}

describe("world decor (#124)", () => {
  it("plants trees on forest swatches, deterministically, away from exclusions", () => {
    const land = flatLand("leafDark");
    const a = scatterDecor(land, []);
    const b = scatterDecor(land, []);
    const total = (d: typeof a) => d.trees.oak.length + d.trees.pine.length + d.trees.poplar.length;
    expect(total(a)).toBeGreaterThan(150);
    expect(a).toEqual(b);
    expect(a.mountains).toHaveLength(0);
    const excluded = scatterDecor(land, [{ x: 20, z: 20, radius: 100 }]);
    expect(total(excluded)).toBe(0);
  });

  it("raises peaks on mountain swatches and plants nothing on desert or snow", () => {
    expect(scatterDecor(flatLand("concreteDark"), []).mountains.length).toBeGreaterThan(50);
    for (const swatch of ["plasterYellow", "dirt", "white"] as const) {
      const d = scatterDecor(flatLand(swatch), []);
      expect(d.mountains.length + d.trees.oak.length + d.trees.pine.length).toBe(0);
    }
  });

  it("uses pines on boreal swatches", () => {
    const d = scatterDecor(flatLand("grassDark"), []);
    expect(d.trees.pine.length).toBeGreaterThan(100);
    expect(d.trees.oak.length).toBe(0);
  });

  it("builds a small mountain massif", () => {
    const g = buildMountainGeometry();
    g.computeBoundingBox();
    expect(g.boundingBox!.max.y).toBeGreaterThan(3);
    expect(g.getAttribute("position").count).toBeLessThan(200);
  });
});

describe("region sites (#125)", () => {
  it("has a landmark and a city for every catalog region, within the vertex budget", () => {
    for (const id of Object.keys(REGION_CATALOG)) {
      const landmark = buildLandmark(id);
      expect(landmark.height).toBeGreaterThan(3);
      expect(landmark.height).toBeLessThanOrEqual(9.01);
      expect(landmark.geometry.getAttribute("position").count).toBeLessThan(2500);
      const city = buildCityGeometry(id);
      city.computeBoundingBox();
      const box = city.boundingBox!;
      expect(Math.max(Math.abs(box.min.x), box.max.x, Math.abs(box.min.z), box.max.z)).toBeLessThan(PLINTH_RADIUS + 0.5);
    }
    expect(buildLandmark("unknown").height).toBeGreaterThan(0);
  });

  it("lays cities out deterministically and differently per region", () => {
    expect(layoutCity("us_east")).toEqual(layoutCity("us_east"));
    expect(layoutCity("us_east")).not.toEqual(layoutCity("eu_west"));
  });

  it("builds merged datacenter markers on the plinth rim, capped per region", () => {
    expect(buildMarkersGeometry([])).toBeNull();
    const specs = Array.from({ length: 12 }, (_, i) => ({ id: `dc-${i}`, tier: i % 3 }));
    const g = buildMarkersGeometry(specs)!;
    const single = buildMarkersGeometry(specs.slice(0, 1))!.getAttribute("position").count;
    expect(g.getAttribute("position").count).toBe(single * MAX_MARKERS_PER_REGION);
    expect(markerSignature(specs).split("|")).toHaveLength(MAX_MARKERS_PER_REGION);
    const { x, z } = markerPosition(2, 5);
    expect(Math.hypot(x, z)).toBeLessThan(PLINTH_RADIUS);
  });
});

describe("ocean", () => {
  it("is curved like the land and meets the flat far plane", () => {
    const inner = buildOceanGeometry();
    const far = buildFarOceanGeometry();
    inner.computeBoundingBox();
    far.computeBoundingBox();
    expect(inner.boundingBox!.max.y).toBeGreaterThan(-0.05);
    expect(inner.boundingBox!.max.y).toBeLessThanOrEqual(0);
    expect(inner.boundingBox!.min.y).toBeLessThan(-3);
    expect(far.boundingBox!.max.y).toBeCloseTo(worldCurve(WORLD_WIDTH, 1e6), 6);
    expect(Math.abs(worldCurve(0, 0))).toBe(0);
    expect(worldCurve(WORLD_WIDTH / 2, 60)).toBeCloseTo(-4, 6);
  });
});
