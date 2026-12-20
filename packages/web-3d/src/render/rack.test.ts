import { describe, expect, it } from "vitest";
import { Color, InstancedBufferAttribute, Matrix4, ShaderLib, Vector3 } from "three";
import {
  buildRackGeometry,
  createRackInstancedMaterial,
  createRackInstancedMesh,
  getRackGeometry,
  getRackMaterial,
  patchRackShader,
  rackLedColor,
  rackUniforms,
  setRackInstance,
  setRackOverlay,
  setRackTime,
} from "./rack";
import {
  RACK_DEPTH,
  RACK_HEIGHT_CLASSES,
  RACK_WIDTH_BY_CLASS,
  rackHeightWorld,
  type RackWidthClass,
} from "./rackFormFactor";
import { countDrawCallsByMaterial, disposeSharedMaterials, getMaterialRegistry } from "./materials";
import { groupOf } from "./geo";

describe("rack geometry (#106)", () => {
  it.each(RACK_HEIGHT_CLASSES)("%iU geometry matches requested dimensions", (u) => {
    const g = getRackGeometry(u, "standard");
    g.computeBoundingBox();
    const size = g.boundingBox!.getSize(new Vector3());
    expect(size.y).toBeCloseTo(rackHeightWorld(u) , 1);
    expect(size.x).toBeGreaterThanOrEqual(RACK_WIDTH_BY_CLASS.standard);
    expect(size.x).toBeLessThan(RACK_WIDTH_BY_CLASS.standard + 0.1);
    expect(size.z).toBeGreaterThanOrEqual(RACK_DEPTH);
    expect(size.z).toBeLessThan(RACK_DEPTH + 0.1);
    expect(g.boundingBox!.min.y).toBeCloseTo(0, 5);
  });

  it("width classes change only the width", () => {
    const widths = (["narrow", "standard", "wide"] as RackWidthClass[]).map((w) => {
      const g = buildRackGeometry(24, w);
      g.computeBoundingBox();
      return g.boundingBox!.max.x - g.boundingBox!.min.x;
    });
    expect(widths[0]!).toBeLessThan(widths[1]!);
    expect(widths[1]!).toBeLessThan(widths[2]!);
  });

  it("is cheap enough to instance thousands of times (<= 200 triangles) and grows with height", () => {
    const tris = RACK_HEIGHT_CLASSES.map((u) => (getRackGeometry(u).index!.count) / 3);
    for (const t of tris) expect(t).toBeLessThanOrEqual(200);
    expect([...tris].sort((a, b) => a - b)).toEqual(tris);
  });

  it("is one shared geometry per height class and deterministic", () => {
    expect(getRackGeometry(42)).toBe(getRackGeometry(42));
    expect(getRackGeometry(42)).not.toBe(getRackGeometry(24));
    const a = buildRackGeometry(24).getAttribute("position").array;
    const b = buildRackGeometry(24).getAttribute("position").array;
    expect(Array.from(a)).toEqual(Array.from(b));
    // snaps unknown heights to a class
    expect(getRackGeometry(40)).toBe(getRackGeometry(42));
  });

  it("carries LED mask/phase attributes with both LED and body vertices", () => {
    const g = getRackGeometry(42);
    const mask = g.getAttribute("ledMask");
    let leds = 0;
    for (let i = 0; i < mask.count; i += 1) leds += mask.getX(i);
    expect(leds).toBeGreaterThan(0);
    expect(leds).toBeLessThan(mask.count);
    expect(g.getAttribute("ledPhase").count).toBe(mask.count);
  });

  it("LED colours per kind are distinct and tier 0 is dimmer", () => {
    const hexes = (["compute", "memory", "storage", "gpu"] as const).map((k) => rackLedColor(k, 1).getHex());
    expect(new Set(hexes).size).toBe(4);
    expect(rackLedColor("compute", 0).r).toBeLessThan(rackLedColor("compute", 1).r);
  });
});

describe("rack material and instancing (#106)", () => {
  it("patches three's lambert shader with blink, health and overlay hooks", () => {
    const shader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: ShaderLib.lambert.vertexShader,
      fragmentShader: ShaderLib.lambert.fragmentShader,
    };
    patchRackShader(shader);
    expect(shader.uniforms.uTime).toBe(rackUniforms.uTime);
    expect(shader.vertexShader).toContain("attribute float rackPhase");
    expect(shader.vertexShader).toContain("attribute vec3 overlayColor");
    expect(shader.vertexShader).toContain("attribute float overlayMix");
    expect(shader.vertexShader).toContain("attribute float rackHealth");
    expect(shader.fragmentShader).toContain("uTime");
    expect(shader.fragmentShader).toContain("totalEmissiveRadiance +=");
    // instance colour must no longer tint the whole body
    expect(shader.fragmentShader).not.toContain("#include <color_fragment>");
  });

  it("throws loudly when a chunk is missing (three upgrade guard)", () => {
    expect(() => patchRackShader({ uniforms: {}, vertexShader: "", fragmentShader: "" })).toThrow(/missing chunk/);
  });

  it("onBeforeCompile hook is installed and the time uniform is shared", () => {
    const m = createRackInstancedMaterial();
    const shader = { uniforms: {}, vertexShader: ShaderLib.lambert.vertexShader, fragmentShader: ShaderLib.lambert.fragmentShader };
    m.onBeforeCompile(shader as never, null as never);
    setRackTime(12.5);
    expect((shader.uniforms as { uTime: { value: number } }).uTime.value).toBe(12.5);
  });

  it("the shared rack material is registered once and used by every height class", () => {
    disposeSharedMaterials();
    const mat = getRackMaterial();
    expect(getRackMaterial()).toBe(mat);
    expect(getMaterialRegistry().has(mat)).toBe(true);
    const meshes = RACK_HEIGHT_CLASSES.map((u) => createRackInstancedMesh(u, 100));
    for (const m of meshes) expect(m.material).toBe(mat);
    for (const m of meshes) m.count = 100;
    const report = countDrawCallsByMaterial(groupOf("racks", ...meshes));
    expect(report.total).toBe(4);
    expect(report.materialCount).toBe(1);
  });

  it("instance meshes share vertex buffers but own per-instance attributes", () => {
    const a = createRackInstancedMesh(42, 8);
    const b = createRackInstancedMesh(42, 16);
    expect(a.geometry.getAttribute("position")).toBe(b.geometry.getAttribute("position"));
    expect(a.geometry.index).toBe(b.geometry.index);
    expect(a.geometry.getAttribute("rackPhase")).not.toBe(b.geometry.getAttribute("rackPhase"));
    expect(a.geometry.getAttribute("rackPhase")).toBeInstanceOf(InstancedBufferAttribute);
    expect(a.geometry.getAttribute("rackPhase").count).toBe(8);
    expect(a.instanceColor).not.toBeNull();
  });

  it("writes LED colour, phase, repairing health and overlay per instance", () => {
    const mesh = createRackInstancedMesh(24, 4);
    mesh.count = 2;
    mesh.setMatrixAt(1, new Matrix4().makeTranslation(2, 0, 0));
    setRackInstance(mesh, 1, { led: rackLedColor("gpu"), phase: 0.25, repairing: true, overlayColor: new Color("#ff0000"), overlayMix: 0.5 });
    const g = mesh.geometry;
    expect(g.getAttribute("rackPhase").getX(1)).toBeCloseTo(0.25);
    expect(g.getAttribute("rackHealth").getX(1)).toBe(1);
    expect(g.getAttribute("overlayMix").getX(1)).toBeCloseTo(0.5);
    expect(g.getAttribute("overlayColor").getX(1)).toBeCloseTo(new Color("#ff0000").r);
    expect(mesh.instanceColor!.getX(1)).toBeCloseTo(rackLedColor("gpu").r);
    setRackInstance(mesh, 1, { led: rackLedColor("gpu") });
    expect(g.getAttribute("rackHealth").getX(1)).toBe(0);
    setRackOverlay(mesh, 1, null, 0);
    expect(g.getAttribute("overlayMix").getX(1)).toBe(0);
  });
});
