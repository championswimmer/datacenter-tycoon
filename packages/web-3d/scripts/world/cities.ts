/**
 * Real-world locations of the eight catalog regions (#124). Only used to warp the land at build time so that each
 * `Region.coordinates` percentage lands on its actual city (the 2D map's pins are hand placed and drift a few degrees).
 */
export interface RegionCity {
  city: string;
  lon: number;
  lat: number;
}

export const REGION_CITIES: Readonly<Record<string, RegionCity>> = {
  us_east: { city: "Ashburn", lon: -77.49, lat: 39.04 },
  us_west: { city: "Boardman", lon: -119.7, lat: 45.84 },
  eu_west: { city: "Dublin", lon: -6.26, lat: 53.35 },
  eu_central: { city: "Frankfurt", lon: 8.68, lat: 50.11 },
  ap_northeast: { city: "Tokyo", lon: 139.69, lat: 35.69 },
  ap_southeast: { city: "Singapore", lon: 103.82, lat: 1.35 },
  sa_east: { city: "São Paulo", lon: -46.63, lat: -23.55 },
  me_central: { city: "Dubai", lon: 55.27, lat: 25.2 },
};
