/**
 * Keyboard "Selection list" (#160): the same things a pointer can pick in each scene, as a flat list with a stable key.
 * Pure data (no React, no three.js). Each item carries the `ScenePick` the canvas would produce for a click on it, so
 * activating an item goes through `routePick` and behaves exactly like clicking — one code path for build, place, select.
 */
import { RACK_CATALOG, defaultLotForNewDatacenter, regionUpgradeCategoryForLotKind, type Datacenter, type Region, type RegionId } from "@datacenter-tycoon/game-logic";
import type { ScenePick } from "../../engine/scenePick.js";
import { scenePickKey } from "../../engine/scenePick.js";
import type { SceneRoute } from "../../engine/types.js";
import { INFRASTRUCTURE_LOT_LABELS } from "../../render/infrastructureLabels.js";

export interface SelectionItem {
  /** `scenePickKey(pick)`: also the identity used to sync with hover / selection in the interaction store. */
  key: string;
  label: string;
  detail?: string;
  pick: ScenePick;
}

export interface SelectionList {
  heading: string;
  items: SelectionItem[];
  /** Items per row for a grid (hall slots); Up / Down move by this many. 1 = a plain list. */
  columns: number;
}

export function slotLabel(row: number, position: number): string {
  return `Row ${String.fromCharCode(65 + row)}, slot ${position + 1}`;
}

function item(pick: ScenePick, label: string, detail?: string): SelectionItem {
  return { key: scenePickKey(pick), label, ...(detail ? { detail } : {}), pick };
}

export interface SelectionSource {
  regions: readonly Region[];
  datacenters: readonly Datacenter[];
}

export function buildSelectionList(route: SceneRoute, source: SelectionSource): SelectionList {
  if (route.scene === "world") {
    const items = source.regions.map((region) => {
      const count = source.datacenters.filter((dc) => dc.regionId === region.id).length;
      return item({ kind: "region", regionId: String(region.id) }, `${region.city} · ${region.name}`, `${count} ${count === 1 ? "datacenter" : "datacenters"}`);
    });
    return { heading: "Regions", items, columns: 1 };
  }

  if (route.scene === "district") {
    const here = source.datacenters.filter((dc) => String(dc.regionId) === route.regionId);
    const items = here.map((dc) =>
      item({ kind: "datacenter", datacenterId: String(dc.id) }, dc.name ?? String(dc.id), `${dc.placements.length}/${dc.spec.rows * dc.spec.positionsPerRow} slots used`),
    );
    // Keyboard: build on the lot game logic would pick (the dialog lets the player change it). A full region has none.
    const lot = defaultLotForNewDatacenter({ map: { regions: source.regions }, datacenters: source.datacenters } as Parameters<typeof defaultLotForNewDatacenter>[0], route.regionId as RegionId);
    if (lot) items.push(item({ kind: "buildLot", regionId: route.regionId, lotId: lot.id }, "Build a datacenter here"));
    // One entry per kind of utility building that sells region upgrades.
    const listed = new Set<string>();
    for (const site of source.regions.find((region) => region.id === route.regionId)?.grid.lots ?? []) {
      if (site.kind === "buildable" || listed.has(site.kind)) continue;
      const category = regionUpgradeCategoryForLotKind(site.kind);
      if (!category) continue;
      listed.add(site.kind);
      items.push(item({ kind: "infrastructure", regionId: route.regionId, lotId: site.id, infrastructureKind: site.kind }, INFRASTRUCTURE_LOT_LABELS[site.kind], `${category} upgrades`));
    }
    return { heading: "Datacenters and utilities", items, columns: 1 };
  }

  const dc = source.datacenters.find((candidate) => String(candidate.id) === route.datacenterId);
  if (!dc) return { heading: "Slots", items: [], columns: 1 };
  const { rows, positionsPerRow } = dc.spec;
  const racksBySlot = new Map(dc.placements.map((rack) => [rack.row * positionsPerRow + rack.position, rack]));
  const items: SelectionItem[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let position = 0; position < positionsPerRow; position += 1) {
      const rack = racksBySlot.get(row * positionsPerRow + position);
      const where = slotLabel(row, position);
      if (rack) {
        const spec = RACK_CATALOG[rack.specId];
        const what = spec ? `${spec.name} (${spec.kind})` : String(rack.specId);
        items.push(item({ kind: "rack", datacenterId: String(dc.id), rackId: String(rack.id), row, position }, `${where}: ${what}`, rack.health === "repairing" ? "repairing" : undefined));
      } else {
        items.push(item({ kind: "slot", datacenterId: String(dc.id), row, position }, `${where}: empty`, "free slot"));
      }
    }
  }
  return { heading: "Racks and slots", items, columns: positionsPerRow };
}

/** Key of the item that matches the interaction state: the selected rack / datacenter, else the hovered thing. */
export function activeKeyFor(state: {
  selection: { kind: string; datacenterId: string; rackId?: string } | null;
  hover: ScenePick | null;
}): string | null {
  const selection = state.selection;
  if (selection?.kind === "rack" && selection.rackId) {
    // Rack keys include the id only; the row/position fields are irrelevant to the key.
    return `rack:${selection.datacenterId}:${selection.rackId}`;
  }
  if (selection?.kind === "datacenter") return `dc:${selection.datacenterId}`;
  return state.hover ? scenePickKey(state.hover) : null;
}

/** Next index for a navigation key in a list of `count` items laid out `columns` wide; `null` when the key is not navigation. */
export function nextIndex(key: string, index: number, count: number, columns: number): number | null {
  if (count === 0) return null;
  const clamp = (value: number): number => Math.min(count - 1, Math.max(0, value));
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return clamp(index + (key === "ArrowDown" ? columns : 1));
    case "ArrowLeft":
    case "ArrowUp":
      return clamp(index - (key === "ArrowUp" ? columns : 1));
    case "PageDown":
      return clamp(index + columns * 4);
    case "PageUp":
      return clamp(index - columns * 4);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}
