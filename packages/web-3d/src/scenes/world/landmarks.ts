/**
 * Region landmarks and city clusters for the world map dioramas (#125). Pure builders using the shared palette:
 * a few primitives per landmark, a handful of filler buildings per city, everything merged into one geometry per region
 * and scaled down from metres to map units.
 */
import { CylinderGeometry, IcosahedronGeometry, SphereGeometry, type BufferGeometry } from "three";
import { box, cone, cylinder, mergeParts, part } from "../../render/geo";
import { buildCityBuilding, cityBuildingFootprint, CITY_BUILDING_KINDS, type CityBuildingKind } from "../../render/cityBuildings";
import { hash01 } from "../../render/random";

/** Metres → world map units for site dioramas. */
export const SITE_SCALE = 0.22;
/** Radius of the round plinth every site stands on, world units. */
export const PLINTH_RADIUS = 3.4;
/** Tallest landmark, world units. */
const MAX_LANDMARK_HEIGHT = 9;

export interface Landmark {
  geometry: BufferGeometry;
  /** Height in world units (after scaling). */
  height: number;
}

const dome = (r: number, swatch: Parameters<typeof part>[1], t: Parameters<typeof part>[2]): BufferGeometry =>
  part(new SphereGeometry(r, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), swatch, t);

function turbine(x: number, z: number, h: number): BufferGeometry[] {
  return [
    cylinder(0.25, 0.45, h, "white", { x, z }, 6),
    box(0.9, 0.8, 1.6, "white", { x, y: h, z }),
    box(0.15, h * 0.55, 0.3, "white", { x, y: h + 0.4 + h * 0.27, z: z + 0.9 }),
    box(h * 0.5, 0.15, 0.3, "white", { x: x + h * 0.22, y: h + 0.4 - h * 0.12, z: z + 0.9, rz: -0.5 }),
    box(h * 0.5, 0.15, 0.3, "white", { x: x - h * 0.22, y: h + 0.4 - h * 0.12, z: z + 0.9, rz: 0.5 }),
  ];
}

/** Landmark geometry per catalog region id; unknown ids get a generic radio mast. All built in metres, then scaled. */
export function buildLandmark(regionId: string): Landmark {
  const parts: BufferGeometry[] = [];
  let height = 30;
  switch (regionId) {
    case "us_east": // Ashburn → a Capitol-style dome
      parts.push(box(16, 5, 7, "plasterWhite"), box(6, 3, 6, "plasterWhite", { y: 5 }));
      parts.push(cylinder(3, 3.2, 3, "plasterWhite", { y: 8 }, 12), dome(3.4, "white", { y: 11 }), cone(0.5, 2.6, "sunWarm", { y: 14.2 }, 6));
      for (let i = 0; i < 6; i += 1) parts.push(cylinder(0.3, 0.3, 4.2, "white", { x: -6.5 + i * 2.6, y: 0.2, z: 3.8 }, 6));
      height = 17;
      break;
    case "us_west": // Boardman → wind farm below a snowy peak
      parts.push(cone(11, 22, "metalDark", { z: -8 }, 6), cone(4.2, 8, "white", { y: 14, z: -8 }, 6));
      parts.push(...turbine(-10, 6, 16), ...turbine(0, 9, 14), ...turbine(10, 5, 16));
      height = 22;
      break;
    case "eu_west": // Dublin → the Spire plus a round tower
      parts.push(cone(1.1, 36, "metalLight", {}, 6), cylinder(0.3, 0.8, 4, "metal", {}, 6));
      parts.push(cylinder(1.8, 2.2, 14, "concreteDark", { x: -8, z: 2 }, 10), cone(2.3, 4.5, "roofRed", { x: -8, y: 14, z: 2 }, 10));
      parts.push(box(7, 2.2, 5, "plasterWhite", { x: 7, z: 2 }), box(7.4, 0.5, 5.4, "roofGrey", { x: 7, y: 2.2, z: 2 }));
      height = 36;
      break;
    case "eu_central": // Frankfurt → a glass skyline
      parts.push(box(6, 34, 6, "glassDark", { x: -6 }), box(6.4, 1, 6.4, "metalLight", { x: -6, y: 34 }));
      parts.push(box(7, 44, 7, "sky", { x: 2, z: -2 }), cone(0.5, 8, "metalLight", { x: 2, y: 44, z: -2 }, 6));
      parts.push(box(6, 26, 6, "glass", { x: 9, z: 1 }), box(5, 20, 5, "skyDeep", { x: -1, z: 6 }));
      height = 52;
      break;
    case "ap_northeast": // Tokyo → a red-and-white lattice tower below a snowy volcano
      parts.push(cone(16, 24, "skyDeep", { z: -12 }, 8), cone(7, 7, "white", { y: 17, z: -12 }, 8));
      parts.push(cone(5, 14, "carRed", { x: 4 }, 4), cone(3, 14, "white", { x: 4, y: 12 }, 4), cone(1.6, 12, "carRed", { x: 4, y: 24 }, 4), cone(0.4, 8, "white", { x: 4, y: 34 }, 4));
      height = 42;
      break;
    case "ap_southeast": // Singapore → three towers joined by a sky-park, and a lotus dome
      for (const x of [-6, 0, 6]) parts.push(box(4.4, 30, 7, "plasterWhite", { x }));
      parts.push(box(20, 2, 8, "metalLight", { y: 30, x: 0 }), box(8, 0.8, 4, "water", { y: 32, x: 6 }));
      parts.push(dome(5, "glass", { x: -4, z: 9 }), cylinder(1.2, 1.6, 8, "plasterGreen", { x: 9, z: 8 }, 8), cone(4, 3, "leaf", { x: 9, y: 8, z: 8 }, 8));
      height = 33;
      break;
    case "sa_east": // São Paulo → a cable-stayed bridge and a tower block
      parts.push(box(2, 34, 2, "concreteLight", { x: -3, rz: -0.12 }), box(2, 34, 2, "concreteLight", { x: 3, rz: 0.12 }));
      parts.push(box(26, 1.4, 5, "asphalt", { y: 8 }), box(6, 38, 6, "plasterBlue", { x: -12, z: -5 }));
      for (let i = -3; i <= 3; i += 1) parts.push(box(0.12, 22, 0.12, "metalLight", { x: i * 3.4, y: 8, rz: i * 0.18 }));
      height = 38;
      break;
    case "me_central": // Dubai → a stepped needle tower, a sail hotel and a dune
      parts.push(cylinder(5.5, 6.5, 18, "glass", {}, 8), cylinder(4, 5.2, 18, "glassDark", { y: 18 }, 8), cylinder(2.8, 3.6, 16, "glass", { y: 36 }, 8), cylinder(1.4, 2, 12, "glassDark", { y: 52 }, 8), cone(0.5, 16, "metalLight", { y: 64 }, 6));
      parts.push(cone(5, 24, "white", { x: -12, z: 8 }, 3), cylinder(1.4, 1.4, 1, "sunWarm", { x: -12, z: 8 }, 6));
      parts.push(part(new SphereGeometry(8, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), "plasterYellow", { x: 14, z: 6 }).scale(1.4, 0.45, 1));
      height = 80;
      break;
    default:
      parts.push(cylinder(0.4, 0.8, 24, "metalLight", {}, 6), box(3, 1, 3, "metalDark", { y: 24 }));
      height = 25;
  }
  const geometry = mergeParts(parts);
  // Tall landmarks are scaled down so every skyline stays within the same envelope.
  const scale = Math.min(SITE_SCALE, MAX_LANDMARK_HEIGHT / height);
  geometry.scale(scale, scale, scale);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return { geometry, height: height * scale };
}

export interface CityBuildingPlacement {
  kind: CityBuildingKind;
  x: number;
  z: number;
  ry: number;
  variant: number;
}

/** Deterministic ring layout for a region's filler city, kept clear of the landmark at the plinth centre. */
export function layoutCity(regionId: string, count = 9): CityBuildingPlacement[] {
  let seed = 7;
  for (let i = 0; i < regionId.length; i += 1) seed = (seed * 31 + regionId.charCodeAt(i)) | 0;
  const out: CityBuildingPlacement[] = [];
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2 + hash01(seed, i, 1) * 0.4;
    const radius = 1.75 + hash01(seed, i, 2) * 0.7;
    const kindRoll = hash01(seed, i, 3);
    const kind = CITY_BUILDING_KINDS[kindRoll < 0.35 ? 0 : kindRoll < 0.6 ? 1 : kindRoll < 0.85 ? 2 : 3]!;
    out.push({
      kind,
      x: Math.cos(angle) * radius,
      z: Math.sin(angle) * radius,
      // Face the plaza in the middle.
      ry: -angle - Math.PI / 2 + Math.PI,
      variant: Math.floor(hash01(seed, i, 4) * 8),
    });
  }
  return out;
}

/** The merged geometry of a region's filler city (scaled to map units, base at y = 0). */
export function buildCityGeometry(regionId: string): BufferGeometry {
  const parts = layoutCity(regionId).map((p) => {
    const g = buildCityBuilding(p.kind, { variant: p.variant });
    g.rotateY(p.ry);
    g.scale(SITE_SCALE * 0.9, SITE_SCALE * 0.9, SITE_SCALE * 0.9);
    g.translate(p.x, 0, p.z);
    return g;
  });
  // A little plaza disc in the middle ties the cluster to the plinth.
  parts.push(part(new CylinderGeometry(1.3, 1.3, 0.06, 12), "sidewalk", { y: 0.03 }));
  parts.push(part(new IcosahedronGeometry(0.35, 0), "leaf", { x: 0.5, y: 0.35, z: 0.9 }));
  return mergeParts(parts);
}

export { cityBuildingFootprint };
