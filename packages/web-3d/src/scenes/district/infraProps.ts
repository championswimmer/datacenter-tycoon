/**
 * Region infrastructure lots in the district (plan 057): where the procedural props of `render/infrastructureLots.ts`
 * stand on their lot and where the utility links attach. Pure geometry maths plus a small build cache; no scene state.
 *
 * A prop is a fixed `INFRASTRUCTURE_PROP_SIZE` square (the props are authored on a 24 m reference lot) pushed to the
 * road-side (south, +Z) edge of its lot, so its gate meets the road in front of it. Every lot has a road on all four
 * sides, so all props face south like the datacenter shells (the camera sees south and east faces).
 */
import type { InfrastructureKind } from "@datacenter-tycoon/game-logic";
import { buildInfrastructureLot, type InfrastructureLotProp } from "../../render/infrastructureLots";
import { hash32 } from "../../render/random";
import type { DistrictLotSite } from "./districtGenerator";
import { hashString } from "./rng";

/** Footprint (m) of every infrastructure prop; the rest of the 128 × 80 m lot is yard. */
export const INFRASTRUCTURE_PROP_SIZE = 48;
/** Gap between the prop's front edge and the road. */
export const INFRASTRUCTURE_FRONT_GAP = 8;

export interface Point2 {
  x: number;
  z: number;
}

export interface InfrastructurePlacement {
  /** Prop origin (its centre) in world coordinates. */
  origin: Point2;
  /** Footprint rectangle (world). */
  rect: { minX: number; maxX: number; minZ: number; maxZ: number };
}

const propCache = new Map<string, InfrastructureLotProp>();

/** The (cached) prop for a lot. The seed only depends on the district seed and the lot id, so it never changes. */
export function infrastructurePropFor(kind: InfrastructureKind, districtSeed: number, lotId: string): InfrastructureLotProp {
  const seed = hash32(districtSeed | 0, hashString(lotId), 0x1f7a);
  const key = `${kind}:${seed}`;
  let prop = propCache.get(key);
  if (!prop) {
    prop = buildInfrastructureLot(kind, { width: INFRASTRUCTURE_PROP_SIZE, depth: INFRASTRUCTURE_PROP_SIZE, seed });
    propCache.set(key, prop);
  }
  return prop;
}

export function infrastructurePlacement(lot: Pick<DistrictLotSite, "world" | "center">): InfrastructurePlacement {
  const half = INFRASTRUCTURE_PROP_SIZE / 2;
  const origin = { x: lot.center.x, z: lot.world.maxZ - INFRASTRUCTURE_FRONT_GAP - half };
  return { origin, rect: { minX: origin.x - half, maxX: origin.x + half, minZ: origin.z - half, maxZ: origin.z + half } };
}

export interface InfrastructureAnchors {
  /** Where power / fibre links attach (world). */
  feed: Point2;
  /** The middle of the road-side edge (world), where the lot meets its road. */
  gate: Point2;
  /** Steam / smoke sources (world, with height). */
  stacks: { x: number; y: number; z: number }[];
}

export function infrastructureAnchors(lot: Pick<DistrictLotSite, "kind" | "id" | "world" | "center">, districtSeed: number): InfrastructureAnchors {
  const prop = infrastructurePropFor(lot.kind as InfrastructureKind, districtSeed, lot.id);
  const { origin } = infrastructurePlacement(lot);
  return {
    feed: { x: origin.x + prop.anchors.feed.x, z: origin.z + prop.anchors.feed.z },
    gate: { x: origin.x + prop.anchors.gate.x, z: origin.z + prop.anchors.gate.z },
    stacks: (prop.anchors.stacks ?? []).map((s) => ({ x: origin.x + s.x, y: s.y, z: origin.z + s.z })),
  };
}
