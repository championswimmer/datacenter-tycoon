/** Region labels for the pooled in-world label layer (#145): city, owned datacenters and the active overlay value. */
import type { LabelSpec } from "../../labels/labelLayer";
import { regionLabels } from "../../labels/labelSources";
import type { RenderModel } from "../../model/types";
import { overlayModeInfo } from "./overlayModes";
import type { WorldUiState } from "./worldUiStore";

export function worldRegionLabelSpecs(
  model: RenderModel,
  anchorOf: (regionId: string) => { x: number; y: number; z: number } | null,
  ui: Pick<WorldUiState, "overlay" | "highlightedRegionIds" | "selectedRegionId">,
): LabelSpec[] {
  const info = overlayModeInfo(ui.overlay);
  const allowed = ui.highlightedRegionIds ? new Set(ui.highlightedRegionIds) : null;
  const regions = [...model.regions.values()];
  return regionLabels(regions, (region) => anchorOf(region.id)).map((spec, i) => {
    const region = regions.find((r) => `region:${r.id}` === spec.id) ?? regions[i]!;
    const mark = allowed?.has(region.id) ? "✓ " : "";
    const extras: string[] = [];
    const owned = region.datacenterIds.length;
    if (owned > 0) extras.push(`${owned} DC`);
    if (info) extras.push(info.format(info.value(region)));
    const join = (head: string): string => [head, ...extras].join(" · ");
    return {
      ...spec,
      text: join(`${mark}${region.code} · ${region.city}`),
      // Dense map: when two labels collide the lower-priority one nudges up, then drops its city name, then hides.
      avoidOverlap: true,
      compactText: join(`${mark}${region.code}`),
      // Selected and hinted regions win the pool when labels have to be dropped.
      priority: (spec.priority ?? 0) + (ui.selectedRegionId === region.id ? 50 : 0) + (allowed?.has(region.id) ? 20 : 0),
    };
  });
}
