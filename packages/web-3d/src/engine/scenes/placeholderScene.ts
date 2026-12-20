/**
 * Placeholder scene modules (#89): a ground plane, a grid, corner posts and a text label so routing, camera bounds and
 * transitions work end to end. The real world map (#123), district (#129) and hall (#134) replace these through
 * `createDefaultSceneFactories`.
 */
import {
  BoxGeometry,
  CanvasTexture,
  GridHelper,
  Group,
  Mesh,
  MeshLambertMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
} from "three";
import type { SceneModule } from "./../sceneModule.js";
import type { SceneBounds, SceneId, SceneRoute } from "./../types.js";

export interface PlaceholderSceneSpec {
  id: SceneId;
  title: string;
  /** Half extents of the ground (x, z) in world units. */
  halfExtent: readonly [number, number];
  groundColor: string;
  gridColor: string;
  bounds: SceneBounds;
}

/** Text shown for a route; exported for tests. */
export function placeholderLabel(spec: Pick<PlaceholderSceneSpec, "title">, route: SceneRoute): string {
  switch (route.scene) {
    case "district":
      return `${spec.title} · ${route.regionId}`;
    case "hall":
      return `${spec.title} · ${route.datacenterId}`;
    default:
      return spec.title;
  }
}

function drawLabel(canvas: HTMLCanvasElement, text: string): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = "700 56px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 10;
  ctx.strokeStyle = "rgba(20, 40, 60, 0.85)";
  ctx.strokeText(text, canvas.width / 2, canvas.height / 2);
  ctx.fillStyle = "#ffffff";
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);
}

export function createPlaceholderScene(spec: PlaceholderSceneSpec): SceneModule {
  const root = new Group();
  root.name = `placeholder-${spec.id}`;
  const [hx, hz] = spec.halfExtent;

  const ground = new Mesh(new PlaneGeometry(hx * 2, hz * 2), new MeshLambertMaterial({ color: spec.groundColor }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  root.add(ground);

  const gridSize = Math.max(hx, hz) * 2;
  const grid = new GridHelper(gridSize, Math.round(gridSize / 4), spec.gridColor, spec.gridColor);
  (grid.material as { opacity: number; transparent: boolean }).transparent = true;
  (grid.material as { opacity: number }).opacity = 0.5;
  root.add(grid);

  // Corner posts make rotation, bounds and handedness visible while the scene is still a placeholder.
  const postGeometry = new BoxGeometry(2, 6, 2);
  const postColors = ["#ef6a54", "#5fb3f2", "#ffd05a", "#6fcf7f"];
  const corners: ReadonlyArray<readonly [number, number]> = [
    [hx - 2, hz - 2],
    [-hx + 2, hz - 2],
    [-hx + 2, -hz + 2],
    [hx - 2, -hz + 2],
  ];
  corners.forEach(([x, z], index) => {
    const post = new Mesh(postGeometry, new MeshLambertMaterial({ color: postColors[index] }));
    post.position.set(x, 3, z);
    root.add(post);
  });

  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 128;
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  const label = new Sprite(new SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
  label.renderOrder = 10;
  const labelWidth = Math.min(hx, 40);
  label.scale.set(labelWidth, labelWidth / 5, 1);
  label.position.set(0, 6, 0);
  root.add(label);

  return {
    id: spec.id,
    root,
    bounds: spec.bounds,
    mount(ctx, route) {
      drawLabel(canvas, placeholderLabel(spec, route));
      texture.needsUpdate = true;
      ctx.invalidate();
    },
    update: () => false,
    dispose() {
      // Geometry/material/texture disposal is done by the controller's `disposeObject3D(root)`; the shared post
      // geometry is disposed once because the traversal de-duplicates it.
    },
  };
}

const bounds = (half: readonly [number, number], min: number, max: number, def: number): SceneBounds => ({
  minX: -half[0],
  maxX: half[0],
  minZ: -half[1],
  maxZ: half[1],
  minDistance: min,
  maxDistance: max,
  defaultDistance: def,
});

const WORLD_HALF = [120, 70] as const;
const DISTRICT_HALF = [80, 80] as const;
const HALL_HALF = [30, 22] as const;

export const WORLD_SPEC: PlaceholderSceneSpec = {
  id: "world",
  title: "World",
  halfExtent: WORLD_HALF,
  groundColor: "#8fd0f0",
  gridColor: "#5aa7d0",
  bounds: bounds(WORLD_HALF, 40, 320, 190),
};

export const DISTRICT_SPEC: PlaceholderSceneSpec = {
  id: "district",
  title: "District",
  halfExtent: DISTRICT_HALF,
  groundColor: "#9bd37a",
  gridColor: "#6faa55",
  bounds: bounds(DISTRICT_HALF, 25, 220, 120),
};

export const HALL_SPEC: PlaceholderSceneSpec = {
  id: "hall",
  title: "Datacenter hall",
  halfExtent: HALL_HALF,
  groundColor: "#c9ced6",
  gridColor: "#9aa3b0",
  bounds: bounds(HALL_HALF, 12, 90, 50),
};
