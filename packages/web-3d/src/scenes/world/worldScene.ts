/**
 * The world map scene (#123): a cozy low-poly flat world with a slight curvature, the eight catalog regions as little
 * city dioramas with pins and labels, markers for the player's datacenters, data overlays, region selection and contract
 * region hints. Plain TypeScript (no React); the HUD talks to it through `worldUiStore`.
 */
import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  Raycaster,
  type Camera,
  RingGeometry,
  SphereGeometry,
  Vector2,
  Vector3,
  type Material,
} from "three";
import { REGION_CATALOG } from "@datacenter-tycoon/game-logic";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { instancesFrom, mergeParts, part } from "../../render/geo";
import { getMaterials } from "../../render/materials";
import { PALETTE, swatchUv, type SwatchName } from "../../render/palette";
import { buildTreeGeometry, TREE_VARIANTS } from "../../render/trees";
import type { RenderDatacenter, RenderModel, RenderRegion } from "../../model/types";
import type { SceneContext, SceneModule } from "../../engine/sceneModule";
import { NORTH_UP_YAW_DEG } from "../../engine/cameraMath";
import type { SceneBounds } from "../../engine/types";
import { buildMountainGeometry, scatterDecor, type DecorPlacement } from "./decor";
import { buildCityGeometry, buildLandmark, PLINTH_RADIUS } from "./landmarks";
import { LAND_HEIGHT, pctToWorld, WORLD_DEPTH, WORLD_WIDTH, worldCurve } from "./mapProjection";
import { buildMarkersGeometry, markerSignature, type MarkerSpec } from "./markers";
import { buildFarOceanGeometry, buildOceanGeometry } from "./ocean";
import { computeOverlayScale, OVERLAY_RAMP, type OverlayScale } from "./overlayModes";
import { pickRegionOnScreen, type PixelPoint, type RegionScreenTarget } from "./regionHit";
import { getWorldUi, subscribeWorldUi, type WorldUiState } from "./worldUiStore";
import type { ScenePick } from "../../engine/scenePick";

/**
 * North-up (yaw 0, locked): the camera sits south of the target and looks north with the usual 45° pitch, so north is at
 * the top of the screen and west on the left. The bounds are the map rectangle; `framing` derives the zoom-1 and furthest
 * zoom-out distances from the viewport aspect, so all eight regions are framed on a 1280×800 desktop and a 390×844 phone
 * alike, and the camera target is clamped so the view never leaves the map (see `clampTargetForView`).
 * `defaultDistance` / `maxDistance` here are only the fallback until the viewport size is known.
 */
export const WORLD_BOUNDS: SceneBounds = {
  minX: -WORLD_WIDTH / 2,
  maxX: WORLD_WIDTH / 2,
  minZ: -WORLD_DEPTH / 2,
  maxZ: WORLD_DEPTH / 2,
  minDistance: 45,
  maxDistance: 480,
  defaultDistance: 260,
  baseYawDeg: NORTH_UP_YAW_DEG,
  yawLocked: true,
  framing: { defaultHalfWidth: 118, wideDefaultHalfWidth: 128, maxHalfWidth: WORLD_WIDTH / 2 },
};

const BASE = typeof import.meta !== "undefined" && import.meta.env ? import.meta.env.BASE_URL : "/";
export const WORLD_GLB_URL = `${BASE}models/world.glb`;

/** Plinth height with no overlay, and how much taller the worst region grows under an overlay (extrusion). */
const PLINTH_BASE_HEIGHT = 0.35;
const PLINTH_EXTRUDE = 2.6;
const HIT_RADIUS = 5;
const HIT_HEIGHT = 14;
const RING_CAPACITY = 20;
const PIN_LIFT = 1.6;
const LABEL_LIFT = 5.2;
const SITE_CLEAR_RADIUS = PLINTH_RADIUS + 2.4;

/** Label nudges (world units) for regions whose sites sit close together, so their city labels do not overlap. */
const LABEL_OFFSET: Readonly<Record<string, { x: number; y: number }>> = {
  eu_west: { x: -6, y: 9 },
  eu_central: { x: 4, y: 0 },
  us_west: { x: -5, y: 0 },
};

const NEUTRAL_PLINTH = new Color(PALETTE.concreteLight);
const DIMMED_PLINTH = new Color(PALETTE.concreteDark);

interface Site {
  region: RenderRegion;
  index: number;
  x: number;
  z: number;
  baseY: number;
  group: Group;
  markers: Mesh | null;
  markerSig: string;
  landmarkHeight: number;
  height: number;
  targetHeight: number;
  hit: Mesh;
}

const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();
const _c = new Color();
const _v = new Vector3();

function paintedCylinder(radius: number, height: number, segments: number, swatch: SwatchName): BufferGeometry {
  const g = new CylinderGeometry(radius, radius * 1.04, height, segments);
  g.translate(0, height / 2, 0);
  return part(g, swatch);
}

function buildPinGeometry(): BufferGeometry {
  const head = new SphereGeometry(0.85, 10, 8);
  head.translate(0, 2.35, 0);
  const tip = new CylinderGeometry(0.0, 0.75, 1.9, 8);
  tip.translate(0, 0.95, 0);
  const dot = new SphereGeometry(0.32, 6, 4);
  dot.translate(0, 2.35, 0.7);
  return mergeParts([part(head, "white"), part(tip, "white"), part(dot, "cloud")]);
}

function buildRingGeometry(): BufferGeometry {
  const ring = new RingGeometry(PLINTH_RADIUS + 0.35, PLINTH_RADIUS + 1.05, 28);
  ring.rotateX(-Math.PI / 2);
  return part(ring, "white");
}

export interface WorldSceneOptions {
  glbUrl?: string;
}

/** The world scene as seen by the label host: where each region's label hangs (world coordinates). */
export interface WorldSceneModule extends SceneModule<RenderModel> {
  getRegionAnchor(regionId: string): { x: number; y: number; z: number } | null;
}

export function createWorldScene(options: WorldSceneOptions = {}): WorldSceneModule {
  const glbUrl = options.glbUrl ?? WORLD_GLB_URL;
  const materials = getMaterials();
  const root = new Group();
  root.name = "world-scene";

  const ocean = new Mesh(buildOceanGeometry(), materials.palette);
  const farOcean = new Mesh(buildFarOceanGeometry(), materials.palette);
  ocean.name = "ocean";
  farOcean.name = "ocean-far";
  root.add(farOcean, ocean);

  const decorGroup = new Group();
  decorGroup.name = "decor";
  root.add(decorGroup);
  const sitesGroup = new Group();
  sitesGroup.name = "sites";
  root.add(sitesGroup);

  const plinthGeometry = paintedCylinder(PLINTH_RADIUS, 1, 16, "white");
  const pinGeometry = buildPinGeometry();
  const ringGeometry = buildRingGeometry();
  const hitGeometry = new CylinderGeometry(HIT_RADIUS, HIT_RADIUS, HIT_HEIGHT, 10);
  hitGeometry.translate(0, HIT_HEIGHT / 2, 0);

  let plinths: InstancedMesh | null = null;
  let pins: InstancedMesh | null = null;
  let rings: InstancedMesh | null = null;
  const hitMaterial = new MeshBasicMaterial();
  const hitGroup = new Group(); // never added to the scene: only used for raycasting
  const sites = new Map<string, Site>();
  let siteKey = "";
  let model: RenderModel | undefined;
  let ctx: SceneContext | null = null;
  let landMesh: Mesh | null = null;
  let landRequested = false;
  let unsubscribeUi: (() => void) | null = null;
  let scale: OverlayScale | null = null;
  let disposed = false;
  const raycaster = new Raycaster();

  const placeLand = (gltf: GLTF): void => {
    if (disposed || landMesh) return;
    let source: Mesh | null = null;
    gltf.scene.traverse((o) => {
      if (!source && (o as Mesh).isMesh) source = o as Mesh;
    });
    if (!source) return;
    const geometry = (source as Mesh).geometry;
    landMesh = new Mesh(geometry, materials.palette);
    landMesh.name = "land";
    root.add(landMesh);
    // Trees and peaks derive from the baked biome swatches; keep clear of the region dioramas.
    const decor = scatterDecor(geometry, catalogExclusions());
    for (const variant of TREE_VARIANTS) {
      const list = decor.trees[variant];
      if (!list.length) continue;
      // A fresh geometry (not the shared cache the district scene may dispose).
      const mesh = instancesFrom(buildTreeGeometry(variant), materials.palette, list.map(toPlacement), `trees-${variant}`);
      decorGroup.add(mesh);
    }
    if (decor.mountains.length) decorGroup.add(instancesFrom(buildMountainGeometry(), materials.palette, decor.mountains.map(toPlacement), "mountains"));
    ctx?.invalidate();
  };

  const loadLand = (): void => {
    if (landRequested || !ctx) return;
    landRequested = true;
    ctx.assets.load(glbUrl, "world").then(
      (asset) => placeLand(asset as GLTF),
      (error: unknown) => {
        landRequested = false;
        console.warn("[web-3d] world mesh failed to load", error);
      },
    );
  };

  function ensureSites(regions: ReadonlyMap<string, RenderRegion>): void {
    const ids = [...regions.keys()].sort();
    const key = ids.join(",");
    if (key === siteKey) {
      for (const id of ids) {
        const site = sites.get(id);
        if (site) site.region = regions.get(id)!;
      }
      return;
    }
    clearSites();
    siteKey = key;
    ids.forEach((id, index) => {
      const region = regions.get(id)!;
      const { x, z } = pctToWorld(region.coordinates.x, region.coordinates.y);
      const baseY = LAND_HEIGHT + worldCurve(x, z);
      const landmark = buildLandmark(id);
      const siteGeometry = mergeParts([buildCityGeometry(id), landmark.geometry]);
      siteGeometry.name = `site-${id}`;
      const group = new Group();
      group.name = `site-${id}`;
      group.add(new Mesh(siteGeometry, materials.palette));
      group.position.set(x, baseY + PLINTH_BASE_HEIGHT, z);
      sitesGroup.add(group);
      const hit = new Mesh(hitGeometry, hitMaterial);
      hit.position.set(x, baseY, z);
      hit.userData.regionId = id;
      hit.updateMatrixWorld(true);
      hitGroup.add(hit);
      sites.set(id, {
        region,
        index,
        x,
        z,
        baseY,
        group,
        markers: null,
        markerSig: "",
        landmarkHeight: landmark.height,
        height: PLINTH_BASE_HEIGHT,
        targetHeight: PLINTH_BASE_HEIGHT,
        hit,
      });
    });
    plinths = instanced(plinthGeometry, ids.length);
    pins = instanced(pinGeometry, ids.length);
    rings = instanced(ringGeometry, RING_CAPACITY, getMaterials().emissive);
    rings.count = 0;
    sitesGroup.add(plinths, pins, rings);
    if (landMesh) return;
    if (ctx) loadLand();
  }

  function instanced(geometry: BufferGeometry, capacity: number, material: Material = materials.palette): InstancedMesh {
    const mesh = new InstancedMesh(geometry, material, capacity);
    mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    mesh.frustumCulled = false; // a handful of instances spread over the whole map
    return mesh;
  }

  function clearSites(): void {
    for (const site of sites.values()) {
      site.group.removeFromParent();
      site.group.traverse((o) => (o as Mesh).geometry?.dispose());
      site.hit.removeFromParent();
    }
    sites.clear();
    for (const mesh of [plinths, pins, rings]) {
      if (!mesh) continue;
      mesh.removeFromParent();
      mesh.dispose();
    }
    plinths = pins = rings = null;
    siteKey = "";
  }

  function applyMarkers(): void {
    if (!model) return;
    for (const site of sites.values()) {
      const specs: MarkerSpec[] = [];
      for (const id of site.region.datacenterIds) {
        const dc: RenderDatacenter | undefined = model.datacenters.get(id);
        if (dc) specs.push({ id: String(dc.id), tier: dc.tier });
      }
      const sig = markerSignature(specs);
      if (sig === site.markerSig) continue;
      site.markerSig = sig;
      if (site.markers) {
        site.markers.removeFromParent();
        site.markers.geometry.dispose();
        site.markers = null;
      }
      const geometry = buildMarkersGeometry(specs);
      if (geometry) {
        site.markers = new Mesh(geometry, materials.palette);
        site.markers.name = "dc-markers";
        site.group.add(site.markers);
      }
    }
  }

  /** Recomputes target heights, plinth / pin colours and rings from the model + UI state. */
  function applyUi(ui: WorldUiState): void {
    if (!model || !plinths || !pins || !rings) return;
    scale = computeOverlayScale(ui.overlay, model.regions);
    const highlight = ui.highlightedRegionIds ? new Set(ui.highlightedRegionIds) : null;
    let ringCount = 0;
    for (const site of sites.values()) {
      const entry = scale?.entries.get(site.region.id);
      site.targetHeight = PLINTH_BASE_HEIGHT + (entry ? 0.25 + entry.badness * PLINTH_EXTRUDE : 0);
      const allowed = !highlight || highlight.has(site.region.id);
      if (entry) _c.set(PALETTE[OVERLAY_RAMP[entry.step]!]);
      else _c.copy(NEUTRAL_PLINTH);
      if (!allowed) _c.lerp(DIMMED_PLINTH, 0.7);
      plinths.setColorAt(site.index, _c);
      const selected = ui.selectedRegionId === site.region.id;
      _c.set(PALETTE[selected ? "sun" : !allowed ? "concreteDark" : highlight ? "ok" : "orange"]);
      pins.setColorAt(site.index, _c);
      if (highlight && allowed) {
        placeRing(rings, ringCount, site, "ok");
        ringCount += 1;
      }
    }
    const selectedSite = ui.selectedRegionId ? sites.get(ui.selectedRegionId) : undefined;
    if (selectedSite) {
      placeRing(rings, ringCount, selectedSite, "sun", 1.18);
      ringCount += 1;
    }
    rings.count = ringCount;
    rings.instanceMatrix.needsUpdate = true;
    if (rings.instanceColor) rings.instanceColor.needsUpdate = true;
    if (plinths.instanceColor) plinths.instanceColor.needsUpdate = true;
    if (pins.instanceColor) pins.instanceColor.needsUpdate = true;
    animatingHeights = true;
    writeInstances();
    ctx?.invalidate();
  }

  function placeRing(mesh: InstancedMesh, i: number, site: Site, swatch: SwatchName, scaleXZ = 1): void {
    _p.set(site.x, site.baseY + 0.16, site.z);
    _s.set(scaleXZ, 1, scaleXZ);
    mesh.setMatrixAt(i, _m.compose(_p, _q.identity(), _s));
    _c.set(PALETTE[swatch]);
    mesh.setColorAt(i, _c);
  }

  let animatingHeights = false;

  /** Writes plinth / pin matrices and group heights from the current (damped) heights. */
  function writeInstances(): void {
    if (!plinths || !pins) return;
    const ui = getWorldUi();
    for (const site of sites.values()) {
      _p.set(site.x, site.baseY, site.z);
      _s.set(1, site.height, 1);
      plinths.setMatrixAt(site.index, _m.compose(_p, _q.identity(), _s));
      site.group.position.y = site.baseY + site.height;
      const pinScale = ui.selectedRegionId === site.region.id ? 1.05 : 0.8;
      _p.set(site.x, site.baseY + site.height + site.landmarkHeight + PIN_LIFT, site.z);
      _s.set(pinScale, pinScale, pinScale);
      pins.setMatrixAt(site.index, _m.compose(_p, _q.identity(), _s));
    }
    plinths.instanceMatrix.needsUpdate = true;
    pins.instanceMatrix.needsUpdate = true;
  }

  function dampHeights(dt: number): boolean {
    let moving = false;
    const k = 1 - Math.exp(-12 * dt);
    for (const site of sites.values()) {
      const diff = site.targetHeight - site.height;
      if (Math.abs(diff) < 0.005) {
        site.height = site.targetHeight;
        continue;
      }
      site.height += diff * k;
      moving = true;
    }
    if (moving) writeInstances();
    return moving;
  }

  const screenTargets: RegionScreenTarget[] = [];

  /** Projects `world` to CSS pixels of a `width` × `height` canvas; `null` behind the camera. */
  function toPixels(wx: number, wy: number, wz: number, camera: Camera, width: number, height: number): PixelPoint | null {
    _v.set(wx, wy, wz).project(camera);
    if (_v.z > 1 || _v.z < -1) return null;
    return { x: (_v.x * 0.5 + 0.5) * width, y: (-_v.y * 0.5 + 0.5) * height };
  }

  function pickRegion(ndcX: number, ndcY: number, camera: Camera, viewport?: { width: number; height: number }): string | null {
    if (hitGroup.children.length === 0) return null;
    raycaster.setFromCamera(new Vector2(ndcX, ndcY), camera);
    const hits = raycaster.intersectObjects(hitGroup.children, false);
    const exact = hits[0]?.object.userData.regionId as string | undefined;
    if (exact) return exact;
    if (!viewport || viewport.width <= 0 || viewport.height <= 0) return null;
    // Missed the cylinders: forgive a tap near a pin or on a region label (screen-space, so the target does not shrink as
    // the camera zooms out on a phone).
    camera.updateMatrixWorld();
    screenTargets.length = 0;
    for (const site of sites.values()) {
      const anchor = scene.getRegionAnchor(site.region.id);
      screenTargets.push({
        id: site.region.id,
        pin: toPixels(site.x, site.baseY + site.targetHeight + PIN_LIFT, site.z, camera, viewport.width, viewport.height),
        label: anchor ? toPixels(anchor.x, anchor.y, anchor.z, camera, viewport.width, viewport.height) : null,
      });
    }
    return pickRegionOnScreen({ x: (ndcX * 0.5 + 0.5) * viewport.width, y: (-ndcY * 0.5 + 0.5) * viewport.height }, screenTargets);
  }

  const scene: WorldSceneModule = {
    id: "world",
    root,
    bounds: WORLD_BOUNDS,
    async preload(context) {
      await context.assets.preload("world", [glbUrl]);
    },
    mount(context) {
      ctx = context;
      unsubscribeUi = subscribeWorldUi(() => applyUi(getWorldUi()));
      const loaded = context.assets.get(glbUrl);
      if (loaded) placeLand(loaded as GLTF);
      else loadLand();
      if (model) {
        ensureSites(model.regions);
        applyMarkers();
        applyUi(getWorldUi());
      }
      context.invalidate();
    },
    update(next) {
      model = next;
      if (!next || next.regions.size === 0) return false;
      const hadSites = sites.size > 0;
      ensureSites(next.regions);
      if (!landMesh && ctx && !hadSites) loadLand();
      applyMarkers();
      applyUi(getWorldUi());
      return false;
    },
    frame(dt) {
      if (!animatingHeights) return false;
      animatingHeights = dampHeights(Math.min(Math.max(dt, 1 / 240), 0.05));
      return animatingHeights;
    },
    pick(ndcX, ndcY, camera, viewport): ScenePick | null {
      const regionId = pickRegion(ndcX, ndcY, camera, viewport);
      return regionId ? { kind: "region", regionId } : null;
    },
    getRegionAnchor(regionId) {
      const site = sites.get(regionId);
      if (!site) return null;
      const nudge = LABEL_OFFSET[regionId];
      return { x: site.x + (nudge?.x ?? 0), y: site.baseY + site.targetHeight + site.landmarkHeight + LABEL_LIFT + (nudge?.y ?? 0), z: site.z };
    },
    unmount() {
      unsubscribeUi?.();
      unsubscribeUi = null;
      ctx = null;
    },
    dispose() {
      disposed = true;
      unsubscribeUi?.();
      clearSites();
      hitGeometry.dispose();
      hitMaterial.dispose();
      plinthGeometry.dispose();
      pinGeometry.dispose();
      ringGeometry.dispose();
      // Remaining geometries (ocean, land, decor) are freed by the controller's `disposeObject3D(root)`.
    },
  };
  return scene;
}

function toPlacement(p: DecorPlacement): { x: number; y: number; z: number; ry: number; scale: number } {
  return p;
}

/** Region site positions straight from the catalogue, so decor stays clear of them whenever the land arrives. */
function catalogExclusions(): { x: number; z: number; radius: number }[] {
  return Object.values(REGION_CATALOG).map((r) => ({ ...pctToWorld(r.coordinates.x, r.coordinates.y), radius: SITE_CLEAR_RADIUS }));
}
