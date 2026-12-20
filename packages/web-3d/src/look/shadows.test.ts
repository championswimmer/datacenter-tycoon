import {
  BoxGeometry,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
} from "three";
import { describe, expect, it, vi } from "vitest";
import type { SceneContext, SceneModule } from "../engine/sceneModule.js";
import { FLAT_HEIGHT, SHADOW_REWALK_MS, applyShadowFlags, shadowFlagsFor, withShadowFlags, type ShadowFlagStats } from "./shadows";

const lit = new MeshLambertMaterial();
const glass = new MeshLambertMaterial({ transparent: true, opacity: 0.3 });
const unlit = new MeshBasicMaterial();

const tall = () => new Mesh(new BoxGeometry(1, 3, 1), lit);
const flatPlane = () => new Mesh(new BoxGeometry(10, FLAT_HEIGHT / 2, 10), lit);

describe("shadowFlagsFor", () => {
  it("lets opaque lit tall meshes cast and receive", () => {
    expect(shadowFlagsFor(tall())).toEqual({ cast: true, receive: true });
  });

  it("makes flat decals (roads, terrain, floor tiles) receive only", () => {
    expect(shadowFlagsFor(flatPlane())).toEqual({ cast: false, receive: true });
    expect(shadowFlagsFor(new Mesh(new PlaneGeometry(4, 4).rotateX(-Math.PI / 2), lit))).toEqual({ cast: false, receive: true });
  });

  it("keeps transparent glass and unlit emissive meshes out of the shadow map entirely", () => {
    expect(shadowFlagsFor(new Mesh(new BoxGeometry(1, 3, 1), glass))).toEqual({ cast: false, receive: false });
    expect(shadowFlagsFor(new Mesh(new BoxGeometry(1, 3, 1), unlit))).toEqual({ cast: false, receive: false });
  });

  it("honours per-mesh overrides", () => {
    const mesh = tall();
    mesh.userData.look = { cast: false };
    expect(shadowFlagsFor(mesh)).toEqual({ cast: false, receive: true });
    const decal = flatPlane();
    decal.userData.look = { cast: true, receive: false };
    expect(shadowFlagsFor(decal)).toEqual({ cast: true, receive: false });
  });

  it("works for instanced meshes (uses the base geometry's height)", () => {
    const mesh = new InstancedMesh(new BoxGeometry(1, 2, 1), lit, 4);
    expect(shadowFlagsFor(mesh)).toEqual({ cast: true, receive: true });
  });
});

describe("applyShadowFlags", () => {
  it("walks the whole subtree and reports what it set", () => {
    const root = new Group();
    const inner = new Group();
    const a = tall();
    const b = flatPlane();
    const c = new Mesh(new BoxGeometry(1, 3, 1), glass);
    inner.add(b, c);
    root.add(a, inner);
    const stats: ShadowFlagStats = { meshes: 0, casters: 0, receivers: 0 };
    applyShadowFlags(root, stats);
    expect([a.castShadow, a.receiveShadow]).toEqual([true, true]);
    expect([b.castShadow, b.receiveShadow]).toEqual([false, true]);
    expect([c.castShadow, c.receiveShadow]).toEqual([false, false]);
    expect(stats).toEqual({ meshes: 3, casters: 1, receivers: 2 });
  });

  it("applies a group's override to its children (e.g. the hall roof that must not cast)", () => {
    const roof = new Group();
    roof.userData.look = { cast: false };
    const slab = tall();
    roof.add(slab);
    applyShadowFlags(roof);
    expect(slab.castShadow).toBe(false);
    expect(slab.receiveShadow).toBe(true);
  });

  it("lets a mesh override beat the group override", () => {
    const group = new Group();
    group.userData.look = { cast: false };
    const mesh = tall();
    mesh.userData.look = { cast: true };
    group.add(mesh);
    applyShadowFlags(group);
    expect(mesh.castShadow).toBe(true);
  });
});

function fakeModule(): SceneModule & { extra: number; mounted: number } {
  const root = new Group();
  const mod = {
    id: "district" as const,
    root,
    bounds: { min: [0, 0], max: [1, 1], minDistance: 1, maxDistance: 2 } as unknown as SceneModule["bounds"],
    extra: 7,
    mounted: 0,
    mount() {
      this.mounted += 1;
      root.add(tall());
    },
    update: vi.fn(() => true),
    dispose: vi.fn(),
  };
  return mod as unknown as SceneModule & { extra: number; mounted: number };
}

describe("withShadowFlags (scene wrapper)", () => {
  const ctx = {} as SceneContext;

  it("flags meshes right after mount and forwards everything else untouched", () => {
    const mod = fakeModule();
    const wrapped = withShadowFlags(mod, () => 0);
    wrapped.mount(ctx, { scene: "district", regionId: "us_east" } as never);
    expect(mod.mounted).toBe(1);
    const mesh = mod.root.children[0] as Mesh;
    expect(mesh.castShadow).toBe(true);
    expect(wrapped.id).toBe("district");
    expect(wrapped.root).toBe(mod.root);
    expect((wrapped as unknown as { extra: number }).extra).toBe(7);
    wrapped.dispose();
    expect(mod.dispose).toHaveBeenCalledTimes(1);
  });

  it("re-walks after update, throttled, so meshes added during updates still get flags", () => {
    const mod = fakeModule();
    let now = 0;
    const wrapped = withShadowFlags(mod, () => now);
    wrapped.mount(ctx, { scene: "district", regionId: "us_east" } as never);
    const late = tall();
    mod.root.add(late);
    now = SHADOW_REWALK_MS / 2;
    expect(wrapped.update(undefined, 0.016)).toBe(true);
    expect(late.castShadow).toBe(false); // throttled
    now = SHADOW_REWALK_MS + 1;
    wrapped.update(undefined, 0.016);
    expect(late.castShadow).toBe(true);
  });

  it("method state stays on the real module (no split state between wrapper and target)", () => {
    const mod = fakeModule();
    const wrapped = withShadowFlags(mod, () => 0);
    wrapped.mount(ctx, { scene: "district", regionId: "us_east" } as never);
    wrapped.mount(ctx, { scene: "district", regionId: "us_east" } as never);
    expect(mod.mounted).toBe(2);
  });
});
