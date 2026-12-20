import { ShaderLib } from "three";
import { describe, expect, it } from "vitest";
import { getMaterialRegistry, getMaterials } from "../../render/materials";
import { buildShell } from "../../render/shells";
import {
  WALL_SILL_HEIGHT,
  applyCutawayMaterials,
  bayer4,
  configureCutaway,
  getHallCutawayMaterials,
  hallCutawayUniforms,
  isDithered,
  patchCutawayShader,
  roofVisibility,
  toCameraForYaw,
  wallFacing,
  wallFade,
} from "./hallCutaway";

describe("cutaway maths (#137)", () => {
  it("walls facing the camera are cut, walls turned away are not, for every rig yaw", () => {
    const outward = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] } as const;
    for (const steps of [0, 1, 2, 3]) {
      const yaw = 45 + steps * 90;
      const toCamera = toCameraForYaw(yaw);
      const facing = Object.values(outward).map((o) => wallFacing(o, toCamera));
      // exactly two adjacent walls face a diagonal camera, the other two are intact
      expect(facing.filter((f) => f === 1)).toHaveLength(2);
      expect(facing.filter((f) => f === 0)).toHaveLength(2);
    }
    // default yaw (index 0): camera sits south-east → south and east walls are cut
    const toCamera = toCameraForYaw(45);
    expect(wallFacing(outward.south, toCamera)).toBe(1);
    expect(wallFacing(outward.east, toCamera)).toBe(1);
    expect(wallFacing(outward.north, toCamera)).toBe(0);
  });

  it("cut walls dissolve above the sill and keep their foot", () => {
    expect(wallFade(1, 0.2)).toBe(0);
    expect(wallFade(1, WALL_SILL_HEIGHT)).toBeCloseTo(1, 9);
    expect(wallFade(1, WALL_SILL_HEIGHT - 0.2)).toBeGreaterThan(0);
    expect(wallFade(0, 5)).toBe(0);
  });

  it("dithering is a stable 4×4 pattern whose coverage tracks the fade", () => {
    const values = new Set<number>();
    for (let y = 0; y < 4; y += 1) for (let x = 0; x < 4; x += 1) values.add(bayer4(x, y));
    expect(values.size).toBe(16);
    expect(Math.max(...values)).toBeLessThan(1);
    expect(Math.min(...values)).toBe(0);
    const coverage = (fade: number): number => {
      let n = 0;
      for (let y = 0; y < 4; y += 1) for (let x = 0; x < 4; x += 1) if (isDithered(fade, x, y)) n += 1;
      return n / 16;
    };
    expect(coverage(0)).toBe(0);
    expect(coverage(1)).toBe(1);
    expect(coverage(0.5)).toBeCloseTo(0.5, 1);
  });

  it("the roof is hidden when zoomed in and returns as the camera pulls away", () => {
    expect(roofVisibility(30, 80, 100)).toBe(0);
    expect(roofVisibility(90, 80, 100)).toBeGreaterThan(0);
    expect(roofVisibility(120, 80, 100)).toBe(1);
  });
});

describe("cutaway materials", () => {
  const source = (): { uniforms: Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string } => ({
    uniforms: {},
    vertexShader: ShaderLib.lambert.vertexShader,
    fragmentShader: ShaderLib.lambert.fragmentShader,
  });

  it("patches three's Lambert shader for every mode and shares the uniforms", () => {
    for (const mode of ["wall", "post", "roof"] as const) {
      const shader = source();
      patchCutawayShader(shader, mode);
      expect(shader.uniforms.uWallCut).toBe(hallCutawayUniforms.uWallCut);
      expect(shader.fragmentShader).toContain("discard");
      expect(shader.fragmentShader).toContain("cutBayer4");
      expect(shader.vertexShader).toContain("vCutWorld");
    }
    const wall = source();
    patchCutawayShader(wall, "wall");
    expect(wall.fragmentShader).toContain("viewMatrix");
    const roof = source();
    patchCutawayShader(roof, "roof");
    expect(roof.fragmentShader).toContain("cameraPosition");
  });

  it("fails loudly when a chunk is missing (three upgrade guard)", () => {
    expect(() => patchCutawayShader({ uniforms: {}, vertexShader: "", fragmentShader: "" }, "wall")).toThrow(/missing chunk/);
  });

  it("applies registered, shared materials to walls, posts and roof only", () => {
    const shell = buildShell({ style: "warehouse", rows: 4, positionsPerRow: 10 });
    const materials = getHallCutawayMaterials();
    applyCutawayMaterials(shell, materials);
    const registry = getMaterialRegistry();
    for (const m of Object.values(materials)) {
      expect(registry.has(m)).toBe(true);
      expect(m.userData.shared).toBe(true);
    }
    const used = new Set<unknown>();
    for (const side of Object.values(shell.walls)) side.traverse((o) => { if ((o as { isMesh?: boolean }).isMesh) used.add((o as unknown as { material: unknown }).material); });
    expect(used.has(materials.wall)).toBe(true);
    expect(used.has(materials.glass)).toBe(true);
    expect(used.has(getMaterials().palette)).toBe(false);
    let roofUsesCutaway = false;
    shell.roof.traverse((o) => { if ((o as unknown as { material?: unknown }).material === materials.roof) roofUsesCutaway = true; });
    expect(roofUsesCutaway).toBe(true);
    let floorKept = false;
    shell.frame.traverse((o) => { if (o.name === "floor" && (o as unknown as { material: unknown }).material === getMaterials().palette) floorKept = true; });
    expect(floorKept).toBe(true);
  });

  it("configures the roof fade from the camera bounds", () => {
    configureCutaway({ maxDistance: 100, wallHeight: 4.4 });
    expect(hallCutawayUniforms.uRoofFade.value.x).toBeLessThan(hallCutawayUniforms.uRoofFade.value.y);
    expect(hallCutawayUniforms.uRoofFade.value.y).toBeLessThanOrEqual(100);
    expect(hallCutawayUniforms.uHallCenter.value.y).toBeCloseTo(2.2);
  });
});
