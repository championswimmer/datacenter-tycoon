/**
 * What a screen point resolves to (#141). Scene modules implement `SceneModule.pick`; the interaction layer
 * (`src/interaction`) turns the result into hover, selection, placement and navigation. Plain data, no three.js.
 */
export type ScenePick =
  /** A rack in a datacenter hall. */
  | { kind: "rack"; datacenterId: string; rackId: string; row: number; position: number }
  /** An empty grid slot in a datacenter hall. */
  | { kind: "slot"; datacenterId: string; row: number; position: number }
  /** A datacenter campus in a city district. */
  | { kind: "datacenter"; datacenterId: string }
  /** The "build here" lot of a city district. */
  | { kind: "buildLot"; regionId: string }
  /** A region marker on the world map (world scene, #123). */
  | { kind: "region"; regionId: string };

export type ScenePickKind = ScenePick["kind"];

/** Stable identity of a pick, for hover diffing. */
export function scenePickKey(pick: ScenePick | null): string {
  if (!pick) return "";
  switch (pick.kind) {
    case "rack":
      return `rack:${pick.datacenterId}:${pick.rackId}`;
    case "slot":
      return `slot:${pick.datacenterId}:${pick.row}:${pick.position}`;
    case "datacenter":
      return `dc:${pick.datacenterId}`;
    case "buildLot":
      return `build:${pick.regionId}`;
    case "region":
      return `region:${pick.regionId}`;
  }
}
