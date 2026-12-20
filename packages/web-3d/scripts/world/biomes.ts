/**
 * Cheap biome classification from longitude / latitude, used to colour the land (#124). Deliberately coarse: it only has to
 * read as "deserts, forests, mountains, snow" in a toy world. The chosen palette swatch is also how the runtime decorates
 * the land (forests get trees, mountain swatches get peaks), so the swatch sets below are part of the asset contract.
 */
import type { SwatchName } from "../../src/render/palette";
import { hash01 } from "../../src/render/random";

export type Biome = "snow" | "tundra" | "desert" | "mountain" | "tropical" | "boreal" | "temperate";

type LonLat = readonly [number, number];

function distToSegment(p: LonLat, a: LonLat, b: LonLat): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

interface Range {
  line: readonly LonLat[];
  halfWidth: number;
}

const RANGES: readonly Range[] = [
  { line: [[-128, 60], [-118, 52], [-110, 42], [-106, 33]], halfWidth: 3.2 }, // Rockies
  { line: [[-85, 34], [-79, 38], [-72, 44]], halfWidth: 1.6 }, // Appalachians
  { line: [[-77, 8], [-72, -5], [-69, -20], [-71, -35], [-72, -50]], halfWidth: 2.6 }, // Andes
  { line: [[6, 45.5], [12, 46.8], [17, 47.6]], halfWidth: 1.7 }, // Alps
  { line: [[-2, 43], [3, 42.6]], halfWidth: 0.9 }, // Pyrenees
  { line: [[8, 60], [15, 66], [20, 70]], halfWidth: 2 }, // Scandes
  { line: [[40, 43], [48, 41]], halfWidth: 1.6 }, // Caucasus
  { line: [[46, 35], [55, 28]], halfWidth: 2 }, // Zagros
  { line: [[60, 52], [60, 60], [65, 67]], halfWidth: 1.4 }, // Urals
  { line: [[70, 36], [80, 32], [90, 28], [98, 28]], halfWidth: 3 }, // Himalaya
  { line: [[75, 42], [90, 43]], halfWidth: 1.8 }, // Tian Shan
  { line: [[85, 50], [96, 48]], halfWidth: 2 }, // Altai
  { line: [[148, -20], [149, -37]], halfWidth: 1.8 }, // Great Dividing Range
  { line: [[36, 8], [39, 12]], halfWidth: 2.6 }, // Ethiopian highlands
  { line: [[-9, 35], [-1, 33]], halfWidth: 1.4 }, // Atlas
];

interface Box {
  lon: readonly [number, number];
  lat: readonly [number, number];
}

const DESERTS: readonly Box[] = [
  { lon: [-15, 35], lat: [15, 31] }, // Sahara
  { lon: [38, 57], lat: [16, 30] }, // Arabia
  { lon: [95, 115], lat: [38, 46] }, // Gobi
  { lon: [120, 140], lat: [-30, -22] }, // Australian outback
  { lon: [14, 26], lat: [-27, -20] }, // Kalahari
  { lon: [-118, -105], lat: [29, 38] }, // US south-west
  { lon: [70, 75], lat: [25, 30] }, // Thar
  { lon: [78, 90], lat: [37, 40.5] }, // Taklamakan
  { lon: [52, 62], lat: [35, 42] }, // Karakum
];

const TROPICS: readonly Box[] = [
  { lon: [-72, -50], lat: [-12, 5] }, // Amazon
  { lon: [10, 28], lat: [-6, 5] }, // Congo
  { lon: [95, 141], lat: [-8, 10] }, // South-east Asia
];

const BOREAL: readonly Box[] = [
  { lon: [-140, -60], lat: [50, 62] },
  { lon: [20, 170], lat: [54, 64] },
];

const within = (box: Box, lon: number, lat: number): boolean =>
  lon >= box.lon[0] && lon <= box.lon[1] && lat >= box.lat[0] && lat <= box.lat[1];

export function classifyBiome(lon: number, lat: number): Biome {
  if (lat < -60 || lat > 70 || (lat > 60 && lon > -75 && lon < -10)) return "snow";
  const p: LonLat = [lon, lat];
  if (RANGES.some((r) => r.line.slice(1).some((b, i) => distToSegment(p, r.line[i]!, b) < r.halfWidth))) return "mountain";
  if (lat > 64) return "tundra";
  if (DESERTS.some((d) => within(d, lon, lat))) return "desert";
  if (TROPICS.some((d) => within(d, lon, lat))) return "tropical";
  if (BOREAL.some((d) => within(d, lon, lat))) return "boreal";
  return "temperate";
}

/** The two swatches each biome alternates between (per-triangle noise gives the patchwork look). */
export const BIOME_SWATCHES: Readonly<Record<Biome, readonly [SwatchName, SwatchName]>> = {
  snow: ["white", "cloud"],
  tundra: ["grassLight", "white"],
  desert: ["plasterYellow", "dirt"],
  mountain: ["dirtDark", "concreteDark"],
  tropical: ["leaf", "leafDark"],
  boreal: ["grassDark", "leaf"],
  temperate: ["grass", "grassLight"],
};

export function swatchFor(biome: Biome, lon: number, lat: number): SwatchName {
  const pair = BIOME_SWATCHES[biome];
  const noise = hash01(Math.round(lon * 7), Math.round(lat * 7), 11);
  return noise < 0.6 ? pair[0] : pair[1];
}
