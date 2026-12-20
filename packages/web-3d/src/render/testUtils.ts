import { Box3, Vector3, type Object3D } from "three";

/** World-space size of everything under `obj` (test helper; includes InstancedMesh instances). */
export function sizeOf(obj: Object3D): Vector3 {
  obj.updateMatrixWorld(true);
  return new Box3().setFromObject(obj, true).getSize(new Vector3());
}

export function boxOf(obj: Object3D): Box3 {
  obj.updateMatrixWorld(true);
  return new Box3().setFromObject(obj, true);
}

/** Stable fingerprint of all vertex positions under `obj`, for determinism tests. */
export function fingerprint(obj: Object3D): string {
  let h = 0;
  let n = 0;
  obj.traverse((o) => {
    const mesh = o as import("three").Mesh;
    if (!mesh.isMesh) return;
    const pos = mesh.geometry.getAttribute("position");
    for (let i = 0; i < pos.array.length; i += 1) {
      h = (Math.imul(h, 31) + Math.round((pos.array[i] as number) * 1000)) | 0;
    }
    n += pos.count;
    const im = o as import("three").InstancedMesh;
    if (im.isInstancedMesh) for (let i = 0; i < im.instanceMatrix.array.length; i += 1) h = (Math.imul(h, 31) + Math.round((im.instanceMatrix.array[i] as number) * 1000)) | 0;
  });
  return `${n}:${h}`;
}
