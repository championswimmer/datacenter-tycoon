import {
  BoxGeometry,
  CanvasTexture,
  DirectionalLight,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  Texture,
} from "three";
import { describe, expect, it, vi } from "vitest";
import { disposeObject3D, markShared } from "./disposal.js";

function spied<T extends { dispose(): void }>(resource: T): T & { dispose: ReturnType<typeof vi.fn> } {
  const spy = vi.fn(resource.dispose.bind(resource));
  resource.dispose = spy;
  return resource as T & { dispose: ReturnType<typeof vi.fn> };
}

describe("disposeObject3D", () => {
  it("disposes geometries, materials and textures reachable from the root, each once, and detaches it", () => {
    const parent = new Group();
    const root = new Group();
    parent.add(root);
    const sharedGeometry = spied(new BoxGeometry());
    const map = spied(new Texture());
    const material = spied(new MeshLambertMaterial({ map }));
    root.add(new Mesh(sharedGeometry, material), new Mesh(sharedGeometry, material));
    const spriteMap = spied(new CanvasTexture(document.createElement("canvas")));
    const spriteMaterial = spied(new SpriteMaterial({ map: spriteMap }));
    root.add(new Sprite(spriteMaterial));

    const stats = disposeObject3D(root);

    expect(sharedGeometry.dispose).toHaveBeenCalledTimes(1);
    expect(material.dispose).toHaveBeenCalledTimes(1);
    expect(map.dispose).toHaveBeenCalledTimes(1);
    expect(spriteMaterial.dispose).toHaveBeenCalledTimes(1);
    expect(spriteMap.dispose).toHaveBeenCalledTimes(1);
    expect(stats.geometries).toBe(2); // the box + the sprite's internal plane geometry
    expect(stats.materials).toBe(2);
    expect(stats.textures).toBe(2);
    expect(root.parent).toBeNull();
  });

  it("handles material arrays, shader-material uniform textures and instanced meshes", () => {
    const root = new Group();
    const a = spied(new MeshBasicMaterial());
    const b = spied(new MeshBasicMaterial());
    const uniformTexture = spied(new Texture());
    const shader = spied(new ShaderMaterial({ uniforms: { uMap: { value: uniformTexture } } }));
    root.add(new Mesh(new BoxGeometry(), [a, b]));
    const instanced = new InstancedMesh(new BoxGeometry(), shader, 4);
    const instancedDispose = vi.fn();
    instanced.addEventListener("dispose", instancedDispose);
    root.add(instanced);

    const stats = disposeObject3D(root);

    expect(a.dispose).toHaveBeenCalledTimes(1);
    expect(b.dispose).toHaveBeenCalledTimes(1);
    expect(shader.dispose).toHaveBeenCalledTimes(1);
    expect(uniformTexture.dispose).toHaveBeenCalledTimes(1);
    expect(instancedDispose).toHaveBeenCalledTimes(1);
    expect(stats.objects).toBe(1);
  });

  it("frees light shadow maps", () => {
    const root = new Group();
    const light = new DirectionalLight();
    const dispose = vi.spyOn(light, "dispose");
    root.add(light);
    expect(disposeObject3D(root).objects).toBe(1);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("leaves resources tagged shared (palette material library) alone", () => {
    const root = new Group();
    const sharedMaterial = spied(markShared(new MeshLambertMaterial()));
    const sharedGeometry = spied(markShared(new BoxGeometry()));
    const ownGeometry = spied(new BoxGeometry());
    root.add(new Mesh(sharedGeometry, sharedMaterial), new Mesh(ownGeometry, sharedMaterial));

    const stats = disposeObject3D(root);

    expect(sharedMaterial.dispose).not.toHaveBeenCalled();
    expect(sharedGeometry.dispose).not.toHaveBeenCalled();
    expect(ownGeometry.dispose).toHaveBeenCalledTimes(1);
    expect(stats).toMatchObject({ geometries: 1, materials: 0 });
  });

  it("supports a custom shared predicate", () => {
    const root = new Group();
    const material = spied(new MeshBasicMaterial());
    root.add(new Mesh(new BoxGeometry(), material));
    disposeObject3D(root, { isShared: (resource) => resource === material });
    expect(material.dispose).not.toHaveBeenCalled();
  });
});
