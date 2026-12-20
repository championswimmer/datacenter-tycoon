import { DoubleSide, MeshLambertMaterial, MeshPhysicalMaterial, ShaderLib } from "three";
import { describe, expect, it } from "vitest";
import { patchCutawayShader } from "../scenes/hall/hallCutaway";
import { GLASS_BASE_OPACITY, GLASS_MAX_ALPHA, GLASS_PROGRAM_KEY, createGlassMaterial, glassUniforms, patchGlassShader } from "./glass";
import { getMaterials } from "./materials";

function lambertShader() {
  return {
    uniforms: {} as Record<string, { value: unknown }>,
    vertexShader: ShaderLib.lambert.vertexShader,
    fragmentShader: ShaderLib.lambert.fragmentShader,
  };
}

describe("fake glass material (#151)", () => {
  const glass = getMaterials().glass;

  it("is transparent at 0.2–0.35 opacity without writing depth, so racks stay visible behind it", () => {
    expect(glass.transparent).toBe(true);
    expect(glass.opacity).toBeGreaterThanOrEqual(0.2);
    expect(glass.opacity).toBeLessThanOrEqual(0.35);
    expect(glass.opacity).toBe(GLASS_BASE_OPACITY);
    expect(glass.depthWrite).toBe(false);
    expect(glass.side).toBe(DoubleSide);
  });

  it("is a plain Lambert, not a transmission / physical material (no extra render pass)", () => {
    expect(glass).toBeInstanceOf(MeshLambertMaterial);
    expect(glass).not.toBeInstanceOf(MeshPhysicalMaterial);
    expect((glass as unknown as { transmission?: number }).transmission).toBeUndefined();
  });

  it("caps the fresnel-boosted alpha so a pane never becomes an opaque wall", () => {
    expect(GLASS_MAX_ALPHA).toBeLessThanOrEqual(0.55);
    expect(GLASS_MAX_ALPHA).toBeGreaterThan(GLASS_BASE_OPACITY);
  });

  it("patches three's Lambert shader with fresnel, a sky-gradient reflection and the shared night-glow uniform", () => {
    const shader = lambertShader();
    patchGlassShader(shader);
    expect(shader.fragmentShader).toContain("glassFresnel");
    expect(shader.fragmentShader).toContain("glassSkyColour");
    expect(shader.fragmentShader).toContain("uGlassNightGlow");
    expect(shader.fragmentShader).toContain("#include <opaque_fragment>");
    expect(shader.vertexShader).toContain("vGlassWorld");
    expect(shader.uniforms.uGlassSky).toBe(glassUniforms.uGlassSky);
    expect(shader.uniforms.uGlassNightGlow).toBe(glassUniforms.uGlassNightGlow);
  });

  it("registers the patch on the material and gives it its own program cache key", () => {
    const material = createGlassMaterial(getMaterials().paletteTexture);
    const shader = lambertShader();
    material.onBeforeCompile(shader as never, undefined as never);
    expect(shader.fragmentShader).toContain("glassFresnel");
    expect(material.customProgramCacheKey()).toBe(GLASS_PROGRAM_KEY);
  });

  it("chains after another patch (the hall's cutaway walls keep the glass look)", () => {
    const shader = lambertShader();
    patchCutawayShader(shader, "wall");
    patchGlassShader(shader);
    expect(shader.fragmentShader).toContain("cutBayer4");
    expect(shader.fragmentShader).toContain("glassFresnel");
    expect(shader.vertexShader).toContain("vCutWorld");
    expect(shader.vertexShader).toContain("vGlassWorld");
  });

  it("fails loudly if three's Lambert shader loses a chunk the patch relies on", () => {
    const shader = lambertShader();
    shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", "");
    expect(() => patchGlassShader(shader)).toThrow(/opaque_fragment/);
  });
});
