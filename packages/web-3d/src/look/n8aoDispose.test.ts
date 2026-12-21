import { describe, expect, it, vi } from "vitest";
import { patchN8aoDispose, releaseN8aoResources } from "./n8aoDispose";

const texture = (name: string) => ({ name, dispose: vi.fn() });
const target = (name: string, withDepth = false) => ({
  texture: texture(`${name}.texture`),
  depthTexture: withDepth ? texture(`${name}.depth`) : null,
  dispose: vi.fn(),
});
const quad = (uniforms: Record<string, { value: unknown }>) => ({ material: { uniforms, dispose: vi.fn() } });

function fakePass() {
  const transparency = target("transparency", true);
  const output = target("output");
  const shared = { compositer: undefined as unknown };
  // N8AO shares one uniforms object between the materials of every pass it builds.
  const uniforms: Record<string, { value: unknown }> = {
    transparencyDWTrueDepth: { value: transparency.depthTexture },
    tDiffuse: { value: output.texture },
    sceneDepth: { value: "composer-depth-texture" },
    near: { value: 0.5 },
  };
  const compositer = quad(uniforms);
  shared.compositer = compositer;
  const atlasQuad = quad({});
  const atlas = { target: target("atlas"), quad: atlasQuad, releaseTarget: vi.fn() };
  const bluenoise = texture("bluenoise");
  const renderer = { dispose: vi.fn() };
  const baseDispose = vi.fn();
  const pass = {
    effectCompositerQuad: compositer,
    transparencyRenderTargetDWTrue: transparency,
    outputTargetInternal: output,
    depthMipAtlas: atlas,
    bluenoise,
    renderer,
    dispose: baseDispose,
  };
  return { pass, uniforms, compositer, transparency, output, atlas, atlasQuad, bluenoise, renderer, baseDispose };
}

describe("N8AO disposal (leak: one texture per camera swap)", () => {
  it("frees the atlas target, the render targets with their depth textures, the noise texture and the quad materials", () => {
    const { pass, transparency, output, atlas, atlasQuad, bluenoise, compositer } = fakePass();
    releaseN8aoResources(pass);
    expect(atlas.releaseTarget).toHaveBeenCalledTimes(1);
    expect(transparency.depthTexture?.dispose).toHaveBeenCalledTimes(1);
    expect(transparency.dispose).toHaveBeenCalledTimes(1);
    expect(output.dispose).toHaveBeenCalledTimes(1);
    expect(bluenoise.dispose).toHaveBeenCalledTimes(1);
    expect(compositer.material.dispose).toHaveBeenCalledTimes(1);
    expect(atlasQuad.material.dispose).toHaveBeenCalledTimes(1);
  });

  it("clears the shared uniforms that still point at its textures (the next pass would re-upload them), and only those", () => {
    const { pass, uniforms } = fakePass();
    releaseN8aoResources(pass);
    expect(uniforms.transparencyDWTrueDepth?.value).toBeNull();
    expect(uniforms.tDiffuse?.value).toBeNull();
    expect(uniforms.sceneDepth?.value).toBe("composer-depth-texture");
    expect(uniforms.near?.value).toBe(0.5);
  });

  it("never disposes what it does not own (the renderer)", () => {
    const { pass, renderer } = fakePass();
    releaseN8aoResources(pass);
    expect(renderer.dispose).not.toHaveBeenCalled();
  });

  it("patched dispose releases the helpers first, then runs the original dispose", () => {
    const { pass, atlas, baseDispose } = fakePass();
    const order: string[] = [];
    atlas.releaseTarget.mockImplementation(() => order.push("release"));
    baseDispose.mockImplementation(() => order.push("base"));
    patchN8aoDispose(pass);
    pass.dispose();
    expect(order).toEqual(["release", "base"]);
  });

  it("patches once per pass, and ignores null (the ref callback of an unmount)", () => {
    const { pass, atlas, baseDispose } = fakePass();
    patchN8aoDispose(pass);
    patchN8aoDispose(pass);
    patchN8aoDispose(null);
    pass.dispose();
    expect(atlas.releaseTarget).toHaveBeenCalledTimes(1);
    expect(baseDispose).toHaveBeenCalledTimes(1);
  });
});
