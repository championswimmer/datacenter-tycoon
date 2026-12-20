/**
 * Perf-testing scene (`?bench=1`, kept from the #87 spike): 5,000 placeholder boxes in ONE `InstancedMesh` on a big
 * ground plane. Replaces the world scene's content only when bench mode is on.
 */
import {
  BoxGeometry,
  GridHelper,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Mesh,
  MeshLambertMaterial,
  PlaneGeometry,
} from "three";
import { layoutPlaceholderBoxes, SPIKE_BOX_COUNT } from "../../scene/placeholderBoxes.js";
import type { SceneModule } from "../sceneModule.js";

const GROUND_SIZE = 600;

export function createBenchScene(boxCount = SPIKE_BOX_COUNT): SceneModule {
  const root = new Group();
  root.name = "bench";
  const ground = new Mesh(new PlaneGeometry(GROUND_SIZE, GROUND_SIZE), new MeshLambertMaterial({ color: "#9bd37a" }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  root.add(ground, new GridHelper(GROUND_SIZE, GROUND_SIZE / 2, "#6faa55", "#82bd68"));

  const layout = layoutPlaceholderBoxes({ count: boxCount, columns: 100, spacing: 2 });
  const boxes = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshLambertMaterial(), boxCount);
  (boxes.instanceMatrix.array as Float32Array).set(layout.matrices);
  boxes.instanceMatrix.needsUpdate = true;
  boxes.instanceColor = new InstancedBufferAttribute(layout.colors, 3);
  boxes.computeBoundingSphere();
  root.add(boxes);

  return {
    id: "world",
    root,
    bounds: {
      minX: -layout.halfExtent.x,
      maxX: layout.halfExtent.x,
      minZ: -layout.halfExtent.z,
      maxZ: layout.halfExtent.z,
      minDistance: 20,
      maxDistance: 900,
      defaultDistance: layout.halfExtent.x * 2 * 0.9 / 2 / Math.tan((15 * Math.PI) / 180),
    },
    mount: (ctx) => ctx.invalidate(),
    update: () => false,
    dispose: () => undefined,
  };
}
