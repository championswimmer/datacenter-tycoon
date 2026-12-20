/**
 * Renderer-side rack form-factor table (#104).
 *
 * Rack height (in rack units, U) is a purely visual concern: it has no role in the game rules, so it lives in the 3D
 * client and NOT in `game-logic`'s `RackSpec`. Every spec in `RACK_CATALOG` has an entry (enforced by a test); unknown
 * specs fall back to a kind + tier default so a catalog change never crashes the renderer.
 */
import type { RackKind } from "@datacenter-tycoon/game-logic";

export type RackWidthClass = "narrow" | "standard" | "wide";

export interface RackFormFactor {
  /** Rack height in rack units (1U = 44.45 mm). Always one of {@link RACK_HEIGHT_CLASSES}. */
  readonly heightU: RackHeightClass;
  readonly widthClass: RackWidthClass;
}

/** The height classes a rack geometry exists for (one shared geometry per class). */
export const RACK_HEIGHT_CLASSES = [12, 24, 42, 48] as const;
export type RackHeightClass = (typeof RACK_HEIGHT_CLASSES)[number];

/** Rack width in world units (1 unit = 1 m) per width class. */
export const RACK_WIDTH_BY_CLASS: Readonly<Record<RackWidthClass, number>> = {
  narrow: 0.5,
  standard: 0.6,
  wide: 0.8,
};

/** Rack depth in world units. Same for every class. */
export const RACK_DEPTH = 1;

/** Height of one rack unit in world units. */
export const RACK_UNIT_HEIGHT = 0.0445;

/** Plinth + top cap added to the usable `heightU * RACK_UNIT_HEIGHT` column. */
export const RACK_FRAME_HEIGHT = 0.12;

/** Total world-space height of a rack of the given class, including plinth and cap. */
export function rackHeightWorld(heightU: number): number {
  return heightU * RACK_UNIT_HEIGHT + RACK_FRAME_HEIGHT;
}

const f = (heightU: RackHeightClass, widthClass: RackWidthClass): RackFormFactor => ({ heightU, widthClass });

/**
 * Explicit table, keyed by the catalog spec id. Kept literal on purpose: adding a spec to `RACK_CATALOG` fails the
 * coverage test until a line is added here.
 */
export const RACK_FORM_FACTORS: Readonly<Record<string, RackFormFactor>> = {
  C0: f(12, "narrow"),
  C1: f(24, "standard"),
  C2: f(42, "standard"),
  C3: f(48, "standard"),
  M0: f(12, "narrow"),
  M1: f(24, "standard"),
  M2: f(42, "standard"),
  M3: f(48, "standard"),
  S0: f(24, "narrow"),
  S1: f(42, "standard"),
  S2: f(42, "wide"),
  S3: f(48, "wide"),
  G0: f(24, "standard"),
  G1: f(42, "standard"),
  G2: f(42, "wide"),
  G3: f(48, "wide"),
};

const TIER_HEIGHT: readonly RackHeightClass[] = [12, 24, 42, 48];

/** Default height class for a tier; clamped so tiers beyond the catalog never throw. */
export function heightClassForTier(tier: number): RackHeightClass {
  const idx = Math.max(0, Math.min(TIER_HEIGHT.length - 1, Math.trunc(Number.isFinite(tier) ? tier : 0)));
  return TIER_HEIGHT[idx] as RackHeightClass;
}

/** Fallback form factor from `kind` + `tier`. Storage/GPU racks get wider cabinets at high tiers. */
export function fallbackFormFactor(kind: RackKind | string | undefined, tier: number | undefined): RackFormFactor {
  const t = tier ?? 1;
  const heightU = heightClassForTier(t);
  let widthClass: RackWidthClass = t <= 0 ? "narrow" : "standard";
  if ((kind === "storage" || kind === "gpu") && t >= 2) widthClass = "wide";
  return { heightU, widthClass };
}

/** Snap an arbitrary U height to the nearest geometry class. */
export function nearestHeightClass(heightU: number): RackHeightClass {
  let best: RackHeightClass = RACK_HEIGHT_CLASSES[0];
  for (const c of RACK_HEIGHT_CLASSES) {
    if (Math.abs(c - heightU) < Math.abs(best - heightU)) best = c;
  }
  return best;
}

const SPEC_ID_PATTERN = /^([CMSG])(\d+)$/i;
const KIND_BY_PREFIX: Readonly<Record<string, RackKind>> = { C: "compute", M: "memory", S: "storage", G: "gpu" };

export interface RackFormFactorQuery {
  readonly specId: string;
  /** Optional hints used only when `specId` is not in the table. */
  readonly kind?: RackKind | string;
  readonly tier?: number;
}

/**
 * Look up the form factor for a spec. Order: explicit table → kind + tier hints → spec id pattern (`G2` → gpu tier 2)
 * → a safe default (42U standard). Never throws.
 */
export function getRackFormFactor(query: RackFormFactorQuery | string): RackFormFactor {
  const q: RackFormFactorQuery = typeof query === "string" ? { specId: query } : query;
  const known = RACK_FORM_FACTORS[q.specId];
  if (known) return known;
  if (q.kind !== undefined || q.tier !== undefined) return fallbackFormFactor(q.kind, q.tier);
  const m = SPEC_ID_PATTERN.exec(q.specId);
  if (m) {
    const kind = KIND_BY_PREFIX[(m[1] as string).toUpperCase()];
    return fallbackFormFactor(kind, Number(m[2]));
  }
  return { heightU: 42, widthClass: "standard" };
}
