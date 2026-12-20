/** Markers for the player's datacenters on the world map (#125): one small flagged building per datacenter around a plinth. */
import type { BufferGeometry } from "three";
import { box, mergeParts } from "../../render/geo";
import { PLINTH_RADIUS } from "./landmarks";

export interface MarkerSpec {
  id: string;
  /** Size class ordinal from the RenderModel (0 = garage … 2 = hyperscale). */
  tier: number;
}

/** Datacenters shown per region; the label still carries the full count. */
export const MAX_MARKERS_PER_REGION = 8;

/** Stable signature of what the marker geometry depends on (rebuild only when it changes). */
export function markerSignature(markers: readonly MarkerSpec[]): string {
  return markers
    .slice(0, MAX_MARKERS_PER_REGION)
    .map((m) => `${m.id}:${m.tier}`)
    .join("|");
}

/** Local position (relative to the plinth centre, on the plinth surface) of marker `index` of `count`. */
export function markerPosition(index: number, count: number): { x: number; z: number; angle: number } {
  const angle = Math.PI * 0.25 + (index / Math.max(count, 1)) * Math.PI * 2;
  const radius = PLINTH_RADIUS - 0.62;
  return { x: Math.cos(angle) * radius, z: Math.sin(angle) * radius, angle };
}

/** One merged geometry with every marker of a region. Base at y = 0 (plinth top). Returns `null` for no datacenters. */
export function buildMarkersGeometry(markers: readonly MarkerSpec[]): BufferGeometry | null {
  const shown = markers.slice(0, MAX_MARKERS_PER_REGION);
  if (shown.length === 0) return null;
  const parts: BufferGeometry[] = [];
  shown.forEach((marker, i) => {
    const { x, z, angle } = markerPosition(i, shown.length);
    const s = 0.8 + Math.min(Math.max(marker.tier, 0), 2) * 0.28;
    const ry = -angle + Math.PI / 2;
    const at = (dx: number, dz: number): { x: number; z: number } => ({
      x: x + dx * Math.cos(ry) + dz * Math.sin(ry),
      z: z - dx * Math.sin(ry) + dz * Math.cos(ry),
    });
    parts.push(box(1.15 * s, 0.62 * s, 0.85 * s, "rackBody", { x, z, ry }));
    parts.push(box(1.25 * s, 0.1, 0.95 * s, "metalLight", { x, y: 0.62 * s, z, ry }));
    const led = at(0, 0.43 * s);
    parts.push(box(0.9 * s, 0.1, 0.04, "ledCompute", { x: led.x, y: 0.22 * s, z: led.z, ry }));
    const led2 = at(0, 0.43 * s);
    parts.push(box(0.9 * s, 0.1, 0.04, "ledStorage", { x: led2.x, y: 0.4 * s, z: led2.z, ry }));
    const pole = at(0.5 * s, -0.3 * s);
    parts.push(box(0.05, 1.2 * s, 0.05, "white", { x: pole.x, y: 0.62 * s, z: pole.z }));
    parts.push(box(0.4 * s, 0.26 * s, 0.03, "ok", { x: pole.x + 0.2 * s * Math.cos(ry), y: 1.5 * s, z: pole.z - 0.2 * s * Math.sin(ry), ry }));
  });
  const g = mergeParts(parts);
  g.name = "world-dc-markers";
  return g;
}
