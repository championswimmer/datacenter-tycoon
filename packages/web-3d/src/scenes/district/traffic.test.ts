import { describe, expect, it } from "vitest";
import { regionGridFor } from "../../testing/gameStates";
import { LOT_TILES, generateDistrict } from "./districtGenerator";
import { createSteam, PUFFS_PER_EMITTER } from "./steam";
import { createTraffic, findRoadLoops, patchTrafficShader, planTraffic } from "./traffic";

const district = generateDistrict(5, "eu_central", regionGridFor(5, "eu_central"));

describe("traffic (#133)", () => {
  it("finds closed road loops on the grid lines, around one or two lots, nearest the middle first", () => {
    const loops = findRoadLoops(district);
    expect(loops.length).toBeGreaterThanOrEqual(3);
    const dist = loops.map((l) => Math.hypot(l.cx, l.cz));
    expect([...dist].sort((a, b) => a - b)).toEqual(dist);
    const { rows, cols } = district.gridLines;
    expect(loops).toHaveLength(((rows.length - 1) + (rows.length - 2)) * ((cols.length - 1) + (cols.length - 2)));
    for (const l of loops) {
      expect(l.hx).toBeGreaterThanOrEqual((LOT_TILES.w + 1) * district.tile / 2);
      expect(l.hz).toBeGreaterThanOrEqual((LOT_TILES.h + 1) * district.tile / 2);
    }
  });

  it("plans the same fleet for the same seed, on right-hand lanes", () => {
    const loops = findRoadLoops(district);
    const a = planTraffic(district.seed, loops);
    expect(planTraffic(district.seed, loops)).toEqual(a);
    expect(planTraffic(district.seed + 1, loops)).not.toEqual(a);
    expect(a.length).toBeGreaterThanOrEqual(40);
    expect(a.length).toBeLessThanOrEqual(14 * 12);
    for (const v of a) {
      const base = loops.find((l) => l.cx === v.loop.cx && l.cz === v.loop.cz)!;
      expect(v.dir === 1 ? v.loop.hx < base.hx : v.loop.hx > base.hx).toBe(true);
    }
  });

  it("is GPU driven: one instanced draw per vehicle kind, no per-frame instance writes", () => {
    const traffic = createTraffic(planTraffic(district.seed, findRoadLoops(district)));
    expect(traffic.meshes.length).toBeLessThanOrEqual(6);
    expect(traffic.meshes.reduce((n, m) => n + m.count, 0)).toBe(traffic.count);
    const version = traffic.meshes.map((m) => m.instanceMatrix.version);
    traffic.setTime(12.5);
    expect(traffic.meshes.map((m) => m.instanceMatrix.version)).toEqual(version);
    for (const m of traffic.meshes) expect(m.geometry.getAttribute("aMotion").count).toBe(m.count);
    traffic.dispose();
  });

  it("patches the three.js vertex shader", () => {
    const shader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: "#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>",
    };
    const time = { value: 0 };
    patchTrafficShader(shader, time);
    expect(shader.uniforms.uTime).toBe(time);
    expect(shader.vertexShader).toContain("aLoop");
    expect(shader.vertexShader).toContain("rotDir( transformed.xz");
    expect(() => patchTrafficShader({ uniforms: {}, vertexShader: "" }, time)).toThrow(/missing chunk/);
  });
});

describe("steam (#133)", () => {
  it("is one draw call with a fixed number of puffs per emitter", () => {
    const steam = createSteam(1, [{ x: 0, y: 24, z: 0 }, { x: 30, y: 11, z: 5 }]);
    expect(steam.count).toBe(2 * PUFFS_PER_EMITTER);
    expect(steam.mesh.geometry.getAttribute("aOrigin").count).toBe(steam.count);
    expect(steam.bounds.containsPoint(steam.bounds.getCenter(steam.bounds.min.clone()))).toBe(true);
    steam.setTime(3);
    expect((steam.mesh.material as unknown as { uniforms: { uTime: { value: number } } }).uniforms.uTime.value).toBe(3);
    steam.dispose();
  });
});
