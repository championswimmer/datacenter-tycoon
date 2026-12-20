/**
 * Lot sizing and the pure mapping from the canonical infrastructure view to what a campus shows (#131, #132).
 * Nothing here reads `dc.spec.*`: callers pass the `RenderBuilding` (effective, upgrade-aware infrastructure).
 */
import type { CoolingType } from "@datacenter-tycoon/game-logic";
import { disposeObject3D } from "../../engine/disposal";
import {
  SOLAR_SHARE_OF_ONSITE,
  buildShell,
  coolingPlantLayout,
  generatorYardLayout,
  planAttachments,
  solarLayout,
  substationLayout,
  type AttachmentBounds,
  type AttachmentPlanItem,
  type ShellStyle,
  type UpgradeAttachmentParams,
} from "../../render";
import type { RenderBuilding } from "../../model/types";

/** Visual cap on the solar field shown beside a campus (kW of panels), so one upgrade cannot swallow the district. */
export const DISTRICT_SOLAR_CAP_KW: Readonly<Record<ShellStyle, number>> = { garage: 12.5, warehouse: 80, hyperscale: 400 };

/** Largest upgrade state of each style (catalogue maxima), used only to size the reserved lot. */
const MAX_UPGRADE: Readonly<Record<ShellStyle, { coolingType: CoolingType; onsiteGenerationKw: number; gridImportKw: number }>> = {
  garage: { coolingType: "hybrid", onsiteGenerationKw: 25, gridImportKw: 100 },
  warehouse: { coolingType: "liquid", onsiteGenerationKw: 160, gridImportKw: 480 },
  hyperscale: { coolingType: "liquid", onsiteGenerationKw: 1600, gridImportKw: 4100 },
};

export const LOT_MARGIN = 2;

export interface Extents {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Visual attachment params for a building, from its effective infrastructure. */
export function attachmentParamsFor(
  building: Pick<RenderBuilding, "coolingType" | "onsiteGenerationKw" | "gridImportKw" | "networkType">,
  style: ShellStyle,
): UpgradeAttachmentParams {
  return {
    coolingType: building.coolingType,
    onsiteGenerationKw: building.onsiteGenerationKw,
    gridImportKw: building.gridImportKw,
    networkType: building.networkType,
    solarKw: Math.min(building.onsiteGenerationKw * SOLAR_SHARE_OF_ONSITE, DISTRICT_SOLAR_CAP_KW[style]),
  };
}

function itemSize(item: AttachmentPlanItem, params: UpgradeAttachmentParams): { w: number; d: number } {
  switch (item.kind) {
    case "cooling": {
      const l = coolingPlantLayout(params.coolingType, params.scale ?? 1);
      return { w: l.width, d: l.depth + 2 };
    }
    case "generators": {
      const l = generatorYardLayout(params.onsiteGenerationKw);
      return { w: l.width + 1, d: l.depth + 1 };
    }
    case "substation": {
      const l = substationLayout(params.gridImportKw);
      return { w: l.width, d: l.depth };
    }
    case "solar": {
      const l = solarLayout(params.solarKw ?? params.onsiteGenerationKw * SOLAR_SHARE_OF_ONSITE);
      return { w: l.width, d: l.depth };
    }
    case "fiberHut":
      return { w: 4, d: 3 };
  }
}

/** Union of the shell bounds and every attachment's footprint, relative to the shell origin. */
export function campusExtents(params: UpgradeAttachmentParams, shellBounds: AttachmentBounds): Extents {
  const out: Extents = { ...shellBounds };
  for (const item of planAttachments(params, shellBounds)) {
    const { w, d } = itemSize(item, params);
    out.minX = Math.min(out.minX, item.x - w / 2);
    out.maxX = Math.max(out.maxX, item.x + w / 2);
    out.minZ = Math.min(out.minZ, item.z - d / 2);
    out.maxZ = Math.max(out.maxZ, item.z + d / 2);
  }
  return out;
}

const boundsCache = new Map<string, AttachmentBounds>();

/** Axis-aligned XZ bounds of a style's shell for a grid size (built once, then cached). */
export function shellBoundsFor(style: ShellStyle, rows: number, positionsPerRow: number): AttachmentBounds {
  const key = `${style}:${rows}:${positionsPerRow}`;
  let bounds = boundsCache.get(key);
  if (!bounds) {
    const shell = buildShell({ style, rows, positionsPerRow });
    bounds = { ...shell.bounds };
    disposeObject3D(shell.group);
    boundsCache.set(key, bounds);
  }
  return bounds;
}

/** Catalogue grid sizes per style, used to size the reserved lot. */
export const CATALOG_GRID: Readonly<Record<ShellStyle, { rows: number; positionsPerRow: number }>> = {
  garage: { rows: 2, positionsPerRow: 4 },
  warehouse: { rows: 4, positionsPerRow: 10 },
  hyperscale: { rows: 8, positionsPerRow: 25 },
};

/** Footprint of a campus at maximum upgrades (+ margin), relative to the shell origin. */
export function maxLotExtents(style: ShellStyle): Extents {
  const grid = CATALOG_GRID[style];
  const bounds = shellBoundsFor(style, grid.rows, grid.positionsPerRow);
  const max = MAX_UPGRADE[style];
  const e = campusExtents(
    {
      coolingType: max.coolingType,
      onsiteGenerationKw: max.onsiteGenerationKw,
      gridImportKw: max.gridImportKw,
      networkType: "fiber",
      solarKw: Math.min(max.onsiteGenerationKw * SOLAR_SHARE_OF_ONSITE, DISTRICT_SOLAR_CAP_KW[style]),
    },
    bounds,
  );
  return { minX: e.minX - LOT_MARGIN, maxX: e.maxX + LOT_MARGIN, minZ: e.minZ - LOT_MARGIN, maxZ: e.maxZ + LOT_MARGIN };
}

/** What the yard of a campus visibly contains, from the effective infrastructure (the mapping tested for #132). */
export interface YardContents {
  generators: number;
  solarTables: number;
  coolingTowers: number;
  dryCoolers: number;
  chillers: number;
  transformers: number;
  fiberHut: boolean;
}

export function yardContentsFor(
  building: Pick<RenderBuilding, "coolingType" | "onsiteGenerationKw" | "gridImportKw" | "networkType">,
  style: ShellStyle,
): YardContents {
  const params = attachmentParamsFor(building, style);
  const cooling = coolingPlantLayout(params.coolingType);
  return {
    generators: generatorYardLayout(params.onsiteGenerationKw).count,
    solarTables: solarLayout(params.solarKw ?? 0).count,
    coolingTowers: cooling.towers,
    dryCoolers: cooling.dryCoolers,
    chillers: cooling.chillers,
    transformers: substationLayout(params.gridImportKw).transformers,
    fiberHut: params.networkType === "fiber",
  };
}
